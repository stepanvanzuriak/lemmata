import { and, eq, inArray, isNotNull, ne, sql } from "drizzle-orm";
import type { Executor } from "./canvases.js";
import { canvas, canvasNode } from "./db/schema.js";
import { packagesOf } from "./packages.js";

export type ModuleKind = "python" | "lean" | "cpp";

export const MODULE_KINDS: readonly ModuleKind[] = ["python", "lean", "cpp"];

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
  "lemmata",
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

const CPP_RESERVED = new Set(["lemmata"]);

const LEAN_NAME = /^[A-Za-z_][A-Za-z0-9_']*(\.[A-Za-z_][A-Za-z0-9_']*)*$/;
const PYTHON_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;
const CPP_NAME = /^[A-Za-z_][A-Za-z0-9_]{0,79}$/;

export class ModuleNameError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ModuleNameError";
  }
}

export const isModuleKind = (kind: string): kind is ModuleKind =>
  (MODULE_KINDS as readonly string[]).includes(kind);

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
  if (kind === "cpp") {
    if (!CPP_NAME.test(name)) {
      return `"${name}" is not a C++ module name: use letters, digits and underscores, such as grid_tools; cards include it with #include "grid_tools.hpp".`;
    }
    if (CPP_RESERVED.has(name)) {
      return `"${name}" would shadow the ${name}.hpp helper; choose another name.`;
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
      `Only python, lean and cpp cards can be modules, not a ${kind} card.`,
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
  packages: string[];
};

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
          : inArray(canvasNode.kind, [...MODULE_KINDS]),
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
            packages: packagesOf(payload),
          },
        ]
      : [];
  });
}
