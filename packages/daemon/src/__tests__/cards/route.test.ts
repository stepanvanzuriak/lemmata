import { addEdge, updateNode, type Db } from "core";
import { expect, it } from "vitest";
import { routeParent, expandCommand, parseCommand } from "../../agents.js";
import { createCards, updateCard } from "../../cards/apply.js";
import { archiveCards, archiveFailedRouteChecks } from "../../cards/archive.js";
import { findCard } from "../../cards/find.js";
import { loadDetail } from "../../cards/load.js";
import { editRight } from "../../cards/rights.js";
import type { RunContext } from "../../cards/types.js";
import { canvasSetup } from "./helpers.js";

async function connectH1(db: Db, run: RunContext, id: string) {
  const detail = await loadDetail(db, run.canvasId);
  await addEdge(db, {
    canvasId: run.canvasId,
    fromNode: findCard(detail, "H1")!.id,
    toNode: id,
    kind: "tested-by",
  });
}

async function withRoute() {
  const setup = await canvasSetup({ role: "prover" });
  const [h, a] = await createCards(setup.db, setup.run, [
    { kind: "hypothesis", title: "Dense piece" },
    {
      kind: "route",
      title: "Cell decomposition",
      markdown: "Split the grid into cells.",
      connectFrom: "H1",
    },
  ]);

  return { ...setup, h: h!, a: a! };
}

it("creates an open route labelled A1 and linked from its hypothesis", async () => {
  const { db, run, h, a } = await withRoute();
  const detail = await loadDetail(db, run.canvasId);

  expect(a.payload).toMatchObject({ label: "A1", status: "open" });
  expect(detail.edges).toContainEqual(
    expect.objectContaining({
      fromNode: h.id,
      toNode: a.id,
      kind: "depends-on",
    }),
  );
  expect(routeParent(detail, a)?.id).toBe(h.id);

  const [second] = await createCards(db, run, [
    { kind: "route", title: "Inverse step", connectFrom: "H1" },
  ]);
  expect(second!.payload).toMatchObject({ label: "A2" });
  expect(findCard(detail, "a1")?.id).toBe(a.id);
});

it("lets a prover settle an route but not rewrite its title", async () => {
  const { db, run, a } = await withRoute();

  expect(editRight({ ...a, createdBy: "user" }, run.author)).toBe("body");
  await expect(
    updateCard(db, run, "A1", { status: "failed", markdown: "No density." }),
  ).resolves.toMatchObject({ payload: { status: "failed" } });
  await expect(
    updateCard(db, run, "A1", { title: "Something else" }),
  ).rejects.toThrow("You may only change the status, text and markdown of A1.");
  await expect(updateCard(db, run, "A1", { status: "proved" })).rejects.toThrow(
    "Status of a route must be one of: open, worked, failed.",
  );
});

it("refuses to mark an route worked while its checks have not passed", async () => {
  const { db, run } = await withRoute();
  await createCards(db, run, [
    { kind: "python", title: "search", source: "", connectFrom: "A1" },
  ]);

  await expect(updateCard(db, run, "A1", { status: "worked" })).rejects.toThrow(
    "A1 cannot be marked worked yet",
  );
});

it("asks the prover to carry out the route on its hypothesis", async () => {
  const { db, run, a } = await withRoute();
  const detail = await loadDetail(db, run.canvasId);
  const prompt = expandCommand(parseCommand("/prover A1")!, a, detail);

  expect(prompt).toContain("Work through route A1");
  expect(prompt).toContain('on hypothesis H1 "Dense piece"');
});

it("archives only failed routes", async () => {
  const { db, run, a } = await withRoute();
  const assistant = { ...run, author: { role: "assistant" as const } };

  const open = await archiveCards(db, assistant, [a.id], "dead end");
  expect(open.archived).toEqual([]);
  expect(open.refused[0]).toContain("only failed routes are archived");

  await updateCard(db, run, "A1", { status: "failed" });

  const failed = await archiveCards(db, assistant, [a.id], "dead end");
  expect(failed.archived.map((n) => n.id)).toEqual([a.id]);
});

it("hangs a hypothesis created under an route from the route's hypothesis", async () => {
  const { db, run } = await canvasSetup({ role: "prover", agentId: "a1" });
  const [h1] = await createCards(db, run, [
    { kind: "hypothesis", title: "Main" },
  ]);
  const [route] = await createCards(db, run, [
    { kind: "route", title: "Route", connectFrom: "H1" },
  ]);
  const notices: string[] = [];

  const [lemma, check] = await createCards(
    db,
    { ...run, target: route!.id },
    [
      { kind: "hypothesis", title: "Local lemma" },
      {
        kind: "lean",
        title: "Local lemma statement",
        source: "",
        connectFrom: "H2",
      },
    ],
    notices,
  );
  const { edges } = await loadDetail(db, run.canvasId);

  expect(edges).toContainEqual(
    expect.objectContaining({
      fromNode: h1!.id,
      toNode: lemma!.id,
      kind: "depends-on",
    }),
  );
  expect(
    edges.some((e) => e.fromNode === route!.id && e.toNode === lemma!.id),
  ).toBe(false);
  expect(edges).toContainEqual(
    expect.objectContaining({
      fromNode: lemma!.id,
      toNode: check!.id,
      kind: "tested-by",
    }),
  );
  expect(notices).toEqual([expect.stringContaining("not from the route")]);
});

it("archives the never-passed checks that only a failed route needed", async () => {
  const { db, run } = await canvasSetup({ role: "prover", agentId: "a1" });
  await createCards(db, run, [{ kind: "hypothesis", title: "Main" }]);
  const [route] = await createCards(db, run, [
    { kind: "route", title: "Route", connectFrom: "H1" },
  ]);
  const [obligation, passed, shared] = await createCards(db, run, [
    { kind: "lean", title: "Main claim", source: "sorry", connectFrom: "A1" },
    { kind: "python", title: "Diagnostic", source: "", connectFrom: "A1" },
    { kind: "python", title: "Also for H1", source: "", connectFrom: "A1" },
  ]);
  await updateNode(db, passed!.id, {
    run: {
      ok: true,
      output: {
        stdout: "",
        stderr: "",
        exitCode: 0,
        timedOut: false,
        durationMs: 1,
      },
      badge: "Passed",
      runAt: "2026-01-01",
    },
  });
  await connectH1(db, run, shared!.id);
  const failed = await updateCard(db, run, "A1", { status: "failed" });

  const dropped = await archiveFailedRouteChecks(db, run, failed);
  expect(dropped.map((c) => c.id)).toEqual([obligation!.id]);
  const detail = await loadDetail(db, run.canvasId);
  const archived = (id: string) =>
    Boolean(detail.nodes.find((n) => n.id === id)!.payload.archived);
  expect(archived(obligation!.id)).toBe(true);
  expect(archived(passed!.id)).toBe(false);
  expect(archived(shared!.id)).toBe(false);
  expect(archived(route!.id)).toBe(false);
});
