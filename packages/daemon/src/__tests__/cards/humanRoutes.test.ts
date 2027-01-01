import { addEdge, addNode, updateNode } from "core";
import { cardStatus, type CanvasNode } from "shared";
import { expect, it } from "vitest";
import { expandCommand, parseCommand } from "../../agents.js";
import { createCards, updateCard, type NewCard } from "../../cards/apply.js";
import { describeCanvas } from "../../cards/describe.js";
import { frontierContext } from "../../cards/frontier.js";
import { pendingHumanWork, userRouteProblem } from "../../cards/humanRoutes.js";
import { loadDetail } from "../../cards/load.js";
import { setProgress } from "../../cards/progress.js";
import { editRight } from "../../cards/rights.js";
import { canvasSetup } from "./helpers.js";

const prover = { role: "prover" as const, agentId: "p1" };
const referee = { role: "referee" as const, agentId: "r1" };

const human = (title: string): NewCard => ({
  kind: "route",
  assignee: "human",
  title,
  taskType: "read",
  markdown: "Read section 2.",
  criteria: "State the main lemma.",
  connectFrom: "H1",
});

async function setup() {
  const base = await canvasSetup(prover);
  const { db } = base;
  const run = { ...base.run, humanRoutes: true };
  const [, route] = await createCards(db, run, [
    { kind: "hypothesis", title: "Small orbits" },
    human("Lemma 2"),
  ]);
  const detail = () => loadDetail(db, run.canvasId);
  const current = async () =>
    (await detail()).nodes.find((n) => n.id === route!.id)!;
  const answer = async (createdBy: "user" | "ai" = "user") => {
    const note = await addNode(db, {
      canvasId: run.canvasId,
      kind: "note",
      payload: { title: "Answer", markdown: "The lemma says $x$." },
      createdBy,
    });
    await addEdge(db, {
      canvasId: run.canvasId,
      fromNode: route!.id,
      toNode: note.id,
      kind: "answered-by",
    });
    return note;
  };
  return { ...base, run, route: route!, detail, current, answer };
}

it("creates human routes with a task, and at most three open ones", async () => {
  const { db, run, route } = await setup();

  expect(route.payload).toMatchObject({
    label: "A1",
    status: "open",
    assignee: "human",
    taskType: "read",
  });
  await expect(
    createCards(db, run, [{ ...human("x"), criteria: undefined }]),
  ).rejects.toThrow("criteria");
  await expect(
    createCards(db, run, [{ kind: "note", title: "x", assignee: "human" }]),
  ).rejects.toThrow("Only routes");
  await createCards(db, run, [human("b"), human("c")]);
  await expect(createCards(db, run, [human("d")])).rejects.toThrow(
    "At most 3 human routes",
  );
  await expect(
    createCards(db, { ...run, humanRoutes: false }, [human("e")]),
  ).rejects.toThrow("only when the user asks");
});

it("keeps agents off a human route, even the one that made it", async () => {
  const { db, run, route, detail } = await setup();

  expect(editRight(route, prover)).toBe("none");
  expect(editRight(route, { role: "assistant" })).toBe("none");
  expect(editRight(route, referee)).toBe("none");
  await expect(updateCard(db, run, "A1", { status: "worked" })).rejects.toThrow(
    "the user's route",
  );
  await expect(
    setProgress(db, run, "A1", { established: [], remaining: ["x"] }),
  ).rejects.toThrow("may not change");

  const current = await detail();
  const hypothesis = current.nodes.find((n) => n.kind === "hypothesis")!;
  expect(frontierContext(current, hypothesis, 0) ?? "").not.toContain(
    "Open routes on this hypothesis",
  );
});

it("takes only the user's own note as an answer", async () => {
  const { route, detail, answer } = await setup();
  const submit = { status: "submitted" };

  await answer("ai");
  expect(userRouteProblem(route, submit, await detail())).toContain(
    "Attach a note",
  );
  await answer();
  expect(userRouteProblem(route, submit, await detail())).toBeNull();
  for (const status of ["worked", "needs-work"]) {
    expect(userRouteProblem(route, { status }, await detail())).toContain(
      "Only the Referee",
    );
  }
  expect(userRouteProblem(route, { review: "ok" }, await detail())).toContain(
    "Only the Referee",
  );
});

it("lets the Referee accept a submitted route only with a review", async () => {
  const { db, run, route, detail, current, answer } = await setup();
  const review = { ...run, author: referee };
  const note = await answer();
  await updateNode(db, route.id, { status: "submitted" });

  expect(editRight(await current(), referee)).toBe("review");
  expect(editRight(await current(), prover)).toBe("none");
  await expect(
    updateCard(db, review, "A1", { status: "worked" }),
  ).rejects.toThrow("review");
  await expect(updateCard(db, review, "A1", { title: "x" })).rejects.toThrow(
    "only change the status and review",
  );
  await expect(
    updateCard(db, review, "A1", { status: "failed", review: "no" }),
  ).rejects.toThrow("must be one of");

  const text = describeCanvas(await detail(), referee, [route.id, note.id]);
  expect(text).toContain("assigned to: the user (read)");
  expect(text).toContain(`answer notes: [${note.id}]`);
  expect(text).toContain("The lemma says $x$.");

  await updateCard(db, review, "A1", { status: "needs-work", review: "Gap." });
  expect(cardStatus(await current(), await detail())?.label).toBe("Needs work");
  await updateNode(db, route.id, { status: "submitted" });
  await updateCard(db, review, "A1", { status: "worked", review: "Right." });
  expect((await current()).payload).toMatchObject({
    status: "worked",
    review: "Right.",
    settledAt: expect.any(String),
  });
});

it("does not accept a route whose linked check has not passed", async () => {
  const { db, run, route, answer } = await setup();
  await answer();
  await createCards(db, run, [
    { kind: "python", title: "Check", source: "x", connectFrom: "A1" },
  ]);
  await updateNode(db, route.id, { status: "submitted" });

  await expect(
    updateCard(db, { ...run, author: referee }, "A1", {
      status: "worked",
      review: "ok",
    }),
  ).rejects.toThrow("cannot be marked worked yet");
});

it("changes hands only while open", async () => {
  const { route, detail } = await setup();
  const current = await detail();
  const at = (status: string) =>
    ({ ...route, payload: { ...route.payload, status } }) as CanvasNode;
  const toAi = { assignee: "ai", status: "open" };

  expect(userRouteProblem(route, toAi, current)).toBeNull();
  expect(userRouteProblem(at("needs-work"), toAi, current)).toBeNull();
  expect(
    userRouteProblem(at("needs-work"), { assignee: "ai" }, current),
  ).toContain("starts open");
  for (const status of ["submitted", "worked", "claimed"]) {
    expect(userRouteProblem(at(status), toAi, current)).toContain(
      "Only an open route",
    );
  }
});

it("keeps pending human work out of a reset", async () => {
  const { db, route, detail, answer } = await setup();
  const note = await answer();

  expect([...pendingHumanWork(await detail())].sort()).toEqual(
    [route.id, note.id].sort(),
  );
  await updateNode(db, route.id, { status: "worked" });
  expect(pendingHumanWork(await detail()).size).toBe(0);
});

it("refuses a human route nobody asked for", async () => {
  const { db, run } = await setup();

  await expect(
    createCards(db, { ...run, humanRoutes: false }, [human("x")]),
  ).rejects.toThrow("only when the user asks");
});

it("plans one route for agents or, at the user's level, for the user", async () => {
  const { detail } = await setup();
  const current = await detail();
  const target = current.nodes.find((n) => n.kind === "hypothesis")!;
  const plan = (text: string, level: "none" | "some" | "expert") =>
    expandCommand(parseCommand(text)!, target, current, level);

  const ai = plan("/route H1 use density", "none");
  expect(ai).toContain("Plan one AI route");
  expect(ai).toContain("User instructions: use density");
  expect(ai).not.toContain("assignee human");
  expect(plan("/human-route H1", "none")).toContain("foundations");
  expect(plan("/human-route H1", "some")).toContain("one specific gap");
  expect(plan("/human-route H1", "expert")).toContain("judgement");
});
