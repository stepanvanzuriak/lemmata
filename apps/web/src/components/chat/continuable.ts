import type { ChatMessage } from "shared";

const STOPPED: Partial<Record<string, string>> = {
  stopped_budget: "Stopped at the token cap",
  stopped_turns: "Stopped at the turn limit",
  interrupted: "Interrupted by a restart",
};

const TASK_KEY = /^\/(literature|export|dev)\b/;

export type Stopped = { attemptId: string; reason: string; runKey: string };

/** Set when a reply ended early and nothing newer ran in its thread. */
export function stoppedRun(
  messages: ChatMessage[],
  index: number,
  asked: ChatMessage | undefined,
): Stopped | null {
  const reply = messages[index]!;
  const reason = STOPPED[reply.attemptStatus ?? ""];
  const text = asked?.text.trim() ?? "";
  const followed = messages
    .slice(index + 1)
    .some((m) => m.agentId === reply.agentId && m.target === reply.target);

  if (
    reply.role !== "assistant" ||
    !reply.attemptId ||
    !reason ||
    followed ||
    /^\/reset\b/.test(text)
  ) {
    return null;
  }
  return {
    attemptId: reply.attemptId,
    reason,
    runKey: reply.agentId ?? text.match(TASK_KEY)?.[1] ?? "assistant",
  };
}
