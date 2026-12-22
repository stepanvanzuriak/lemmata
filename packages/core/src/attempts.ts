import { and, eq, gt, notLike, sql } from "drizzle-orm";
import type { Db } from "./db/index.js";
import {
  attempt,
  chatMessage,
  type Attempt,
  type AttemptStatus,
} from "./db/schema.js";
import { isoNow } from "./ids.js";

export type AttemptUsage = {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
};

export async function startAttempt(
  db: Db,
  input: {
    projectId: string;
    canvasId?: string | null;
    title: string;
    model?: string | null;
    requestId?: string | null;
  },
): Promise<Attempt> {
  const [row] = await db
    .insert(attempt)
    .values({
      projectId: input.projectId,
      canvasId: input.canvasId ?? null,
      title: input.title,
      model: input.model ?? null,
      requestId: input.requestId ?? null,
      startedAt: isoNow(),
    })
    .returning();

  return row!;
}

export async function addAttemptUsage(
  db: Db,
  id: string,
  usage: AttemptUsage,
): Promise<void> {
  await db
    .update(attempt)
    .set({
      inputTokens: sql`${attempt.inputTokens} + ${usage.input}`,
      outputTokens: sql`${attempt.outputTokens} + ${usage.output}`,
      cacheReadTokens: sql`${attempt.cacheReadTokens} + ${usage.cacheRead}`,
      cacheWriteTokens: sql`${attempt.cacheWriteTokens} + ${usage.cacheWrite}`,
    })
    .where(eq(attempt.id, id));
}

export async function setAttemptSession(
  db: Db,
  id: string,
  sessionId: string,
): Promise<void> {
  await db.update(attempt).set({ sessionId }).where(eq(attempt.id, id));
}

export async function finishAttempt(
  db: Db,
  id: string,
  status: Exclude<AttemptStatus, "running">,
): Promise<Attempt> {
  const [row] = await db
    .update(attempt)
    .set({ status, finishedAt: isoNow(), partialReply: null })
    .where(eq(attempt.id, id))
    .returning();

  return row!;
}

export async function savePartialReply(
  db: Db,
  id: string,
  text: string,
): Promise<void> {
  await db
    .update(attempt)
    .set({ partialReply: text })
    .where(eq(attempt.id, id));
}

/**
 * Closes the runs a previous daemon left open, and saves what each had
 * replied so far as a message, so the chat shows it and can continue it.
 */
export async function recoverAttempts(db: Db): Promise<number> {
  const stale = await db.query.attempt.findMany({
    where: { status: "running" },
  });

  for (const row of stale) {
    const request = row.requestId
      ? await db.query.chatMessage.findFirst({ where: { id: row.requestId } })
      : undefined;

    await db.transaction(async (tx) => {
      if (request) {
        await tx.insert(chatMessage).values({
          canvasId: request.canvasId,
          role: "assistant",
          text: row.partialReply?.trim() || "(interrupted)",
          attemptId: row.id,
          agentId: request.agentId,
          target: request.target,
          createdAt: isoNow(),
        });
      }
      await tx
        .update(attempt)
        .set({
          status: "interrupted",
          finishedAt: isoNow(),
          partialReply: null,
        })
        .where(eq(attempt.id, row.id));
    });
  }
  return stale.length;
}

/** Runs cut off since `since` that were not themselves resumed automatically. */
export function interruptedSince(db: Db, since: string): Promise<Attempt[]> {
  return db
    .select()
    .from(attempt)
    .where(
      and(
        eq(attempt.status, "interrupted"),
        gt(attempt.finishedAt, since),
        notLike(attempt.title, "Resumed: %"),
      ),
    );
}

export function listAttempts(
  db: Db,
  filter: { projectId?: string; canvasId?: string } = {},
): Promise<Attempt[]> {
  return db.query.attempt.findMany({
    where: {
      ...(filter.projectId && { projectId: filter.projectId }),
      ...(filter.canvasId && { canvasId: filter.canvasId }),
    },
    orderBy: { startedAt: "desc" },
  });
}

export const attemptTokens = (row: Attempt) =>
  row.inputTokens +
  row.outputTokens +
  row.cacheReadTokens +
  row.cacheWriteTokens;
