import { mkdir, readdir, readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import {
  isoNow,
  listModules,
  parsePayload,
  updateNode,
  type CanvasNode,
  type Db,
} from "core";
import type { CardFigure, CardRun, RunOutput, Toolchain } from "shared";
import {
  runLean,
  runPython,
  type LeanReport,
  type SourceModule,
} from "./exec.js";
import { leanCommand, pythonCommand } from "./toolchain.js";

export const RUNNABLE_KINDS = new Set(["python", "lean"]);

export type RunCardOptions = {
  workspaceDir: string;
  toolchain: Promise<Toolchain>;
  isolated: boolean;
  signal?: AbortSignal;
};

export async function projectDir(
  db: Db,
  canvasId: string,
  workspaceDir: string,
) {
  const canvas = await db.query.canvas.findFirst({
    where: { id: canvasId },
    with: { project: true },
  });
  const dir =
    canvas?.project?.dir ??
    join(workspaceDir, "projects", canvas?.projectId ?? "unknown");

  await mkdir(dir, { recursive: true });
  return dir;
}

const figuresRoot = (workspaceDir: string) =>
  join(workspaceDir, ".lemmata", "figures");

export const figuresDir = (workspaceDir: string, nodeId: string) =>
  join(figuresRoot(workspaceDir), nodeId);

const FIGURE_FILE = /^fig-\d+(-views)?\.png$/;

const isFigure = (f: Partial<CardFigure>): f is CardFigure =>
  typeof f?.name === "string" &&
  FIGURE_FILE.test(f.name) &&
  (f.views == null ||
    (typeof f.views === "string" && FIGURE_FILE.test(f.views)));

/** figures.json is written by the card's process, so only plain figure file names are trusted. */
async function readFigures(dir: string): Promise<CardFigure[]> {
  try {
    const figures = JSON.parse(
      await readFile(join(dir, "figures.json"), "utf8"),
    );
    return Array.isArray(figures) ? figures.filter(isFigure) : [];
  } catch {
    return [];
  }
}

/** Deletes figure folders whose node no longer exists. */
export async function pruneFigures(db: Db, workspaceDir: string) {
  const root = figuresRoot(workspaceDir);
  const folders = await readdir(root).catch(() => [] as string[]);

  for (const id of folders) {
    const node = await db.query.canvasNode.findFirst({ where: { id } });

    if (!node) {
      await rm(join(root, id), { recursive: true, force: true });
    }
  }
}

const seconds = (ms: number) => `${(ms / 1000).toFixed(1)} s`;

function pythonBadge(output: RunOutput, figures: number) {
  const suffix =
    figures > 0 ? ` · ${figures} figure${figures > 1 ? "s" : ""}` : "";

  if (output.stopped) {
    return `Stopped${suffix}`;
  }
  if (output.timedOut) {
    return `Timed out${suffix}`;
  }
  if (output.exitCode === 0) {
    return `Passed · ${seconds(output.durationMs)}${suffix}`;
  }

  return `Exit ${output.exitCode}${suffix}`;
}

function leanBadge(output: RunOutput, report: LeanReport, found: boolean) {
  const errors = report.diagnostics.filter((d) => d.severity === "error");

  if (!found) {
    return "Lean not found";
  }
  if (output.stopped) {
    return "Stopped";
  }
  if (output.timedOut) {
    return "Timed out";
  }
  if (errors.length > 0) {
    return `${errors.length} error${errors.length > 1 ? "s" : ""}`;
  }
  if (report.hasSorry) {
    return "Has sorry";
  }
  if (report.extraAxioms.length > 0) {
    return "Extra axioms";
  }
  if (output.exitCode !== 0) {
    return `Exit ${output.exitCode}`;
  }

  return `Checked · ${seconds(output.durationMs)}`;
}

async function runPythonCard(
  source: string,
  cwd: string,
  nodeId: string,
  { toolchain, isolated, workspaceDir, signal }: RunCardOptions,
  modules: SourceModule[],
): Promise<CardRun> {
  const outDir = figuresDir(workspaceDir, nodeId);

  await rm(outDir, { recursive: true, force: true });
  await mkdir(outDir, { recursive: true });

  const output = await runPython(
    source,
    pythonCommand(await toolchain),
    { cwd, isolated, outDir, signal },
    modules,
  );
  const figures = await readFigures(outDir);

  return {
    ok: !output.timedOut && !output.stopped && output.exitCode === 0,
    output,
    badge: pythonBadge(output, figures.length),
    runAt: isoNow(),
    figures,
  };
}

async function runLeanCard(
  source: string,
  cwd: string,
  { workspaceDir, isolated, signal }: RunCardOptions,
  modules: SourceModule[],
): Promise<CardRun> {
  const { output, report, found } = await runLean(
    source,
    join(workspaceDir, ".lemmata", "lean"),
    { cwd, isolated, signal },
    leanCommand(),
    modules,
  );
  const ok =
    found &&
    !output.timedOut &&
    !output.stopped &&
    output.exitCode === 0 &&
    !report.diagnostics.some((d) => d.severity === "error") &&
    !report.hasSorry &&
    report.extraAxioms.length === 0;

  return {
    ok,
    output,
    badge: leanBadge(output, report, found),
    runAt: isoNow(),
    ...report,
  };
}

export type RunnableKind = "python" | "lean";

/** The project's module cards of this language, with `drafts` in place of (or added to) the saved ones. */
export async function projectModules(
  db: Db,
  canvasId: string,
  kind: RunnableKind,
  drafts: SourceModule[] = [],
): Promise<SourceModule[]> {
  const canvas = await db.query.canvas.findFirst({ where: { id: canvasId } });
  const saved = canvas ? await listModules(db, canvas.projectId, kind) : [];
  const drafted = new Set(drafts.map((d) => d.name));

  return [
    ...saved
      .filter((m) => !drafted.has(m.name))
      .map(({ name, source }) => ({ name, source })),
    ...drafts,
  ];
}

/**
 * Runs source the way a card on the canvas runs: project dir as cwd, and every
 * module card of the project importable by its module name (`drafts` replace
 * saved modules of the same name). Nothing is saved; python figures land in
 * `figuresDir(workspaceDir, figuresKey)`.
 */
export async function runSource(
  db: Db,
  input: {
    canvasId: string;
    kind: RunnableKind;
    source: string;
    figuresKey: string;
    drafts?: SourceModule[];
  },
  options: RunCardOptions,
): Promise<CardRun> {
  const cwd = await projectDir(db, input.canvasId, options.workspaceDir);
  const modules = await projectModules(
    db,
    input.canvasId,
    input.kind,
    input.drafts,
  );

  return input.kind === "python"
    ? runPythonCard(input.source, cwd, input.figuresKey, options, modules)
    : runLeanCard(input.source, cwd, options, modules);
}

async function runCardNodeNow(
  db: Db,
  node: CanvasNode,
  options: RunCardOptions,
): Promise<CanvasNode | undefined> {
  if (options.signal?.aborted) {
    // Stopped while it waited behind an earlier run of the same card.
    return db.query.canvasNode.findFirst({ where: { id: node.id } });
  }

  const source = String(parsePayload(node.payload).source ?? "");

  await updateNode(db, node.id, { runningSince: Date.now() });

  try {
    const run = await runSource(
      db,
      {
        canvasId: node.canvasId,
        kind: node.kind as RunnableKind,
        source,
        figuresKey: node.id,
      },
      options,
    );

    return await updateNode(db, node.id, { run, runningSince: undefined });
  } catch (error) {
    await updateNode(db, node.id, { runningSince: undefined });
    throw error;
  }
}

const queues = new Map<string, Promise<unknown>>();
const stoppers = new Map<string, Set<AbortController>>();

/** Stops the card's running run and drops its queued ones. Returns how many it stopped. */
export function stopCardRun(nodeId: string): number {
  const controllers = stoppers.get(nodeId);

  if (!controllers) {
    return 0;
  }
  for (const controller of controllers) {
    controller.abort();
  }
  stoppers.delete(nodeId);
  return controllers.size;
}

export const isCardRunning = (nodeId: string) => stoppers.has(nodeId);

/** Runs of one card go one after another: they share a figures folder that each run empties first. */
export function runCardNode(
  db: Db,
  node: CanvasNode,
  options: RunCardOptions,
): Promise<CanvasNode | undefined> {
  const controller = new AbortController();
  const controllers = stoppers.get(node.id) ?? new Set<AbortController>();
  const forward = () => controller.abort();

  controllers.add(controller);
  stoppers.set(node.id, controllers);
  options.signal?.addEventListener("abort", forward, { once: true });

  const previous = queues.get(node.id) ?? Promise.resolve();
  const next = previous
    .catch(() => {})
    .then(() =>
      runCardNodeNow(db, node, { ...options, signal: controller.signal }),
    )
    .finally(() => {
      options.signal?.removeEventListener("abort", forward);
      controllers.delete(controller);
      if (controllers.size === 0 && stoppers.get(node.id) === controllers) {
        stoppers.delete(node.id);
      }
    });
  const tail = next.catch(() => {});

  queues.set(node.id, tail);
  tail.then(() => {
    if (queues.get(node.id) === tail) {
      queues.delete(node.id);
    }
  });

  return next;
}
