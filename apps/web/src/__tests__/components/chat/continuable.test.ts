import type { ChatMessage } from "shared";
import { expect, it } from "vitest";
import { stoppedRun } from "../../../components/chat/continuable";

const message = (fields: Partial<ChatMessage>) =>
  ({
    role: "user",
    text: "",
    agentId: null,
    target: "goal",
    attemptId: null,
    ...fields,
  }) as ChatMessage;

const stopped = (fields: Partial<ChatMessage> = {}) =>
  message({
    role: "assistant",
    attemptId: "a1",
    attemptStatus: "stopped_budget",
    ...fields,
  });

it("offers Continue for the last stopped run of a thread", () => {
  const asked = message({ text: "/literature goal" });
  const other = message({ target: "h1", text: "/prover H1" });

  expect(stoppedRun([asked, stopped(), other], 1, asked)).toMatchObject({
    attemptId: "a1",
    runKey: "literature",
  });
  expect(
    stoppedRun([stopped({ attemptStatus: "stopped_turns" })], 0, undefined),
  ).toMatchObject({ reason: "Stopped at the turn limit", runKey: "assistant" });
});

it("hides Continue after newer work, for finished runs and for resets", () => {
  const asked = message({ text: "/reset" });

  expect(stoppedRun([stopped(), stopped()], 0, undefined)).toBeNull();
  expect(
    stoppedRun([stopped({ attemptStatus: "done" })], 0, undefined),
  ).toBeNull();
  expect(stoppedRun([asked, stopped()], 1, asked)).toBeNull();
});
