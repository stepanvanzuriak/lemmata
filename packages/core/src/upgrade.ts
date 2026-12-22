type Row = Record<string, unknown>;

const isRow = (value: unknown): value is Row =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** Project files and exports from before `familiarity` had a `mode`. */
export function upgradeProject(value: unknown): unknown {
  if (!isRow(value) || value.familiarity !== undefined) {
    return value;
  }
  const { mode, ...project } = value;
  return { ...project, familiarity: mode === "learning" ? "none" : "expert" };
}

const ROUTE_STATUS: Record<string, string> = {
  accepted: "worked",
  submitted: "submitted",
  "needs-work": "needs-work",
};

/**
 * Renames old card kinds: attacks are routes, and learning tasks are human
 * routes whose answer is an attached note. Ids match the SQL migration.
 */
export function upgradeCanvas(value: unknown): unknown {
  if (!isRow(value) || !Array.isArray(value.nodes)) {
    return value;
  }
  const nodes: unknown[] = [];
  const edges: unknown[] = [];

  for (const node of value.nodes as unknown[]) {
    if (!isRow(node) || (node.kind !== "attack" && node.kind !== "task")) {
      nodes.push(node);
      continue;
    }
    if (node.kind === "attack") {
      nodes.push({ ...node, kind: "route" });
      continue;
    }
    const packed = typeof node.payload === "string";
    const pack = (payload: Row) => (packed ? JSON.stringify(payload) : payload);
    const { answer, ...payload } = (
      packed ? JSON.parse(node.payload as string) : (node.payload ?? {})
    ) as Row;

    nodes.push({
      ...node,
      kind: "route",
      payload: pack({
        ...payload,
        assignee: "human",
        status: ROUTE_STATUS[String(payload.status)] ?? "open",
      }),
    });
    if (typeof answer !== "string" || !answer.trim()) {
      continue;
    }
    nodes.push({
      ...node,
      id: `${String(node.id)}N`,
      kind: "note",
      y: Number(node.y ?? 0) + 240,
      w: 0,
      h: 0,
      createdBy: "user",
      payload: pack({
        title: `Answer to ${String(payload.label ?? "the task")}`,
        markdown: answer,
      }),
    });
    edges.push({
      id: `${String(node.id)}E`,
      canvasId: node.canvasId,
      fromNode: node.id,
      toNode: `${String(node.id)}N`,
      kind: "answered-by",
      createdAt: node.createdAt,
      updatedAt: node.updatedAt,
    });
  }
  return {
    ...value,
    nodes,
    edges: [...((value.edges as unknown[]) ?? []), ...edges],
  };
}
