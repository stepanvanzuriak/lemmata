import { and, eq, inArray } from "drizzle-orm";
import type { Db } from "./db/index.js";
import {
  canvas,
  canvasEdge,
  canvasNode,
  project,
  type Canvas,
  type CanvasEdge,
  type CanvasNode,
  type CreateCanvasEdgeInput,
  type CreateCanvasNodeInput,
} from "./db/schema.js";
import { isoNow } from "./ids.js";
import { assertModuleName } from "./modules.js";
import { assertPackages, assertRunSettings } from "./packages.js";

export type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];
export type Executor = Db | Tx;

export type NodePayload = Record<string, unknown>;

export type CanvasDetail = {
  canvas: Canvas;
  nodes: CanvasNode[];
  edges: CanvasEdge[];
};

export type NodeInput = Omit<CreateCanvasNodeInput, "payload"> & {
  payload?: NodePayload;
};

export type NodePosition = {
  id: string;
  x: number;
  y: number;
  w?: number;
  h?: number;
};

export class EditConflict extends Error {}

export class GoalNodeError extends Error {
  constructor(public readonly nodeId: string) {
    super(`The goal node ${nodeId} cannot be deleted`);
    this.name = "GoalNodeError";
  }
}

export class BranchError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "BranchError";
  }
}

export class NotFoundError extends Error {
  constructor(what: string, id: string) {
    super(`${what} ${id} not found`);
    this.name = "NotFoundError";
  }
}

function touchCanvas(db: Executor, id: string, now: string) {
  return db.update(canvas).set({ updatedAt: now }).where(eq(canvas.id, id));
}

export function parsePayload(raw: string): NodePayload {
  try {
    const value: unknown = JSON.parse(raw);
    return value && typeof value === "object" && !Array.isArray(value)
      ? (value as NodePayload)
      : {};
  } catch {
    return {};
  }
}

export function listCanvases(db: Db, projectId: string): Promise<Canvas[]> {
  return db.query.canvas.findMany({
    where: { projectId },
    orderBy: { updatedAt: "desc" },
  });
}

export async function getCanvas(
  db: Db,
  id: string,
): Promise<CanvasDetail | null> {
  const row = await db.query.canvas.findFirst({
    where: { id },
    with: {
      nodes: { orderBy: { createdAt: "asc" } },
      edges: { orderBy: { createdAt: "asc" } },
    },
  });

  if (!row) {
    return null;
  }

  const { nodes, edges, ...rest } = row;
  return { canvas: rest, nodes, edges };
}

export async function insertCanvasWithGoal(
  tx: Executor,
  projectId: string,
  title = "",
): Promise<Canvas> {
  const [owner] = await tx
    .select()
    .from(project)
    .where(eq(project.id, projectId));

  if (!owner) {
    throw new NotFoundError("project", projectId);
  }

  const now = isoNow();
  const [row] = await tx
    .insert(canvas)
    .values({ projectId, title, createdAt: now, updatedAt: now })
    .returning();

  await tx.insert(canvasNode).values({
    canvasId: row!.id,
    kind: "goal",
    payload: JSON.stringify({
      title: owner.title,
      text: owner.statement,
      status: "open",
    }),
    createdAt: now,
    updatedAt: now,
  });

  return row!;
}

export function createCanvas(
  db: Db,
  projectId: string,
  title?: string,
): Promise<Canvas> {
  return db.transaction((tx) => insertCanvasWithGoal(tx, projectId, title));
}

export async function addNode(db: Db, input: NodeInput): Promise<CanvasNode> {
  const now = isoNow();
  return db.transaction(async (tx) => {
    await assertModuleName(tx, {
      canvasId: input.canvasId,
      kind: input.kind,
      name: input.payload?.module,
    });
    assertPackages(input.kind, input.payload?.packages);
    assertRunSettings(input.kind, input.payload);
    const [row] = await tx
      .insert(canvasNode)
      .values({
        canvasId: input.canvasId,
        kind: input.kind,
        x: input.x,
        y: input.y,
        w: input.w,
        h: input.h,
        payload: JSON.stringify(input.payload ?? {}),
        createdBy: input.createdBy,
        createdAt: now,
        updatedAt: now,
      })
      .returning();

    await touchCanvas(tx, input.canvasId, now);
    return row!;
  });
}

export async function updateNode(
  db: Db,
  id: string,
  patch: NodePayload,
  expectedVersion?: string,
): Promise<CanvasNode | undefined> {
  const now = isoNow();
  return db.transaction(async (tx) => {
    const [current] = await tx
      .select()
      .from(canvasNode)
      .where(eq(canvasNode.id, id));

    if (!current) {
      return undefined;
    }

    if (
      expectedVersion !== undefined &&
      current.updatedAt !== expectedVersion
    ) {
      throw new EditConflict(
        "This card changed while you were editing it. Copy your edits, then reopen the card to review the latest version.",
      );
    }
    const previous = parsePayload(current.payload);
    const payload = { ...previous, ...patch };

    if ("module" in patch && patch.module !== previous.module) {
      await assertModuleName(tx, {
        canvasId: current.canvasId,
        kind: current.kind,
        name: patch.module,
        nodeId: id,
      });
      if (!patch.module) {
        delete payload.module;
      }
    }

    if ("timeoutMinutes" in patch || "params" in patch) {
      assertRunSettings(current.kind, patch);
      if ("timeoutMinutes" in patch && patch.timeoutMinutes == null) {
        delete payload.timeoutMinutes;
      }
      if (
        "params" in patch &&
        !(patch.params as unknown[] | null | undefined)?.length
      ) {
        delete payload.params;
      }
    }

    if ("packages" in patch) {
      assertPackages(current.kind, patch.packages);
      if (!(patch.packages as string[] | null | undefined)?.length) {
        delete payload.packages;
      }
    }

    if (
      ("source" in patch && patch.source !== previous.source) ||
      JSON.stringify(payload.params) !== JSON.stringify(previous.params) ||
      JSON.stringify(payload.packages) !== JSON.stringify(previous.packages)
    ) {
      delete payload.run;
    }

    const [row] = await tx
      .update(canvasNode)
      .set({
        payload: JSON.stringify(payload),
        updatedAt: now,
      })
      .where(eq(canvasNode.id, id))
      .returning();

    await touchCanvas(tx, current.canvasId, now);
    return row;
  });
}

export function setNodeCollapsed(
  db: Db,
  id: string,
  collapsed: boolean,
): Promise<CanvasNode | undefined> {
  return db.transaction(async (tx) => {
    const [row] = await tx
      .update(canvasNode)
      .set({ collapsed })
      .where(eq(canvasNode.id, id))
      .returning();
    if (row) {
      await touchCanvas(tx, row.canvasId, isoNow());
    }
    return row;
  });
}

export function updateNodePositions(
  db: Db,
  canvasId: string,
  positions: NodePosition[],
): Promise<void> {
  const now = isoNow();
  return db.transaction(async (tx) => {
    for (const { id, x, y, w, h } of positions) {
      await tx
        .update(canvasNode)
        .set({ x, y, w, h })
        .where(and(eq(canvasNode.id, id), eq(canvasNode.canvasId, canvasId)));
    }
    await touchCanvas(tx, canvasId, now);
  });
}

export async function deleteNode(
  db: Db,
  id: string,
): Promise<CanvasNode | undefined> {
  return db.transaction(async (tx) => {
    const [current] = await tx
      .select()
      .from(canvasNode)
      .where(eq(canvasNode.id, id));
    if (!current) {
      return undefined;
    }
    if (current.kind === "goal") {
      throw new GoalNodeError(id);
    }

    await tx.delete(canvasNode).where(eq(canvasNode.id, id));
    await touchCanvas(tx, current.canvasId, isoNow());
    return current;
  });
}

export async function addEdge(
  db: Db,
  input: CreateCanvasEdgeInput,
): Promise<CanvasEdge> {
  const now = isoNow();
  return db.transaction(async (tx) => {
    await tx
      .insert(canvasEdge)
      .values({
        canvasId: input.canvasId,
        fromNode: input.fromNode,
        toNode: input.toNode,
        kind: input.kind,
        createdAt: now,
        updatedAt: now,
      })
      .onConflictDoNothing();

    const [row] = await tx
      .select()
      .from(canvasEdge)
      .where(
        and(
          eq(canvasEdge.fromNode, input.fromNode),
          eq(canvasEdge.toNode, input.toNode),
          eq(canvasEdge.kind, input.kind),
        ),
      );

    await touchCanvas(tx, input.canvasId, now);
    return row!;
  });
}

export async function deleteEdge(
  db: Db,
  id: string,
): Promise<CanvasEdge | undefined> {
  const [row] = await db
    .delete(canvasEdge)
    .where(eq(canvasEdge.id, id))
    .returning();

  if (row) {
    await touchCanvas(db, row.canvasId, isoNow());
  }
  return row;
}

const BRANCHABLE = new Set(["hypothesis", "route", "statement", "note"]);

export function branchCanvas(
  db: Db,
  nodeId: string,
): Promise<{ canvas: Canvas; moved: string[]; link: string }> {
  return db.transaction(async (tx) => {
    const [root] = await tx
      .select()
      .from(canvasNode)
      .where(eq(canvasNode.id, nodeId));

    if (!root) {
      throw new NotFoundError("node", nodeId);
    }
    if (!BRANCHABLE.has(root.kind)) {
      throw new BranchError(`A ${root.kind} card cannot start a new canvas`);
    }

    const source = await tx.query.canvas.findFirst({
      where: { id: root.canvasId },
      with: { nodes: true, edges: true },
    });
    const kinds = new Map(source!.nodes.map((n) => [n.id, n.kind]));
    const children = new Map<string, string[]>();
    for (const { fromNode, toNode } of source!.edges) {
      children.set(fromNode, [...(children.get(fromNode) ?? []), toNode]);
    }

    const moved = new Set<string>();
    const pending = [root.id];
    while (pending.length) {
      const id = pending.pop()!;
      const kind = kinds.get(id);
      if (moved.has(id) || kind === "goal") {
        continue;
      }
      moved.add(id);
      pending.push(...(children.get(id) ?? []));
    }

    const now = isoNow();
    const title = String(parsePayload(root.payload).title ?? "").trim();

    const [created] = await tx
      .insert(canvas)
      .values({
        projectId: source!.projectId,
        title: title || source!.title,
        parentCanvasId: source!.id,
        createdAt: now,
        updatedAt: now,
      })
      .returning();
    const canvasId = created!.id;

    const [link] = await tx
      .insert(canvasNode)
      .values({
        canvasId: source!.id,
        kind: "canvas",
        x: root.x,
        y: root.y,
        payload: JSON.stringify({
          title: title || created!.title,
          canvasId,
        }),
        createdBy: "user",
        createdAt: now,
        updatedAt: now,
      })
      .returning({ id: canvasNode.id });

    const ids = [...moved];
    await tx
      .update(canvasNode)
      .set({ canvasId })
      .where(inArray(canvasNode.id, ids));

    for (const edge of source!.edges) {
      const from = moved.has(edge.fromNode);
      const to = moved.has(edge.toNode);
      if (from && to) {
        await tx
          .update(canvasEdge)
          .set({ canvasId })
          .where(eq(canvasEdge.id, edge.id));
      } else if (to && edge.toNode === root.id) {
        await tx
          .update(canvasEdge)
          .set({ toNode: link!.id })
          .where(eq(canvasEdge.id, edge.id));
      } else if (from && edge.fromNode === root.id) {
        await tx
          .update(canvasEdge)
          .set({ fromNode: link!.id })
          .where(eq(canvasEdge.id, edge.id));
      } else if (from || to) {
        await tx.delete(canvasEdge).where(eq(canvasEdge.id, edge.id));
      }
    }

    const { label: _label, ...rootPayload } = parsePayload(root.payload);
    const status = ["proved", "disproved"].includes(String(rootPayload.status))
      ? rootPayload.status
      : "open";
    await tx
      .update(canvasNode)
      .set({
        kind: "goal",
        payload: JSON.stringify({ ...rootPayload, status }),
        updatedAt: now,
      })
      .where(eq(canvasNode.id, root.id));

    await touchCanvas(tx, source!.id, now);
    return { canvas: created!, moved: ids, link: link!.id };
  });
}
