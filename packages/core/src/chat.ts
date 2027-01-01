import {
  and,
  asc,
  desc,
  eq,
  isNotNull,
  isNull,
  lt,
  lte,
  like,
  or,
  sql,
} from "drizzle-orm";
import type { Db } from "./db/index.js";
import {
  attempt,
  chatMessage,
  type Attempt,
  type CardExchange,
  type ChatMessage,
} from "./db/schema.js";
import { isoNow } from "./ids.js";

export async function addMessage(
  db: Db,
  input: {
    canvasId: string;
    role: ChatMessage["role"];
    text: string;
    attemptId?: string | null;
    agentId?: string | null;
    target?: string | null;
    cards?: string[] | null;
  },
): Promise<ChatMessage> {
  const [row] = await db
    .insert(chatMessage)
    .values({ ...input, createdAt: isoNow() })
    .returning();
  return row!;
}

const withStatus = ({
  attempt: run,
  ...message
}: ChatMessage & {
  attempt?: Pick<Attempt, "status"> | null;
}): ChatMessage => ({
  ...message,
  attemptStatus: run?.status ?? null,
});

const attemptStatus = { attempt: { columns: { status: true } } } as const;

export async function listMessages(
  db: Db,
  canvasId: string,
  page: { limit?: number; before?: string } = {},
): Promise<ChatMessage[]> {
  if (page.limit === undefined) {
    const all = await db.query.chatMessage.findMany({
      where: { canvasId, archivedBy: { isNull: true } },
      orderBy: { createdAt: "asc" },
      with: attemptStatus,
    });
    return all.map(withStatus);
  }

  const rows = await db.query.chatMessage.findMany({
    where: {
      canvasId,
      archivedBy: { isNull: true },
      ...(page.before ? { id: { lt: page.before } } : {}),
    },
    orderBy: { createdAt: "desc", id: "desc" },
    limit: page.limit,
    with: attemptStatus,
  });

  return rows.reverse().map(withStatus);
}

export async function archiveMessages(
  db: Db,
  canvasId: string,
  before: string,
  by: string,
): Promise<number> {
  const rows = await db
    .update(chatMessage)
    .set({ archivedBy: by })
    .where(
      and(
        eq(chatMessage.canvasId, canvasId),
        isNull(chatMessage.archivedBy),
        lt(chatMessage.id, before),
      ),
    )
    .returning({ id: chatMessage.id });
  return rows.length;
}

export async function restoreMessages(
  db: Db,
  canvasId: string,
  by?: string,
): Promise<number> {
  const rows = await db
    .update(chatMessage)
    .set({ archivedBy: null })
    .where(
      and(
        eq(chatMessage.canvasId, canvasId),
        by ? eq(chatMessage.archivedBy, by) : isNotNull(chatMessage.archivedBy),
      ),
    )
    .returning({ id: chatMessage.id });
  return rows.length;
}

export async function lastSessionId(
  db: Db,
  canvasId: string,
  agentId: string | null,
  target: string | null,
  provider?: string,
  maxAgeMs?: number,
): Promise<string | null> {
  const [row] = await db
    .select({ sessionId: attempt.sessionId, startedAt: attempt.startedAt })
    .from(chatMessage)
    .innerJoin(attempt, eq(chatMessage.attemptId, attempt.id))
    .where(
      and(
        eq(chatMessage.canvasId, canvasId),
        agentId
          ? eq(chatMessage.agentId, agentId)
          : isNull(chatMessage.agentId),
        target ? eq(chatMessage.target, target) : isNull(chatMessage.target),
        isNotNull(attempt.sessionId),
        provider ? like(attempt.model, `${provider}:%`) : undefined,
        isNull(chatMessage.archivedBy),
      ),
    )
    .orderBy(desc(chatMessage.createdAt))
    .limit(1);

  if (
    row &&
    maxAgeMs !== undefined &&
    Date.now() - Date.parse(row.startedAt) > maxAgeMs
  ) {
    return null;
  }

  return row?.sessionId ?? null;
}

const sameRun = (agentId: string | null, target: string | null) =>
  and(
    agentId ? eq(chatMessage.agentId, agentId) : isNull(chatMessage.agentId),
    target ? eq(chatMessage.target, target) : isNull(chatMessage.target),
  );

export const ATTEMPT_TITLE = 80;

const FOLLOW_UP = /^(Continue|Resumed): /;

export const attemptTitle = (text: string, followUp?: "Continue" | "Resumed") =>
  `${followUp ? `${followUp}: ` : ""}${text.slice(0, ATTEMPT_TITLE)}`;

/**
 * What it takes to continue a stopped run: its attempt and the request that
 * started it. `latest` is false once anything newer ran in the same thread.
 */
export async function findContinuation(
  db: Db,
  canvasId: string,
  attemptId: string,
): Promise<{
  attempt: Attempt;
  request: ChatMessage;
  latest: boolean;
} | null> {
  const reply = await db.query.chatMessage.findFirst({
    where: {
      canvasId,
      attemptId,
      role: "assistant",
      archivedBy: { isNull: true },
    },
    with: { attempt: true },
  });

  if (!reply?.attempt) {
    return null;
  }
  const thread = (await db
    .select()
    .from(chatMessage)
    .where(
      and(
        eq(chatMessage.canvasId, canvasId),
        isNull(chatMessage.archivedBy),
        sameRun(reply.agentId, reply.target),
      ),
    )
    .orderBy(
      desc(chatMessage.createdAt),
      desc(chatMessage.id),
    )) as ChatMessage[];
  const at = thread.findIndex((m) => m.id === reply.id);
  const { title } = reply.attempt;
  // Tasks such as /reset and /export share a thread, so match the text too.
  const asked = title.replace(FOLLOW_UP, "");
  const request = thread
    .slice(at + 1)
    .find((m) => m.role === "user" && attemptTitle(m.text) === asked);

  return request ? { attempt: reply.attempt, request, latest: at === 0 } : null;
}

const runKey = (m: ChatMessage) => `${m.agentId ?? ""}|${m.target ?? ""}`;

export async function listCardExchanges(
  db: Db,
  cardId: string,
): Promise<CardExchange[]> {
  const rows = (await db
    .select()
    .from(chatMessage)
    .where(
      or(
        eq(chatMessage.target, cardId),
        sql`exists (select 1 from json_each(${chatMessage.cards}) where value = ${cardId})`,
      ),
    )
    .orderBy(asc(chatMessage.createdAt))) as ChatMessage[];

  const seen = new Set(rows.map((m) => m.id));
  for (const reply of rows.filter(
    (m) => m.role === "assistant" && m.target !== cardId,
  )) {
    const [request] = (await db
      .select()
      .from(chatMessage)
      .where(
        and(
          eq(chatMessage.canvasId, reply.canvasId),
          eq(chatMessage.role, "user"),
          sameRun(reply.agentId, reply.target),
          lte(chatMessage.createdAt, reply.createdAt),
        ),
      )
      .orderBy(desc(chatMessage.createdAt))
      .limit(1)) as ChatMessage[];

    if (request && !seen.has(request.id)) {
      seen.add(request.id);
      rows.push(request);
    }
  }

  rows.sort(
    (a, b) =>
      a.createdAt.localeCompare(b.createdAt) ||
      Number(a.role === "assistant") - Number(b.role === "assistant"),
  );

  const open = new Map<string, CardExchange>();
  const exchanges: CardExchange[] = [];

  for (const message of rows) {
    const key = runKey(message);
    if (message.role === "user") {
      const exchange = { request: message, reply: null };
      open.set(key, exchange);
      exchanges.push(exchange);
      continue;
    }
    const exchange = open.get(key);
    if (exchange) {
      exchange.reply = message;
      open.delete(key);
    } else {
      exchanges.push({ request: null, reply: message });
    }
  }

  return exchanges;
}
