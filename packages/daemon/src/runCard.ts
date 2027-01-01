import { existsSync } from "node:fs";
import {
  cp,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rename,
  rm,
} from "node:fs/promises";
import { availableParallelism, tmpdir } from "node:os";
import { dirname, join } from "node:path";
import {
  isoNow,
  runDependencies,
  listModules,
  syncFolder,
  packagesOf,
  parsePayload,
  updateNode,
  type CanvasNode,
  type Db,
} from "core";
import {
  CODE_KINDS,
  formatDuration,
  type BatchRun,
  type CardFigure,
  type CardRun,
  type CodeKind,
  type RunArtifacts,
  type RunOutput,
  type RunStats,
  type Toolchain,
} from "shared";
import { applyRunReport, readRunReport } from "./artifacts.js";
import { buildCpp, runCppBinary } from "./cpp.js";
import {
  moduleClosure,
  runLean,
  runPython,
  type LeanReport,
  type RunOptions,
  type SourceModule,
} from "./exec.js";
import { trackJob } from "./jobs.js";

import {
  projectPaths,
  runLogPath,
  sourceHash,
  unsafeProjectDir,
  writeRunLog,
  type ProjectPaths,
} from "./projectFiles.js";
import { cppCompiler, leanCommand, pythonCommand } from "./toolchain.js";

export const RUNNABLE_KINDS = new Set<string>(CODE_KINDS);

export type RunnableKind = CodeKind;

export type RunCardOptions = {
  workspaceDir: string;
  toolchain: Promise<Toolchain>;
  isolated: boolean;
  signal?: AbortSignal;
  timeoutMs?: number;
  profile?: boolean;
};

export const DEFAULT_TIMEOUT_MS: Record<RunnableKind, number> = {
  python: 10 * 60_000,
  lean: 20 * 60_000,
  cpp: 10 * 60_000,
};

const projectRoot = (
  workspaceDir: string,
  project: { id: string; dir: string | null } | null | undefined,
  projectId: string | undefined,
) =>
  project?.dir && !unsafeProjectDir(project.dir)
    ? project.dir
    : join(workspaceDir, "projects", projectId ?? "unknown");

export async function projectDir(
  db: Db,
  canvasId: string,
  workspaceDir: string,
) {
  const canvas = await db.query.canvas.findFirst({
    where: { id: canvasId },
    with: { project: true },
  });
  const dir = projectRoot(workspaceDir, canvas?.project, canvas?.projectId);

  await mkdir(dir, { recursive: true });
  return dir;
}

export async function projectFolder(
  db: Db,
  projectId: string,
  workspaceDir: string,
) {
  const project = await db.query.project.findFirst({
    where: { id: projectId },
  });

  return projectRoot(workspaceDir, project, projectId);
}

export async function nodeProjectDir(
  db: Db,
  nodeId: string,
  workspaceDir: string,
): Promise<string | null> {
  const node = await db.query.canvasNode.findFirst({ where: { id: nodeId } });

  return node ? projectDir(db, node.canvasId, workspaceDir) : null;
}

export const figuresDir = (root: string, key: string) =>
  join(root, "figures", key);

export async function nodeFiguresDir(
  db: Db,
  workspaceDir: string,
  nodeId: string,
): Promise<string | null> {
  const root = await nodeProjectDir(db, nodeId, workspaceDir);

  return root ? figuresDir(root, nodeId) : null;
}

const legacyFiguresRoot = (workspaceDir: string) =>
  join(workspaceDir, ".lemmata", "figures");

const NODE_FOLDER = /^[0-9A-HJKMNP-TV-Z]{26}$/;
const SCRATCH_FOLDER = /^check-[0-9a-f-]{36}$/;

async function move(from: string, to: string) {
  await mkdir(dirname(to), { recursive: true });
  try {
    await rename(from, to);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EXDEV") {
      throw error;
    }
    await cp(from, to, { recursive: true });
    await rm(from, { recursive: true, force: true });
  }
}

export async function tidyFigures(db: Db, workspaceDir: string) {
  const legacy = legacyFiguresRoot(workspaceDir);

  for (const id of await readdir(legacy).catch(() => [] as string[])) {
    const from = join(legacy, id);
    const target = await nodeFiguresDir(db, workspaceDir, id);

    if (target) {
      if (!existsSync(target)) {
        await move(from, target);
      }
      continue;
    }
    await rm(from, { recursive: true, force: true });
  }
  if ((await readdir(legacy).catch(() => null))?.length === 0) {
    await rm(legacy, { recursive: true, force: true });
  }

  const projects = await db.query.project.findMany();

  for (const project of projects) {
    const root = projectRoot(workspaceDir, project, project.id);
    const figures = join(root, "figures");

    for (const name of await readdir(figures).catch(() => [] as string[])) {
      const stale = SCRATCH_FOLDER.test(name)
        ? true
        : NODE_FOLDER.test(name) &&
          !(await db.query.canvasNode.findFirst({ where: { id: name } }));

      if (stale) {
        await rm(join(figures, name), { recursive: true, force: true });
      }
    }
  }
}

export async function clearStaleRuns(db: Db) {
  const rows = await db.query.canvasNode.findMany({
    where: { payload: { like: '%"runningSince"%' } },
  });

  for (const row of rows) {
    await updateNode(db, row.id, { runningSince: undefined });
  }
}

const FIGURE_FILE = /^fig-\d+(-views)?\.png$/;

const isFigure = (f: Partial<CardFigure>): f is CardFigure =>
  typeof f?.name === "string" &&
  FIGURE_FILE.test(f.name) &&
  (f.views == null ||
    (typeof f.views === "string" && FIGURE_FILE.test(f.views)));

async function readJson(path: string): Promise<unknown> {
  try {
    return JSON.parse(await readFile(path, "utf8"));
  } catch {
    return undefined;
  }
}

async function readFigures(dir: string): Promise<CardFigure[]> {
  const figures = await readJson(join(dir, "figures.json"));

  return Array.isArray(figures) ? figures.filter(isFigure) : [];
}

async function readStats(dir: string): Promise<RunStats | undefined> {
  const stats = (await readJson(join(dir, "stats.json"))) as
    RunStats | undefined;

  return stats && typeof stats === "object"
    ? {
        ...(typeof stats.peakMemoryMb === "number"
          ? { peakMemoryMb: stats.peakMemoryMb }
          : {}),
        ...(typeof stats.cpuSeconds === "number"
          ? { cpuSeconds: stats.cpuSeconds }
          : {}),
      }
    : undefined;
}

const readProfile = (dir: string) =>
  readFile(join(dir, "profile.txt"), "utf8").catch(() => undefined);

const LIVE_CHARS = 4000;

export type LiveRun = {
  startedAt: number;
  tail: string;
  batch?: { done: number; total: number };
};

const live = new Map<string, LiveRun>();

export const liveRun = (key: string) => live.get(key);

const appendLive = (key: string) => (text: string) => {
  const run = live.get(key);

  if (run) {
    run.tail = (run.tail + text).slice(-LIVE_CHARS);
  }
};

const passed = (output: RunOutput) =>
  !output.timedOut && !output.stopped && output.exitCode === 0;

function processBadge(output: RunOutput, figures: number) {
  const suffix =
    figures > 0 ? ` · ${figures} figure${figures > 1 ? "s" : ""}` : "";

  if (output.stopped) {
    return `Stopped${suffix}`;
  }
  if (output.timedOut) {
    return `Timed out${suffix}`;
  }
  if (output.exitCode === 0) {
    return `Passed · ${formatDuration(output.durationMs)}${suffix}`;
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

  return `Checked · ${formatDuration(output.durationMs)}`;
}

type Params = Record<string, unknown>;

const TAIL_CHARS = 1500;

function paramsEnv(params: Params | undefined): Record<string, string> {
  if (!params) {
    return {};
  }
  const scalars = Object.entries(params).filter(([, value]) =>
    ["string", "number", "boolean"].includes(typeof value),
  );

  return {
    LEMMATA_PARAMS: JSON.stringify(params),
    ...Object.fromEntries(
      scalars.map(([key, value]) => [`LEMMATA_PARAM_${key}`, String(value)]),
    ),
  };
}

async function pool<T, R>(
  items: T[],
  limit: number,
  work: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let next = 0;

  const worker = async () => {
    while (next < items.length) {
      const index = next++;
      results[index] = await work(items[index]!, index);
    }
  };
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, worker),
  );
  return results;
}

export const batchParallelism = (count: number) =>
  Math.max(1, Math.min(count, availableParallelism() - 1));

const tailOf = (output: RunOutput) => {
  const parts = [output.stdout.trim().slice(-TAIL_CHARS)];

  if (!passed(output) && output.stderr.trim()) {
    parts.push(`stderr: ${output.stderr.trim().slice(-TAIL_CHARS)}`);
  }
  return parts.filter(Boolean).join("\n");
};

type OneRun = { output: RunOutput; stats?: RunStats };

function combineBatch(
  params: Params[],
  runs: OneRun[],
  durationMs: number,
): { output: RunOutput; batch: BatchRun[]; stats?: RunStats; badge: string } {
  const batch = runs.map(({ output, stats }, i): BatchRun => ({
    params: params[i]!,
    ok: passed(output),
    badge: processBadge(output, 0),
    exitCode: output.exitCode,
    timedOut: output.timedOut,
    durationMs: output.durationMs,
    tail: tailOf(output),
    ...(stats ? { stats } : {}),
  }));
  const failed = runs.find(({ output }) => !passed(output))?.output;
  const stopped = runs.some(({ output }) => output.stopped);
  const good = batch.filter((b) => b.ok).length;
  const peaks = runs.flatMap(({ stats }) => stats?.peakMemoryMb ?? []);
  const cpus = runs.flatMap(({ stats }) => stats?.cpuSeconds ?? []);

  return {
    batch,
    output: {
      stdout: batch
        .map(
          (b, i) =>
            `── run ${i + 1}/${batch.length} ${JSON.stringify(b.params)} · ${b.badge} ──\n${b.tail}`,
        )
        .join("\n\n"),
      stderr: "",
      exitCode: failed ? failed.exitCode : 0,
      timedOut: runs.some(({ output }) => output.timedOut),
      ...(stopped ? { stopped } : {}),
      durationMs,
    },
    stats:
      peaks.length || cpus.length
        ? {
            ...(peaks.length ? { peakMemoryMb: Math.max(...peaks) } : {}),
            ...(cpus.length
              ? {
                  cpuSeconds:
                    Math.round(cpus.reduce((a, b) => a + b) * 100) / 100,
                }
              : {}),
          }
        : undefined,
    badge: `${stopped ? "Stopped · " : ""}Batch ${good}/${batch.length} passed · ${formatDuration(durationMs)}`,
  };
}

const fullLog = (params: Params[], runs: OneRun[]) =>
  runs
    .map(
      ({ output }, i) =>
        `── run ${i + 1}/${runs.length} ${JSON.stringify(params[i])} · ${processBadge(output, 0)} ──\n${output.stdout}${output.stderr ? `\n[stderr]\n${output.stderr}` : ""}`,
    )
    .join("\n\n");

function mergeArtifacts(
  list: (RunArtifacts | undefined)[],
): RunArtifacts | undefined {
  const present = list.filter((a): a is RunArtifacts => Boolean(a));

  if (present.length === 0) {
    return undefined;
  }
  const notes = present.flatMap((a) => a.notes ?? []);

  return {
    saved: present.flatMap((a) => a.saved),
    loaded: present.flatMap((a) => a.loaded),
    verified: present.flatMap((a) => a.verified),
    ...(notes.length ? { notes: [...new Set(notes)] } : {}),
  };
}

type CardRef = { id: string; title: string };

type RunContext = {
  paths: ProjectPaths;
  outDir: string;
  liveKey: string;
  card?: CardRef;
  params?: Params[];
  timeoutMs: number;
  options: RunCardOptions;
};

const baseEnv = (paths: ProjectPaths, source: string, card?: CardRef) => ({
  LEMMATA_PROJECT_DIR: paths.root,
  LEMMATA_CARD_ID: card?.id ?? "",
  LEMMATA_SOURCE_HASH: sourceHash(source),
});

async function freshDir(dir: string) {
  await rm(dir, { recursive: true, force: true });
  await mkdir(dir, { recursive: true });
}

async function runPythonCard(
  source: string,
  ctx: RunContext,
  modules: SourceModule[],
  packages: string[],
  logRun: boolean,
): Promise<CardRun> {
  const { paths, outDir, card, options, timeoutMs } = ctx;
  const chain = await options.toolchain;
  const wanted = [
    ...new Set([
      ...packages,
      ...moduleClosure(source, "python", modules).flatMap(
        (m) => m.packages ?? [],
      ),
    ]),
  ];
  const env = baseEnv(paths, source, card);

  const once = async (
    dir: string,
    params: Params | undefined,
    extra: Partial<RunOptions> & { profile?: boolean },
  ) => {
    const output = await runPython(
      source,
      pythonCommand(chain, wanted),
      {
        cwd: paths.root,
        isolated: options.isolated,
        outDir: dir,
        signal: options.signal,
        timeoutMs,
        tee: extra.tee,
        onOutput: extra.onOutput,
        env: {
          ...env,
          ...paramsEnv(params),
          ...(extra.profile ? { LEMMATA_PROFILE: "1" } : {}),
        },
      },
      modules,
    );

    if (!chain.uv && wanted.length > 0 && output.exitCode !== 0) {
      output.stderr += `\nuv is not installed, so the card's packages were not installed: ${wanted.join(", ")}`;
    }
    return {
      output,
      stats: await readStats(dir),
      report: await readRunReport(dir),
    };
  };

  await freshDir(outDir);

  if (!ctx.params?.length) {
    const run = await once(outDir, undefined, {
      profile: options.profile,
      onOutput: appendLive(ctx.liveKey),
      tee: card && logRun ? await runLogPath(paths, card) : undefined,
    });
    const figures = await readFigures(outDir);
    const ok = passed(run.output);
    const artifacts = await applyRunReport(
      paths,
      card?.id ?? null,
      ok,
      run.report,
    );
    const profile = options.profile ? await readProfile(outDir) : undefined;
    const checkpoint = run.report.checkpoint;

    return {
      ok,
      output: run.output,
      badge: processBadge(run.output, figures.length),
      runAt: isoNow(),
      figures,
      ...(run.stats ? { stats: run.stats } : {}),
      ...(profile ? { profile } : {}),
      ...(artifacts ? { artifacts } : {}),
      ...(checkpoint && (checkpoint.resumed || checkpoint.saved > 0)
        ? { checkpoint }
        : {}),
    };
  }

  const params = ctx.params;
  const started = Date.now();
  const scratch = await mkdtemp(join(tmpdir(), "lemmata-batch-"));
  const state = live.get(ctx.liveKey);

  if (state) {
    state.batch = { done: 0, total: params.length };
  }

  try {
    const runs = await pool(
      params,
      batchParallelism(params.length),
      async (set, i) => {
        const dir = i === 0 ? outDir : join(scratch, String(i));

        await mkdir(dir, { recursive: true });
        const run = await once(dir, set, {
          profile: options.profile && i === 0,
          onOutput: i === 0 ? appendLive(ctx.liveKey) : undefined,
        });
        if (state?.batch) {
          state.batch.done++;
        }
        return run;
      },
    );
    const combined = combineBatch(params, runs, Date.now() - started);
    const ok = runs.every(({ output }) => passed(output));
    const artifacts = mergeArtifacts(
      await Promise.all(
        runs.map((run) =>
          applyRunReport(
            paths,
            card?.id ?? null,
            passed(run.output),
            run.report,
          ),
        ),
      ),
    );
    const figures = await readFigures(outDir);
    const profile = options.profile ? await readProfile(outDir) : undefined;

    if (card && logRun) {
      await writeRunLog(paths, card, fullLog(params, runs));
    }
    return {
      ok,
      output: combined.output,
      badge: `${combined.badge}${figures.length ? ` · ${figures.length} figure${figures.length > 1 ? "s" : ""} from run 1` : ""}`,
      runAt: isoNow(),
      figures,
      batch: combined.batch,
      ...(combined.stats ? { stats: combined.stats } : {}),
      ...(profile ? { profile } : {}),
      ...(artifacts ? { artifacts } : {}),
    };
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
}

async function runLeanCard(
  source: string,
  ctx: RunContext,
  modules: SourceModule[],
  logRun: boolean,
): Promise<CardRun> {
  const { paths, card, options, timeoutMs } = ctx;

  const { output, report, found } = await runLean(
    source,
    join(paths.build, "lean"),
    {
      cwd: paths.root,
      isolated: options.isolated,
      signal: options.signal,
      timeoutMs,
      onOutput: appendLive(ctx.liveKey),
      tee: card && logRun ? await runLogPath(paths, card) : undefined,
    },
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

function cppBuildBadge(output: RunOutput, found: boolean, errors: number) {
  if (!found) {
    return "C++ compiler not found";
  }
  if (output.stopped) {
    return "Stopped";
  }
  if (output.timedOut) {
    return "Compile timed out";
  }
  if (errors > 0) {
    return `${errors} compile error${errors > 1 ? "s" : ""}`;
  }
  return `Compile exit ${output.exitCode}`;
}

const CPP_PROFILE_NOTE =
  "C++ cards report peak memory and CPU time; for a per-function profile, build with -pg or run perf on the binary in .lemmata/build/.";

async function runCppCard(
  source: string,
  ctx: RunContext,
  modules: SourceModule[],
  libraries: string[],
  logRun: boolean,
): Promise<CardRun> {
  const { paths, outDir, card, options, timeoutMs } = ctx;
  const chain = await options.toolchain;
  const needed = moduleClosure(source, "cpp", modules);
  await freshDir(outDir);

  const build = await buildCpp(source, {
    compiler: cppCompiler(),
    libraries: [
      ...new Set([...libraries, ...needed.flatMap((m) => m.packages ?? [])]),
    ],
    modules: needed,
    buildDir: paths.build,

    cwd: paths.root,
    signal: options.signal,
  });

  if (!build.ok) {
    const errors = build.diagnostics.filter((d) => d.severity === "error");

    return {
      ok: false,
      output: build.output,
      badge: cppBuildBadge(build.output, build.found, errors.length),
      runAt: isoNow(),
      diagnostics: build.diagnostics.length
        ? build.diagnostics
        : [
            {
              line: 1,
              column: 0,
              severity: "error",
              message: build.output.stderr.trim() || "compile failed",
            },
          ],
    };
  }

  const env = baseEnv(paths, source, card);
  const once = async (
    dir: string,
    params: Params | undefined,
    extra: Partial<RunOptions>,
  ) => {
    const output = await runCppBinary(build.binary, join(dir, "stats.json"), {
      python: chain.python ? "python3" : null,
      cwd: paths.root,
      isolated: options.isolated,
      signal: options.signal,
      timeoutMs,
      ...extra,
      env: { ...env, ...paramsEnv(params), LEMMATA_OUT: dir },
    });
    return {
      output,
      stats: await readStats(dir),
      report: await readRunReport(dir),
    };
  };
  const warnings = build.output.stderr.trim();
  const withWarnings = (output: RunOutput): RunOutput =>
    warnings
      ? { ...output, stderr: `[compiler]\n${warnings}\n${output.stderr}` }
      : output;
  const profile = options.profile ? { profile: CPP_PROFILE_NOTE } : {};

  if (!ctx.params?.length) {
    const run = await once(outDir, undefined, {
      onOutput: appendLive(ctx.liveKey),
      tee: card && logRun ? await runLogPath(paths, card) : undefined,
    });
    const ok = passed(run.output);
    const artifacts = await applyRunReport(
      paths,
      card?.id ?? null,
      ok,
      run.report,
    );
    const checkpoint = run.report.checkpoint;

    return {
      ok,
      output: withWarnings(run.output),
      badge: processBadge(run.output, 0),
      runAt: isoNow(),
      ...(run.stats ? { stats: run.stats } : {}),
      ...profile,
      ...(artifacts ? { artifacts } : {}),
      ...(checkpoint && (checkpoint.resumed || checkpoint.saved > 0)
        ? { checkpoint }
        : {}),
    };
  }

  const params = ctx.params;
  const started = Date.now();
  const scratch = await mkdtemp(join(tmpdir(), "lemmata-batch-"));
  const state = live.get(ctx.liveKey);

  if (state) {
    state.batch = { done: 0, total: params.length };
  }
  try {
    const runs = await pool(
      params,
      batchParallelism(params.length),
      async (set, i) => {
        const dir = join(scratch, String(i));

        await mkdir(dir, { recursive: true });
        const run = await once(dir, set, {
          onOutput: i === 0 ? appendLive(ctx.liveKey) : undefined,
        });
        if (state?.batch) {
          state.batch.done++;
        }
        return run;
      },
    );
    const combined = combineBatch(params, runs, Date.now() - started);
    const artifacts = mergeArtifacts(
      await Promise.all(
        runs.map((run) =>
          applyRunReport(
            paths,
            card?.id ?? null,
            passed(run.output),
            run.report,
          ),
        ),
      ),
    );

    if (card && logRun) {
      await writeRunLog(paths, card, fullLog(params, runs));
    }
    return {
      ok: runs.every(({ output }) => passed(output)),
      output: withWarnings(combined.output),
      badge: combined.badge,
      runAt: isoNow(),
      batch: combined.batch,
      ...(combined.stats ? { stats: combined.stats } : {}),
      ...profile,
      ...(artifacts ? { artifacts } : {}),
    };
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
}

export async function projectModules(
  db: Db,
  canvasId: string,
  kind: RunnableKind,
  drafts: SourceModule[] = [],
): Promise<SourceModule[]> {
  const canvas = await db.query.canvas.findFirst({ where: { id: canvasId } });
  const saved = canvas ? await listModules(db, canvas.projectId, kind) : [];
  const drafted = new Set(drafts.map((d) => d.name));
  const savedPackages = new Map(saved.map((m) => [m.name, m.packages]));

  return [
    ...saved
      .filter((m) => !drafted.has(m.name))
      .map(({ name, source, packages }) => ({ name, source, packages })),
    ...drafts.map((d) => ({
      ...d,
      packages: d.packages ?? savedPackages.get(d.name),
    })),
  ];
}

type RunSourceInput = {
  canvasId: string;
  kind: RunnableKind;
  source: string;
  figuresKey: string;
  packages?: string[];
  drafts?: SourceModule[];
  card?: CardRef;
  params?: Params[];
  timeoutMinutes?: number;
};

const firstLine = (source: string) =>
  source.trim().split("\n", 1)[0]!.slice(0, 200);

export function runSource(
  db: Db,
  input: RunSourceInput,
  options: RunCardOptions,
): Promise<CardRun> {
  return trackJob(
    {
      canvasId: input.canvasId,
      kind: input.kind,
      cardId: input.card?.id ?? null,
      title: input.card?.title || firstLine(input.source),
    },
    () => runSourceNow(db, input, options),
  );
}

export const timeoutFor = (
  kind: RunnableKind,
  timeoutMinutes: number | undefined,
  options: Pick<RunCardOptions, "timeoutMs">,
) =>
  options.timeoutMs ??
  (timeoutMinutes ? timeoutMinutes * 60_000 : DEFAULT_TIMEOUT_MS[kind]);

async function runSourceNow(
  db: Db,
  input: RunSourceInput,
  options: RunCardOptions,
): Promise<CardRun> {
  const root = await projectDir(db, input.canvasId, options.workspaceDir);
  const paths = projectPaths(root);
  const modules = await projectModules(
    db,
    input.canvasId,
    input.kind,
    input.drafts,
  );
  const logRun = Boolean(input.card) && !input.drafts?.length;
  const ctx: RunContext = {
    paths,
    outDir: figuresDir(root, input.figuresKey),
    liveKey: input.figuresKey,
    card: input.card,
    params: input.kind === "lean" ? undefined : input.params,
    timeoutMs: timeoutFor(input.kind, input.timeoutMinutes, options),
    options,
  };

  live.set(input.figuresKey, { startedAt: Date.now(), tail: "" });
  try {
    switch (input.kind) {
      case "python":
        return await runPythonCard(
          input.source,
          ctx,
          modules,
          input.packages ?? [],
          logRun,
        );
      case "lean":
        return await runLeanCard(input.source, ctx, modules, logRun);
      case "cpp":
        return await runCppCard(
          input.source,
          ctx,
          modules,
          input.packages ?? [],
          logRun,
        );
    }
  } finally {
    live.delete(input.figuresKey);
  }
}

const paramsOf = (payload: Record<string, unknown>): Params[] | undefined =>
  Array.isArray(payload.params) && payload.params.length > 0
    ? (payload.params as Params[])
    : undefined;

async function runCardNodeNow(
  db: Db,
  node: CanvasNode,
  options: RunCardOptions,
): Promise<CanvasNode | undefined> {
  if (options.signal?.aborted) {
    return db.query.canvasNode.findFirst({ where: { id: node.id } });
  }

  const owner = await db.query.canvas.findFirst({
    where: { id: node.canvasId },
  });
  if (!owner) {
    return;
  }
  const root = await projectDir(db, node.canvasId, options.workspaceDir);
  const refresh = () =>
    syncFolder(db, options.workspaceDir, owner.projectId, root);
  await refresh();
  const current = await db.query.canvasNode.findFirst({
    where: { id: node.id },
  });
  if (!current) {
    return;
  }
  const fingerprint = async (row: CanvasNode) => {
    const { source, params, packages } = parsePayload(row.payload);
    const kind = row.kind as RunnableKind;
    const available = await projectModules(db, row.canvasId, kind);
    return sourceHash(
      JSON.stringify([
        source,
        params,
        packages,
        runDependencies(String(source ?? ""), kind, available),
      ]),
    );
  };
  const before = await fingerprint(current);
  const payload = parsePayload(current.payload);
  const source = String(payload.source ?? "");

  await updateNode(db, node.id, { runningSince: Date.now() });

  try {
    const run = await runSource(
      db,
      {
        canvasId: node.canvasId,
        kind: node.kind as RunnableKind,
        source,
        figuresKey: node.id,
        packages: packagesOf(payload),
        params: paramsOf(payload),
        timeoutMinutes:
          typeof payload.timeoutMinutes === "number"
            ? payload.timeoutMinutes
            : undefined,
        card: {
          id: node.id,
          title: String(payload.title || payload.module || ""),
        },
      },
      options,
    );

    await refresh();
    const latest = await db.query.canvasNode.findFirst({
      where: { id: node.id },
    });
    if (!latest) {
      return;
    }
    const valid = before === (await fingerprint(latest));
    const updated = await updateNode(db, node.id, {
      ...(valid ? { run } : {}),
      runningSince: undefined,
    });
    await refresh();
    return updated;
  } catch (error) {
    await updateNode(db, node.id, { runningSince: undefined });
    throw error;
  }
}

const queues = new Map<string, Promise<unknown>>();
const stoppers = new Map<string, Set<AbortController>>();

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

export function stopAllCardRuns() {
  for (const id of [...stoppers.keys()]) {
    stopCardRun(id);
  }
}

export const isCardRunning = (nodeId: string) => stoppers.has(nodeId);

export const cardRunsSettled = (nodeId: string): Promise<unknown> =>
  queues.get(nodeId) ?? Promise.resolve();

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
