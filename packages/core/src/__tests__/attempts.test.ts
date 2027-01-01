import { expect, it } from "vitest";
import {
  addMessage,
  listCanvases,
  listMessages,
  recoverAttempts,
  savePartialReply,
  createProject,
  finishAttempt,
  listAttempts,
  MIGRATIONS_FOLDER,
  openDb,
  startAttempt,
} from "../index.js";

it("marks attempts left running by a previous daemon as interrupted", async () => {
  const db = await openDb(":memory:", MIGRATIONS_FOLDER);
  const project = await createProject(db, { title: "P", statement: "S" });
  const stale = await startAttempt(db, { projectId: project.id, title: "a" });
  const done = await startAttempt(db, { projectId: project.id, title: "b" });
  await finishAttempt(db, done.id, "done");

  expect(await recoverAttempts(db)).toBe(1);

  const rows = new Map((await listAttempts(db)).map((a) => [a.id, a]));
  expect(rows.get(stale.id)).toMatchObject({ status: "interrupted" });
  expect(rows.get(stale.id)!.finishedAt).toBeTruthy();
  expect(rows.get(done.id)).toMatchObject({ status: "done" });
});

it("keeps the partial reply of an interrupted run in its thread", async () => {
  const db = await openDb(":memory:", MIGRATIONS_FOLDER);
  const project = await createProject(db, { title: "P" });
  const [canvas] = await listCanvases(db, project.id);
  const canvasId = canvas!.id;
  const request = await addMessage(db, {
    canvasId,
    role: "user",
    text: "/literature goal",
    target: "g",
  });
  const run = await startAttempt(db, {
    projectId: project.id,
    canvasId,
    title: "/literature goal",
    requestId: request.id,
  });
  await savePartialReply(db, run.id, "Found two papers.");
  await recoverAttempts(db);

  expect((await listMessages(db, canvasId)).at(-1)).toMatchObject({
    role: "assistant",
    text: "Found two papers.",
    target: "g",
    attemptId: run.id,
    attemptStatus: "interrupted",
  });
});
