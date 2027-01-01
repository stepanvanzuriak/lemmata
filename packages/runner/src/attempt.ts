import {
  addAttemptUsage,
  addAttemptEvent,
  finishAttempt,
  setAttemptSession,
  startAttempt,
  type Attempt,
  type AttemptStatus,
  type Db,
} from "core";
import type {
  DoneReason,
  RunEvent,
  AgentAdapter,
  StartOptions,
  RunHandle,
  Usage,
} from "./runner.js";

/** Abort reason for runs cut off by a shutdown rather than by the user. */
export const INTERRUPTED = "interrupted";

export type RunAttemptOptions = {
  db: Db;
  adapter: AgentAdapter;
  projectId: string;
  canvasId?: string | null;
  title: string;
  options: StartOptions;
  maxTokens: number;
  requestId?: string;
  signal?: AbortSignal;
  onStart?: (attempt: Attempt) => void | Promise<void>;
  transcript?: Record<string, unknown>;
};

const STATUS: Record<DoneReason, Exclude<AttemptStatus, "running">> = {
  completed: "done",
  aborted: "aborted",
  interrupted: "interrupted",
  budget: "stopped_budget",
  turns: "stopped_turns",
  error: "error",
};

async function previousCodexUsage(
  db: Db,
  projectId: string,
  sessionId: string,
): Promise<Usage | undefined> {
  const previous = await db.query.attempt.findFirst({
    where: {
      projectId,
      sessionId,
      model: { like: "codex:%" },
      OR: [
        { inputTokens: { gt: 0 } },
        { outputTokens: { gt: 0 } },
        { cacheReadTokens: { gt: 0 } },
        { cacheWriteTokens: { gt: 0 } },
      ],
    },
    orderBy: { startedAt: "desc", id: "desc" },
  });
  if (!previous) {
    return;
  }
  const event = await db.query.attemptEvent.findFirst({
    where: { attemptId: previous.id, kind: "agent.usage" },
    orderBy: { id: "desc" },
  });
  return (
    (event && JSON.parse(event.data).sessionTotal) ?? {
      input: previous.inputTokens,
      output: previous.outputTokens,
      cacheRead: previous.cacheReadTokens,
      cacheWrite: previous.cacheWriteTokens,
    }
  );
}

function incrementalUsage(total: Usage, prior?: Usage): Usage {
  if (
    !prior ||
    total.input < prior.input ||
    total.output < prior.output ||
    total.cacheRead < prior.cacheRead ||
    total.cacheWrite < prior.cacheWrite
  ) {
    return total;
  }
  return {
    input: total.input - prior.input,
    output: total.output - prior.output,
    cacheRead: total.cacheRead - prior.cacheRead,
    cacheWrite: total.cacheWrite - prior.cacheWrite,
  };
}

export async function runAttempt(
  {
    db,
    adapter,
    projectId,
    canvasId,
    title,
    options,
    maxTokens,
    requestId,
    signal,
    onStart,
    transcript,
  }: RunAttemptOptions,
  onEvent: (event: RunEvent) => void | Promise<void> = () => {},
): Promise<Attempt> {
  const row = await startAttempt(db, {
    projectId,
    canvasId,
    title,
    model: `${adapter.name}:${options.model?.id ?? ""}`,
    requestId,
  });
  let handle: RunHandle | undefined;
  let spent = 0;
  let reason: DoneReason = "completed";
  let overBudget = false;

  const abort = () => {
    handle?.abort().catch(() => {});
  };

  const record = async (kind: string, data: unknown) => {
    if (transcript) {
      await addAttemptEvent(db, row.id, kind, data);
    }
  };
  const emit = async (event: RunEvent) => {
    await record(`agent.${event.type}`, event);
    if (event.type !== "provider") {
      await onEvent(event);
    }
  };

  try {
    await onStart?.(row);
    await record("run.start", {
      ...transcript,
      prompt: options.prompt,
      systemPromptAddendum: options.systemPromptAddendum,
      resumeSessionId: options.resumeSessionId,
      model: row.model,
      cwd: options.cwd,
      maxTokens,
      maxTurns: options.maxTurns,
    });
    handle = adapter.start(
      transcript ? { ...options, captureRawEvents: true } : options,
    );
    signal?.addEventListener("abort", abort, { once: true });
    if (signal?.aborted) {
      abort();
    }
    let sessionId = options.resumeSessionId;
    for await (const raw of handle.events) {
      let event = raw;
      if (event.type === "done") {
        reason = overBudget ? "budget" : event.reason;
        if (reason === "aborted" && signal?.reason === INTERRUPTED) {
          reason = "interrupted";
        }
        await emit({ type: "done", reason });
        break;
      }

      if (
        event.type === "usage" &&
        event.final &&
        adapter.name === "codex" &&
        sessionId
      ) {
        const sessionTotal = event.usage;
        const prior =
          sessionId === options.resumeSessionId
            ? await previousCodexUsage(db, projectId, sessionId)
            : undefined;
        event = { ...event, usage: incrementalUsage(sessionTotal, prior) };
        await addAttemptEvent(db, row.id, "agent.usage", {
          ...event,
          sessionTotal,
        });
        await onEvent(event);
      } else {
        await emit(event);
      }

      if (event.type === "session") {
        sessionId = event.sessionId;
        await setAttemptSession(db, row.id, event.sessionId);
      }
      if (event.type === "usage") {
        await addAttemptUsage(db, row.id, event.usage);
        const { input, output, cacheRead, cacheWrite } = event.usage;
        spent += input + output + cacheRead + cacheWrite;

        if (spent > maxTokens && !overBudget && !event.final) {
          overBudget = true;
          await handle.abort();
        }
      }
    }
  } catch (error) {
    reason = "error";
    await emit({ type: "error", message: String(error) });
  } finally {
    signal?.removeEventListener("abort", abort);
  }

  const finished = await finishAttempt(db, row.id, STATUS[reason]);
  await record("run.finish", {
    status: finished.status,
    finishedAt: finished.finishedAt,
  });
  return finished;
}
