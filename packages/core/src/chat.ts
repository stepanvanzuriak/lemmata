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

export async function listMessages(
  db: Db,
  canvasId: string,
  page: { limit?: number; before?: string } = {},
): Promise<ChatMessage[]> {
  if (page.limit === undefined) {
    return db.query.chatMessage.findMany({
      where: { canvasId, archivedBy: { isNull: true } },
      orderBy: { createdAt: "asc" },
    });
  }

  const rows = await db.query.chatMessage.findMany({
    where: {
      canvasId,
      archivedBy: { isNull: true },
      ...(page.before ? { id: { lt: page.before } } : {}),
    },
    orderBy: { createdAt: "desc", id: "desc" },
    limit: page.limit,
  });

  return rows.reverse();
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
