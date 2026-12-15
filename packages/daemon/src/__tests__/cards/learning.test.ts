import { addNode, getProject, updateNode } from "core";
import type { CanvasNode } from "shared";
import { expect, it } from "vitest";
import { parseCommand } from "../../agents.js";
import { createCards, updateCard } from "../../cards/apply.js";
import { describeCanvas } from "../../cards/describe.js";
import { findCard } from "../../cards/find.js";
import { loadDetail } from "../../cards/load.js";
import { editRight } from "../../cards/rights.js";
import { hiddenTools } from "../../mcp/tools/index.js";
import { canvasSetup } from "./helpers.js";

const mentor = { role: "prover" as const, agentId: "m1", learning: true };
const reviewer = { role: "referee" as const, agentId: "r1", learning: true };

const card = (
  kind: CanvasNode["kind"],
  createdBy: "user" | "ai",
  agentId?: string,
) =>
  ({
    kind,
    createdBy,
    payload: { title: "t", agentId },
  }) as unknown as CanvasNode;

it("creates research projects unless told otherwise", async () => {
  const { db, project } = await canvasSetup();

  expect((await getProject(db, project.id)).mode).toBe("research");
});

it("keeps the learner's cards out of agents' hands", () => {
  expect(editRight(card("hypothesis", "user"), mentor)).toBe("none");
  expect(editRight(card("goal", "user"), mentor)).toBe("none");
  const module = card("lean", "ai", "m1");
  Object.assign(module.payload, { module: "Shared" });
  expect(editRight(module, mentor)).toBe("none");
  expect(editRight(card("task", "ai", "m1"), mentor)).toBe("all");
  expect(editRight(card("task", "ai", "m1"), reviewer)).toBe("review");
  expect(editRight(card("note", "ai", "r1"), reviewer)).toBe("all");
});

it("labels tasks T1, T2 and starts them todo without an answer", async () => {
  const { db, run } = await canvasSetup(mentor);
  const [first, second] = await createCards(db, run, [
    {
      kind: "task",
      title: "Read the proof of Lemma 2",
      taskType: "read",
      criteria: "State the lemma",
      resources: ["arXiv:1234.5678"],
      answer: "smuggled",
    },
    { kind: "task", title: "Prove the case $n = 2$" },
  ]);

  expect(first!.payload).toMatchObject({
    label: "T1",
    status: "todo",
    taskType: "read",
    resources: ["arXiv:1234.5678"],
  });
  expect(first!.payload).not.toHaveProperty("answer");
  expect(second!.payload).toMatchObject({ label: "T2" });
  expect(findCard(await loadDetail(db, run.canvasId), "t2")?.id).toBe(
    second!.id,
  );
});

it("refuses tasks in research projects and checks in learning ones", async () => {
  const research = await canvasSetup({ role: "prover", agentId: "p1" });
  await expect(
    createCards(research.db, research.run, [{ kind: "task", title: "x" }]),
  ).rejects.toThrow("learning projects");

  const learning = await canvasSetup(mentor);
  await expect(
    createCards(learning.db, learning.run, [
      { kind: "python", title: "x", source: "print(1)" },
    ]),
  ).rejects.toThrow("the learner writes python cards");
});

it("never lets an agent settle a card or write an answer", async () => {
  const { db, run } = await canvasSetup(mentor);
  const [hypothesis, task] = await createCards(db, run, [
    { kind: "hypothesis", title: "Small cases hold" },
    { kind: "task", title: "Check $n \\le 5$" },
  ]);

  await expect(
    updateCard(db, run, hypothesis!.id, { status: "supported" }),
  ).rejects.toThrow("the learner settles");
  await expect(
    updateCard(db, run, task!.id, { answer: "done" }),
  ).rejects.toThrow("the learner's to write");
  await expect(
    updateCard(db, run, task!.id, { status: "accepted", review: "ok" }),
  ).rejects.toThrow("Only the Reviewer");
});

it("lets the Reviewer accept a submitted task with a review", async () => {
  const setup = await canvasSetup(mentor);
  const [task] = await createCards(setup.db, setup.run, [
    { kind: "task", title: "Prove the base case" },
  ]);
  const run = { ...setup.run, author: reviewer };

  await expect(
    updateCard(setup.db, run, task!.id, { status: "accepted", review: "ok" }),
  ).rejects.toThrow("has not been submitted");

  await updateNode(setup.db, task!.id, {
    answer: "By induction.",
    status: "submitted",
  });

  await expect(
    updateCard(setup.db, run, task!.id, { status: "accepted" }),
  ).rejects.toThrow("Give a review");
  await expect(
    updateCard(setup.db, run, task!.id, { title: "x" }),
  ).rejects.toThrow("only change the status and review");

  const reviewed = await updateCard(setup.db, run, task!.id, {
    status: "needs-work",
    review: "The step $k \\to k+1$ is missing.",
  });
  expect(reviewed.payload).toMatchObject({
    status: "needs-work",
    answer: "By induction.",
  });
  expect(reviewed.payload).toHaveProperty("reviewedAt");
});

it("shows agents the learner's answer and the criteria", async () => {
  const { db, run } = await canvasSetup(mentor);
  const row = await addNode(db, {
    canvasId: run.canvasId,
    kind: "task",
    payload: {
      title: "Derive the recurrence",
      label: "T1",
      status: "submitted",
      criteria: "A closed form",
      answer: "$a_n = 2^n$",
    },
  });
  const text = describeCanvas(await loadDetail(db, run.canvasId), reviewer, [
    row.id,
  ]);

  expect(text).toContain("status: In review");
  expect(text).toContain("criteria: A closed form");
  expect(text).toContain("$a_n = 2^n$");
  expect(text).toContain("you may change: review");
});

it("maps /mentor and /review onto the Prover and Referee", () => {
  expect(parseCommand("/mentor goal")).toMatchObject({ role: "prover" });
  expect(parseCommand("/review T2")).toMatchObject({
    role: "referee",
    ref: "T2",
  });
});

it("hides literature search and scratch code from learning runs", () => {
  const hidden = hiddenTools({ canvasId: "c", author: mentor });

  expect(hidden).toContain("search_literature");
  expect(hidden).toContain("check_python");
  expect(hidden).toContain("search_lean");
  expect(hiddenTools({ canvasId: "c", author: reviewer })).not.toContain(
    "search_lean",
  );
  // Outside a learning project only the export run's tools are hidden.
  expect(
    [...hiddenTools({ canvasId: "c", author: { role: "prover" } })].sort(),
  ).toEqual([
    "edit_preprint",
    "finish_preprint",
    "read_preprint",
    "write_preprint",
  ]);
});

it("asks the Mentor for one question per task", async () => {
  const { LEARNING_ROLE_PROMPTS } = await import("../../roles.js");

  expect(LEARNING_ROLE_PROMPTS.prover).toContain("One task is one question");
});
