import { and, eq, inArray, isNotNull, ne, sql } from "drizzle-orm";
import type { Executor } from "./canvases.js";
import { canvas, canvasNode } from "./db/schema.js";

export type ModuleKind = "python" | "lean";

/** Library roots a Lean module card must not shadow. */
const LEAN_RESERVED = new Set([
  "Mathlib",
  "Init",
  "Std",
  "Lean",
  "Lake",
  "Batteries",
  "Aesop",
  "Qq",
  "ProofWidgets",
  "Plausible",
  "ImportGraph",
  "LeanSearchClient",
]);

/** Modules a python card imports from the standard library or the check environment; a module card must not shadow them. */
const PYTHON_RESERVED = new Set([
  "abc",
  "array",
  "bisect",
  "builtins",
  "cmath",
  "collections",
  "copy",
  "dataclasses",
  "decimal",
  "enum",
  "fractions",
  "functools",
  "heapq",
  "io",
  "itertools",
  "json",
  "math",
  "matplotlib",
  "mpmath",
  "networkx",
  "numbers",
  "numpy",
  "operator",
  "os",
  "pathlib",
  "random",
  "re",
  "scipy",
  "statistics",
  "string",
  "sympy",
  "sys",
  "time",
  "typing",
]);

const LEAN_NAME = /^[A-Za-z_][A-Za-z0-9_']*(\.[A-Za-z_][A-Za-z0-9_']*)*$/;
const PYTHON_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;

export class ModuleNameError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ModuleNameError";
  }
}

export const isModuleKind = (kind: string): kind is ModuleKind =>
  kind === "python" || kind === "lean";

/** Why a module name is not allowed, or null when it is. */
export function moduleNameProblem(kind: ModuleKind, name: string) {
  if (kind === "lean") {
    if (!LEAN_NAME.test(name)) {
      return `"${name}" is not a Lean module name: use identifiers joined by dots, such as Incidence or Grid.Bounds.`;
    }
    if (LEAN_RESERVED.has(name.split(".")[0]!)) {
      return `"${name}" would shadow the ${name.split(".")[0]} library; choose another name.`;
    }
    return null;
  }
  if (!PYTHON_NAME.test(name)) {
    return `"${name}" is not a Python module name: use letters, digits and underscores, such as grid_tools.`;
  }
  if (PYTHON_RESERVED.has(name)) {
    return `"${name}" would shadow the ${name} module; choose another name.`;
  }
  return null;
}

const projectOfCanvas = async (tx: Executor, canvasId: string) =>
  (
    await tx
      .select({ projectId: canvas.projectId })
      .from(canvas)
      .where(eq(canvas.id, canvasId))
  )[0]?.projectId;

/**
 * Throws unless `name` is a valid module name for a card of this kind and no
 * other card of the same language in the project already has it.
 */
export async function assertModuleName(
  tx: Executor,
  input: { canvasId: string; kind: string; name: unknown; nodeId?: string },
) {
  const { kind, name } = input;

  if (name === undefined || name === null || name === "") {
    return;
  }
  if (!isModuleKind(kind)) {
    throw new ModuleNameError(
      `Only python and lean cards can be modules, not a ${kind} card.`,
    );
  }
  if (typeof name !== "string") {
    throw new ModuleNameError("A module name must be a string.");
  }
  const problem = moduleNameProblem(kind, name);
  if (problem) {
    throw new ModuleNameError(problem);
  }

  const projectId = await projectOfCanvas(tx, input.canvasId);
  const canvases = tx
    .select({ id: canvas.id })
    .from(canvas)
    .where(eq(canvas.projectId, projectId ?? ""));
  const [taken] = await tx
    .select({ id: canvasNode.id })
    .from(canvasNode)
    .where(
      and(
        inArray(canvasNode.canvasId, canvases),
        eq(canvasNode.kind, kind),
        sql`json_extract(${canvasNode.payload}, '$.module') = ${name}`,
        input.nodeId ? ne(canvasNode.id, input.nodeId) : undefined,
      ),
    )
    .limit(1);

  if (taken) {
    throw new ModuleNameError(
      `The ${kind} module "${name}" already exists in this project (card ${taken.id}). Choose another name, or import that one.`,
    );
  }
}

export type ModuleCard = {
  id: string;
  canvasId: string;
  kind: ModuleKind;
  name: string;
  title: string;
  source: string;
};

/** Every python or lean card in the project that is a module, archived ones too (their importers still need them). */
export async function listModules(
  tx: Executor,
  projectId: string,
  kind?: ModuleKind,
): Promise<ModuleCard[]> {
  const canvases = tx
    .select({ id: canvas.id })
    .from(canvas)
    .where(eq(canvas.projectId, projectId));
  const module = sql<
    string | null
  >`json_extract(${canvasNode.payload}, '$.module')`;
  const rows = await tx
    .select({
      id: canvasNode.id,
      canvasId: canvasNode.canvasId,
      kind: canvasNode.kind,
      payload: canvasNode.payload,
      module,
    })
    .from(canvasNode)
    .where(
      and(
        inArray(canvasNode.canvasId, canvases),
        kind
          ? eq(canvasNode.kind, kind)
          : inArray(canvasNode.kind, ["python", "lean"]),
        isNotNull(module),
      ),
    );

  return rows.flatMap((row) => {
    const payload = JSON.parse(row.payload) as Record<string, unknown>;
    return row.module && isModuleKind(row.kind)
      ? [
          {
            id: row.id,
            canvasId: row.canvasId,
            kind: row.kind,
            name: row.module,
            title: String(payload.title ?? ""),
            source: String(payload.source ?? ""),
          },
        ]
      : [];
  });
}
