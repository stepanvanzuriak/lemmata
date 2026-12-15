import { expect, it } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openDb } from "../db/index.js";
import {
  addEdge,
  BranchError,
  branchCanvas,
  addNode,
  createCanvas,
  deleteEdge,
  deleteNode,
  getCanvas,
  GoalNodeError,
  listCanvases,
  updateNode,
  updateNodePositions,
  setNodeCollapsed,
} from "../canvases.js";
import { MIGRATIONS_FOLDER } from "../index.js";
import { addMessage, listCardExchanges } from "../chat.js";
import { createProject } from "../projects.js";
import { listModules } from "../modules.js";

async function setup() {
  const db = await openDb(":memory:", MIGRATIONS_FOLDER);
  const p = await createProject(db, {
    title: "Collatz",
    statement: "Every orbit reaches 1.",
  });
  const [c] = await listCanvases(db, p.id);
  const detail = (await getCanvas(db, c!.id))!;
  return { db, p, c: c!, goal: detail.nodes[0]! };
}

it("a new project has one canvas with a goal node from the statement", async () => {
  const { db, c, goal } = await setup();
  const detail = (await getCanvas(db, c.id))!;

  expect(detail.nodes).toHaveLength(1);
  expect(goal.kind).toBe("goal");
  expect(JSON.parse(goal.payload)).toEqual({
    title: "Collatz",
    text: "Every orbit reaches 1.",
    status: "open",
  });
  expect(await getCanvas(db, "missing")).toBeNull();
});

it("createCanvas adds a second canvas with its own goal", async () => {
  const { db, p } = await setup();
  const created = await createCanvas(db, p.id, "Attempt 2");

  expect(created.title).toBe("Attempt 2");
  expect(await listCanvases(db, p.id)).toHaveLength(2);
  expect((await getCanvas(db, created.id))!.nodes[0]!.kind).toBe("goal");
});

it("adds, merges, moves and deletes nodes", async () => {
  const { db, c, goal } = await setup();
  const n = await addNode(db, {
    canvasId: c.id,
    kind: "note",
    payload: { title: "T", text: "a" },
  });

  const merged = await updateNode(db, n.id, { text: "b", author: "me" });
  expect(JSON.parse(merged!.payload)).toEqual({
    title: "T",
    text: "b",
    author: "me",
  });
  expect(await updateNode(db, "missing", {})).toBeUndefined();

  await updateNodePositions(db, c.id, [
    { id: n.id, x: 10, y: 20, w: 30, h: 40 },
    { id: goal.id, x: 1, y: 2 },
  ]);
  const nodes = (await getCanvas(db, c.id))!.nodes;
  expect(nodes.find((x) => x.id === n.id)).toMatchObject({
    x: 10,
    y: 20,
    w: 30,
    h: 40,
    updatedAt: merged!.updatedAt,
  });

  await deleteNode(db, n.id);
  expect((await getCanvas(db, c.id))!.nodes).toHaveLength(1);
});

it("refuses to delete the goal node", async () => {
  const { db, goal } = await setup();
  await expect(deleteNode(db, goal.id)).rejects.toBeInstanceOf(GoalNodeError);
});

it("persists collapsed cards across database reopen without changing content or hiding children", async () => {
  const folder = await mkdtemp(join(tmpdir(), "lemmata-collapse-"));
  const url = `file:${join(folder, "workspace.db")}`;
  let db = await openDb(url, MIGRATIONS_FOLDER);
  try {
    const project = await createProject(db, {
      title: "Goal",
      statement: "Prove it",
    });
    const [canvas] = await listCanvases(db, project.id);
    const goal = (await getCanvas(db, canvas!.id))!.nodes[0]!;
    const child = await addNode(db, {
      canvasId: canvas!.id,
      kind: "hypothesis",
      payload: { title: "Child" },
    });
    await addEdge(db, {
      canvasId: canvas!.id,
      fromNode: goal.id,
      toNode: child.id,
      kind: "depends-on",
    });
    expect(goal.collapsed).toBe(false);
    await setNodeCollapsed(db, goal.id, true);
    await setNodeCollapsed(db, child.id, true);
    db.$client.close();
    db = await openDb(url, MIGRATIONS_FOLDER);
    const loaded = (await getCanvas(db, canvas!.id))!;
    expect(loaded.nodes).toHaveLength(2);
    expect(loaded.edges).toHaveLength(1);
    expect(loaded.nodes.find(({ id }) => id === goal.id)).toMatchObject({
      collapsed: true,
      payload: goal.payload,
      updatedAt: goal.updatedAt,
    });
    expect(loaded.nodes.find(({ id }) => id === child.id)?.collapsed).toBe(
      true,
    );
    await updateNode(db, goal.id, { text: "Updated by an agent" });
    expect(
      (await getCanvas(db, canvas!.id))!.nodes.find(({ id }) => id === goal.id)
        ?.collapsed,
    ).toBe(true);
    await setNodeCollapsed(db, goal.id, false);
    expect(
      (await getCanvas(db, canvas!.id))!.nodes.find(({ id }) => id === goal.id)
        ?.collapsed,
    ).toBe(false);
    expect(await setNodeCollapsed(db, "missing", true)).toBeUndefined();
  } finally {
    db.$client.close();
    await rm(folder, { recursive: true, force: true });
  }
});

it("does not insert a duplicate edge", async () => {
  const { db, c, goal } = await setup();
  const n = await addNode(db, { canvasId: c.id, kind: "note" });
  const input = {
    canvasId: c.id,
    fromNode: goal.id,
    toNode: n.id,
    kind: "depends-on",
  } as const;

  const first = await addEdge(db, input);
  const second = await addEdge(db, input);

  expect(second.id).toBe(first.id);
  expect((await getCanvas(db, c.id))!.edges).toHaveLength(1);

  await deleteEdge(db, first.id);
  expect((await getCanvas(db, c.id))!.edges).toHaveLength(0);
});

it("deleting a node removes its edges", async () => {
  const { db, c, goal } = await setup();
  const n = await addNode(db, { canvasId: c.id, kind: "note" });
  await addEdge(db, {
    canvasId: c.id,
    fromNode: goal.id,
    toNode: n.id,
    kind: "checked-by",
  });

  await deleteNode(db, n.id);
  expect((await getCanvas(db, c.id))!.edges).toHaveLength(0);
});

it("branching moves a card with its descendants to a linked canvas", async () => {
  const { db, c, goal } = await setup();
  const node = (kind: string, title: string) =>
    addNode(db, { canvasId: c.id, kind, payload: { title } });
  const root = await node("hypothesis", "Root");
  const child = await node("attack", "Child");
  const other = await node("hypothesis", "Other");
  const tools = await node("lean", "Tools");
  const link = (fromNode: string, toNode: string) =>
    addEdge(db, { canvasId: c.id, fromNode, toNode, kind: "depends-on" });
  await link(goal.id, root.id);
  await link(root.id, child.id);
  await link(goal.id, other.id);
  await link(tools.id, child.id);
  await link(root.id, goal.id);

  const { canvas, moved } = await branchCanvas(db, root.id);
  expect(canvas.parentCanvasId).toBe(c.id);
  expect(canvas.title).toBe("Root");
  expect(moved.sort()).toEqual([root.id, child.id].sort());

  const source = (await getCanvas(db, c.id))!;
  const linkCard = source.nodes.find((n) => n.kind === "canvas")!;
  expect(JSON.parse(linkCard.payload)).toEqual({
    title: "Root",
    canvasId: canvas.id,
  });
  expect(source.nodes.map((n) => n.id).sort()).toEqual(
    [goal.id, other.id, tools.id, linkCard.id].sort(),
  );
  // edges into and out of root now use the link; tools -> child crossed the split and is gone.
  expect(source.edges.map((e) => [e.fromNode, e.toNode]).sort()).toEqual(
    [
      [goal.id, linkCard.id],
      [goal.id, other.id],
      [linkCard.id, goal.id],
    ].sort(),
  );

  const branch = (await getCanvas(db, canvas.id))!;
  expect(branch.nodes.map((n) => n.kind).sort()).toEqual(["attack", "goal"]);
  expect(branch.nodes.find((n) => n.kind === "goal")!.id).toBe(root.id);
  expect(branch.edges).toHaveLength(1);
});

it("keeps module names valid and unique per language across the project", async () => {
  const { db, c, p } = await setup();
  const branch = await createCanvas(db, p.id, "Branch");
  const card = (canvasId: string, kind: string, module?: string) =>
    addNode(db, { canvasId, kind, payload: { title: "M", module } });

  const lean = await card(c.id, "lean", "Grid.Bounds");
  await card(c.id, "python", "Grid");
  // Lean and Python names are separate namespaces.
  await card(c.id, "python", "grid_tools");
  await expect(card(branch.id, "lean", "Grid.Bounds")).rejects.toThrow(
    /already exists in this project/,
  );
  await expect(card(c.id, "lean", "Mathlib.Extra")).rejects.toThrow(
    /shadow the Mathlib library/,
  );
  await expect(card(c.id, "python", "numpy")).rejects.toThrow(/shadow/);
  await expect(card(c.id, "python", "grid.tools")).rejects.toThrow(
    /not a Python module name/,
  );
  await expect(card(c.id, "note", "Notes")).rejects.toThrow(
    /Only python and lean cards/,
  );
  // Another project may reuse the name.
  const q = await createProject(db, { title: "Other", statement: "x" });
  const [qc] = await listCanvases(db, q.id);
  await card(qc!.id, "lean", "Grid.Bounds");

  // Renaming keeps its own name free; clearing removes it.
  await updateNode(db, lean.id, { module: "Grid.Bounds", title: "Renamed" });
  await expect(
    updateNode(db, (await card(c.id, "lean")).id, { module: "Grid.Bounds" }),
  ).rejects.toThrow(/already exists/);
  const cleared = await updateNode(db, lean.id, { module: "" });
  expect(JSON.parse(cleared!.payload)).not.toHaveProperty("module");
  expect(
    (await listModules(db, p.id)).map((m) => [m.kind, m.name]).sort(),
  ).toEqual([
    ["python", "Grid"],
    ["python", "grid_tools"],
  ]);
});

it("branching refuses goal cards", async () => {
  const { db, goal } = await setup();
  await expect(branchCanvas(db, goal.id)).rejects.toBeInstanceOf(BranchError);
});

it("branching refuses cards that cannot become a goal", async () => {
  const { db, c } = await setup();
  const hypothesis = await addNode(db, {
    canvasId: c.id,
    kind: "hypothesis",
    payload: { title: "H", label: "H1", status: "open" },
  });
  const { link } = await branchCanvas(db, hypothesis.id);
  const python = await addNode(db, {
    canvasId: c.id,
    kind: "python",
    payload: { title: "Check", source: "print(1)" },
  });

  await expect(branchCanvas(db, link)).rejects.toBeInstanceOf(BranchError);
  await expect(branchCanvas(db, python.id)).rejects.toBeInstanceOf(BranchError);
});

it("a branched card keeps its chat history", async () => {
  const { db, c } = await setup();
  const card = await addNode(db, {
    canvasId: c.id,
    kind: "hypothesis",
    payload: { title: "H", label: "H1", status: "open" },
  });
  await addMessage(db, {
    canvasId: c.id,
    role: "user",
    text: "/prove H1",
    target: card.id,
  });
  await addMessage(db, {
    canvasId: c.id,
    role: "assistant",
    text: "Proved H1.",
    target: card.id,
    cards: [card.id],
  });

  await branchCanvas(db, card.id);

  const exchanges = await listCardExchanges(db, card.id);
  expect(
    exchanges.map((e) => [e.request?.text ?? null, e.reply?.text ?? null]),
  ).toEqual([["/prove H1", "Proved H1."]]);
});
