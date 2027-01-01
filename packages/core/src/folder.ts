import { createHash, randomUUID } from "node:crypto";
import {
  mkdir,
  readFile,
  writeFile,
  rename,
  lstat,
  unlink,
} from "node:fs/promises";
import { join, dirname, resolve } from "node:path";
import { eq, sql } from "drizzle-orm";
import { z } from "zod";
import type { Db } from "./db/index.js";
import * as s from "./db/schema.js";
import { parsePayload, type Tx } from "./canvases.js";
import { isModuleKind, moduleNameProblem } from "./modules.js";
import { runDependencies } from "./moduleClosure.js";
import { assertPackages, assertRunSettings, packagesOf } from "./packages.js";
import { migrateGeneratedFiles } from "./legacyFiles.js";
import { isoNow } from "./ids.js";
import { upgradeCanvas, upgradeProject } from "./upgrade.js";

const id = z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9_-]*$/);
const header = s.projectSchema
  .omit({ dir: true })
  .extend({ version: z.literal(1), id, canvases: z.array(id) });
const graph = s.canvasSchema.extend({
  id,
  nodes: z.array(
    s.nodeSchema.extend({
      id,
      payload: z.record(z.string(), z.unknown()),
      sourceFile: z.string().optional(),
    }),
  ),
  edges: z.array(s.edgeSchema),
  agents: z.array(s.canvasAgentSchema),
});
const historySchema = z.object({
  attempts: z.array(s.attemptSchema.extend({ id })),
  messages: z.array(
    s.chatMessageSchema.extend({ cards: z.array(z.string()).nullable() }),
  ),
  memory: z.array(s.memoryEntrySchema),
  runs: z.record(z.string(), z.object({ hash: z.string(), run: z.unknown() })),
});
const eventsSchema = z.array(
  z.object({ kind: z.string(), data: z.string(), createdAt: z.string() }),
);
type Graph = z.infer<typeof graph>;
type Header = z.infer<typeof header>;
type History = z.infer<typeof historySchema>;
const json = (v: unknown) => JSON.stringify(v, null, 2) + "\n";
const hash = (v: string) => createHash("sha256").update(v).digest("hex");
const sort = <T extends { id: string }>(a: T[]) =>
  a.sort((a, b) => {
    if (a.id === b.id) {
      return 0;
    }
    return a.id < b.id ? -1 : 1;
  });
const manifest = "lemmata.json";
const historyPath = ".lemmata/history.json";
const canvasPath = (key: string) => "canvases/" + id.parse(key) + ".json";
const eventPath = (key: string) =>
  ".lemmata/transcripts/" + id.parse(key) + ".json";
const baselineSchema = z.object({
  root: z.string(),
  files: z.record(z.string(), z.string()),
  sources: z.record(z.string(), z.string()),
  inputs: z.record(z.string(), z.string()),
  events: z.record(z.string(), z.number()).default({}),
});
type Baseline = z.infer<typeof baselineSchema>;
const baselinePath = (workspace: string, key: string) =>
  join(workspace, ".lemmata", "indexes", id.parse(key) + ".json");
export class FolderError extends Error {}
async function read(path: string) {
  try {
    const info = await lstat(path);
    if (!info.isFile()) {
      throw new FolderError("Expected a regular file at " + path);
    }
    return await readFile(path, "utf8");
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") {
      return undefined;
    }
    throw e;
  }
}
async function required(path: string) {
  const text = await read(path);
  if (text === undefined) {
    throw new FolderError(
      "Missing project file " + path + ". Restore it before continuing.",
    );
  }
  return text;
}
async function write(
  path: string,
  value: string,
  expected: string | undefined,
) {
  if (value === expected) {
    return;
  }
  await mkdir(dirname(path), { recursive: true });
  const tmp = path + "." + randomUUID() + ".tmp";
  await writeFile(tmp, value, { flag: "wx" });
  try {
    if ((await read(path)) !== expected) {
      throw new FolderError(
        "Concurrent edit to " + path + ". Retry after saving.",
      );
    }
    await rename(tmp, path);
  } finally {
    await unlink(tmp).catch(() => {});
  }
}
async function checkFolders(root: string) {
  for (const name of [
    "figures",
    "artifacts",
    "cards",
    "modules",
    "canvases",
    ".lemmata",
    ".lemmata/transcripts",
    ".lemmata/removed",
    ".lemmata/recovery",
    ".lemmata/conflicts",
    ".lemmata/build",
    ".lemmata/checkpoints",
    ".lemmata/runs",
  ]) {
    const path = join(root, name);
    const info = await lstat(path).catch((e) => {
      if (e.code !== "ENOENT") {
        throw e;
      }
    });
    if (info && !info.isDirectory()) {
      throw new FolderError("Expected a directory at " + path);
    }
  }
}
function sourcePath(node: Graph["nodes"][number], previous?: string) {
  if (!isModuleKind(node.kind)) {
    return;
  }
  const ext = { python: "py", cpp: "cpp", lean: "lean" }[node.kind];
  if (node.payload.module) {
    const name = String(node.payload.module);
    const problem = moduleNameProblem(node.kind, name);
    if (problem) {
      throw new FolderError(problem);
    }
    return "modules/" + name + "." + (node.kind === "cpp" ? "hpp" : ext);
  }
  if (
    previous?.startsWith("cards/") &&
    previous.endsWith("." + ext) &&
    /^cards\/[\w-]+\.\w+$/.test(previous)
  ) {
    return previous;
  }
  const slug = String(node.payload.title ?? "")
    .normalize("NFKD")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 48);
  return (
    "cards/" +
    (slug || "card") +
    "-" +
    id.parse(node.id).toLowerCase() +
    "." +
    ext
  );
}
function inputs(graphs: Graph[], legacy = false) {
  const nodes = graphs.flatMap((g) => g.nodes);
  const modules = nodes.filter((n) => n.payload.module);
  const result: Record<string, string> = {};
  for (const n of nodes) {
    if (!isModuleKind(n.kind)) {
      continue;
    }
    const { source, packages, params } = n.payload;
    const available = modules.filter((m) => m.kind === n.kind);
    const all = () =>
      available.map((m) => [
        m.payload.module,
        m.payload.source ?? "",
        m.payload.packages,
      ]);
    const dependencies = legacy
      ? all()
      : runDependencies(
          String(source ?? ""),
          n.kind,
          available.map((m) => ({
            name: String(m.payload.module),
            source: String(m.payload.source ?? ""),
            packages: packagesOf(m.payload),
          })),
        );
    result[n.id] = hash(
      JSON.stringify([
        n.kind,
        source ?? "",
        packages,
        params,
        hash(JSON.stringify(dependencies)),
      ]),
    );
  }
  return result;
}
async function snapshot(tx: Tx, project: s.Project) {
  const { dir: _dir, ...fields } = project;
  const rows = sort(
    await tx.select().from(s.canvas).where(eq(s.canvas.projectId, project.id)),
  );
  const head: Header = {
    ...fields,
    version: 1,
    canvases: rows.map((r) => r.id),
  };
  const graphs: Graph[] = [];
  const runs: History["runs"] = {};
  const messages: History["messages"] = [];
  for (const c of rows) {
    const nodes = sort(
      await tx
        .select()
        .from(s.canvasNode)
        .where(eq(s.canvasNode.canvasId, c.id)),
    );
    const edges = sort(
      await tx
        .select()
        .from(s.canvasEdge)
        .where(eq(s.canvasEdge.canvasId, c.id)),
    );
    const agents = sort(
      await tx
        .select()
        .from(s.canvasAgent)
        .where(eq(s.canvasAgent.canvasId, c.id)),
    );
    messages.push(
      ...sort(
        await tx
          .select()
          .from(s.chatMessage)
          .where(eq(s.chatMessage.canvasId, c.id)),
      ),
    );
    graphs.push({
      ...c,
      nodes: nodes.map((n) => ({ ...n, payload: parsePayload(n.payload) })),
      edges,
      agents,
    });
  }
  const attempts = sort(
    await tx
      .select()
      .from(s.attempt)
      .where(eq(s.attempt.projectId, project.id)),
  );
  const memory = sort(
    await tx
      .select()
      .from(s.memoryEntry)
      .where(eq(s.memoryEntry.projectId, project.id)),
  );
  return { head, graphs, history: { attempts, messages, memory, runs } };
}
function render(g: Graph) {
  return json({
    ...g,
    nodes: g.nodes.map((n) => {
      const { run: _run, runningSince: _running, ...payload } = n.payload;
      if (n.sourceFile) {
        delete payload.source;
      }
      return { ...n, payload };
    }),
  });
}
function validate(head: Header, graphs: Graph[]) {
  const names = new Set<string>();
  const ids = new Set(head.canvases);
  const nodeIds = new Set<string>();
  if (ids.size !== graphs.length) {
    throw new FolderError("Duplicate canvas");
  }
  for (const g of graphs) {
    if (
      g.projectId !== head.id ||
      !ids.has(g.id) ||
      (g.parentCanvasId && !ids.has(g.parentCanvasId))
    ) {
      throw new FolderError("Invalid canvas owner");
    }
    const nodes = new Set(g.nodes.map((n) => n.id));
    if (g.nodes.filter((n) => n.kind === "goal").length !== 1) {
      throw new FolderError("Expected one goal per canvas");
    }
    for (const row of [...g.nodes, ...g.edges, ...g.agents]) {
      if (row.canvasId !== g.id) {
        throw new FolderError("Invalid canvas reference");
      }
    }
    for (const e of g.edges) {
      if (!nodes.has(e.fromNode) || !nodes.has(e.toNode)) {
        throw new FolderError("Invalid edge");
      }
    }
    for (const n of g.nodes) {
      if (nodeIds.has(n.id)) {
        throw new FolderError("Duplicate node id");
      }
      nodeIds.add(n.id);
      assertPackages(n.kind, n.payload.packages);
      assertRunSettings(n.kind, n.payload);
      if (n.sourceFile !== sourcePath(n, n.sourceFile)) {
        throw new FolderError("Invalid source path for " + n.id);
      }
      if (n.sourceFile) {
        const name = n.sourceFile.toLowerCase();
        if (names.has(name)) {
          throw new FolderError("Duplicate source path " + name);
        }
        names.add(name);
      }
    }
  }
}
async function indexGraph(tx: Tx, g: Graph, old?: Graph) {
  const { nodes, edges, agents, ...row } = g;
  const previousNodes = new Map(old?.nodes.map((n) => [n.id, n]));
  const nodeIds = new Set(nodes.map((n) => n.id));
  if (old) {
    await tx.update(s.canvas).set(row).where(eq(s.canvas.id, g.id));
    if (json(old.edges) !== json(g.edges)) {
      await tx.delete(s.canvasEdge).where(eq(s.canvasEdge.canvasId, g.id));
    }
    for (const n of old.nodes) {
      if (!nodeIds.has(n.id)) {
        await tx.delete(s.canvasNode).where(eq(s.canvasNode.id, n.id));
      }
    }
    for (const a of old.agents) {
      if (!agents.some((v) => v.id === a.id)) {
        await tx.delete(s.canvasAgent).where(eq(s.canvasAgent.id, a.id));
      }
    }
  } else {
    await tx.insert(s.canvas).values({ ...row, parentCanvasId: null });
  }
  for (const { sourceFile: _file, payload, ...n } of nodes) {
    const data = { ...n, payload: JSON.stringify(payload) };
    const prev = previousNodes.get(n.id);
    if (
      prev &&
      json({ ...prev, payload: undefined }) === json(n) &&
      JSON.stringify(prev.payload) === data.payload
    ) {
      continue;
    }
    if (prev) {
      await tx.update(s.canvasNode).set(data).where(eq(s.canvasNode.id, n.id));
    } else {
      await tx.insert(s.canvasNode).values(data);
    }
  }
  if (!old || json(old.edges) !== json(edges)) {
    for (const e of edges) {
      await tx.insert(s.canvasEdge).values(e);
    }
  }
  for (const a of agents) {
    const prior = old?.agents.find((v) => v.id === a.id);
    if (prior && json(prior) === json(a)) {
      continue;
    }
    if (prior) {
      await tx.update(s.canvasAgent).set(a).where(eq(s.canvasAgent.id, a.id));
    } else {
      await tx.insert(s.canvasAgent).values(a);
    }
  }
}
async function restoreHistory(
  tx: Tx,
  root: string,
  head: Header,
  graphs: Graph[],
  history: History,
) {
  const attempts = new Set(history.attempts.map((a) => a.id));
  const agents = new Set(graphs.flatMap((g) => g.agents.map((a) => a.id)));
  const check = (canvas: string | null, attempt: string | null) => {
    if (
      (canvas && !head.canvases.includes(canvas)) ||
      (attempt && !attempts.has(attempt))
    ) {
      throw new FolderError("Invalid history reference");
    }
  };
  for (const a of history.attempts) {
    check(a.canvasId, null);
    await tx.insert(s.attempt).values({
      ...a,
      projectId: head.id,
      status: a.status === "running" ? "aborted" : a.status,
    });
    const raw = await read(join(root, eventPath(a.id)));
    if (raw) {
      const events = eventsSchema.parse(JSON.parse(raw));
      for (let i = 0; i < events.length; i += 100) {
        await tx
          .insert(s.attemptEvent)
          .values(
            events.slice(i, i + 100).map((e) => ({ ...e, attemptId: a.id })),
          );
      }
    }
  }
  for (const m of history.messages) {
    check(m.canvasId, m.attemptId);
    await tx.insert(s.chatMessage).values({
      ...m,
      agentId: m.agentId && agents.has(m.agentId) ? m.agentId : null,
    });
  }
  for (const m of history.memory) {
    check(m.canvasId, m.attemptId);
    await tx.insert(s.memoryEntry).values({ ...m, projectId: head.id });
  }
}
export async function openFolder(db: Db, workspace: string, dir: string) {
  const root = resolve(dir);
  await checkFolders(root);
  const head = header.parse(
    upgradeProject(JSON.parse(await required(join(root, manifest)))),
  );
  const { version: _version, canvases, ...fields } = head;
  const project = { ...fields, dir: root };
  const existing = await db.query.project.findFirst({ where: { id: head.id } });
  if (existing) {
    const oldRoot = resolve(
      existing.dir ?? join(workspace, "projects", existing.id),
    );
    if (oldRoot === root) {
      return existing;
    }
    if ((await read(join(oldRoot, manifest))) !== undefined) {
      throw new FolderError("This project is already open in another folder");
    }
  }
  const graphs: Graph[] = [];
  for (const key of canvases) {
    const g = graph.parse(
      upgradeCanvas(JSON.parse(await required(join(root, canvasPath(key))))),
    );
    if (g.id !== key) {
      throw new FolderError("Canvas id mismatch");
    }
    graphs.push(g);
  }
  validate(head, graphs);
  const raw = await read(join(root, historyPath));
  const history = raw ? historySchema.parse(JSON.parse(raw)) : undefined;
  for (const n of graphs.flatMap((g) => g.nodes)) {
    delete n.payload.run;
    delete n.payload.runningSince;
    if (n.sourceFile) {
      n.payload.source = await required(join(root, n.sourceFile));
    }
  }
  const hashes = inputs(graphs);
  let legacy: Record<string, string> | undefined;
  for (const n of graphs.flatMap((g) => g.nodes)) {
    const saved = history?.runs[n.id];
    if (
      saved &&
      (saved.hash === hashes[n.id] ||
        saved.hash === (legacy ??= inputs(graphs, true))[n.id])
    ) {
      n.payload.run = saved.run;
    }
  }
  await db.transaction(async (tx) => {
    if (existing) {
      await tx
        .update(s.project)
        .set({ dir: root })
        .where(eq(s.project.id, existing.id));
      return;
    }
    await tx.insert(s.project).values(project);
    for (const g of graphs) {
      await indexGraph(tx, g);
    }
    for (const g of graphs) {
      if (g.parentCanvasId) {
        await tx
          .update(s.canvas)
          .set({ parentCanvasId: g.parentCanvasId })
          .where(eq(s.canvas.id, g.id));
      }
    }
    if (history) {
      await restoreHistory(tx, root, head, graphs, history);
    }
  });
  return project;
}
const queues = new WeakMap<Db, Promise<void>>();
const recent = new WeakMap<
  Db,
  Map<string, { key: string; revision: number; stamps: Map<string, string> }>
>();
async function stamp(path: string) {
  const info = await lstat(path, { bigint: true }).catch((error) => {
    if (error.code !== "ENOENT") {
      throw error;
    }
  });
  return info ? [info.ino, info.ctimeNs, info.size].join("-") : "";
}
async function unchanged(stamps: Map<string, string>) {
  const files = [...stamps.keys()];
  for (let i = 0; i < files.length; i += 64) {
    const same = await Promise.all(
      files
        .slice(i, i + 64)
        .map(async (f) => stamps.get(f) === (await stamp(f))),
    );
    if (!same.every(Boolean)) {
      return false;
    }
  }
  return true;
}
async function revisionOf(db: Db, key: string) {
  const result = await db.$client.execute({
    sql: "SELECT revision FROM folder_revision WHERE project_id=?",
    args: [key],
  });
  return Number(result.rows[0]?.revision ?? 0);
}
export function syncFolder(
  db: Db,
  workspace: string,
  key: string,
  root: string,
) {
  const task = (queues.get(db) ?? Promise.resolve()).then(() =>
    reconcile(db, workspace, key, resolve(root)),
  );
  queues.set(
    db,
    task.catch(() => {}),
  );
  return task;
}
async function reconcile(db: Db, workspace: string, key: string, root: string) {
  const cache =
    recent.get(db) ??
    new Map<
      string,
      { key: string; revision: number; stamps: Map<string, string> }
    >();
  recent.set(db, cache);
  const last = cache.get(root);
  const revision = await revisionOf(db, key);
  if (
    last?.revision === revision &&
    last.key === key &&
    (await unchanged(last.stamps))
  ) {
    return;
  }
  cache.delete(root);
  const stamps = new Map<string, string>();
  const statePath = baselinePath(workspace, key);
  const raw = await read(statePath);
  const saved = raw ? baselineSchema.parse(JSON.parse(raw)) : undefined;
  const base = saved?.root === root ? saved : undefined;
  await checkFolders(root);
  const current = await db.transaction(async (tx) => {
    const [project] = await tx
      .select()
      .from(s.project)
      .where(eq(s.project.id, key));
    return project ? snapshot(tx, project) : undefined;
  });
  if (!current) {
    return;
  }
  const { graphs, history } = current;
  const original = structuredClone(graphs);
  const next: Baseline = {
    root,
    files: {},
    sources: {},
    inputs: {},
    events: {},
  };
  const writes = new Map<
    string,
    { value: string; expected: string | undefined }
  >();
  const disk = new Map<string, string | undefined>();
  async function load(name: string) {
    if (!disk.has(name)) {
      const path = join(root, name);
      stamps.set(path, await stamp(path));
      disk.set(name, await read(path));
    }
    return disk.get(name);
  }
  function stage(name: string, value: string) {
    next.files[name] = hash(value);
    const expected = disk.get(name);
    if (expected !== value) {
      writes.set(name, { value, expected });
    }
  }
  async function changed(name: string, value: string) {
    const text = await load(name);
    const prior = base?.files[name];
    if (prior && text === undefined) {
      throw new FolderError(
        "Missing " + join(root, name) + ". Restore the file to resume.",
      );
    }
    if (text === undefined || text === value || hash(text) === prior) {
      return;
    }
    if (prior && prior !== hash(value)) {
      const copy = join(
        root,
        ".lemmata",
        "conflicts",
        hash(value) + "-" + name.split("/").at(-1),
      );
      await write(copy, value, await read(copy));
      throw new FolderError(
        "Conflicting edits to " +
          join(root, name) +
          ". The app version is in " +
          copy +
          ". Save the chosen version to the original file.",
      );
    }
    return text;
  }
  let head = current.head;
  const external = await changed(manifest, json(head));
  if (external !== undefined) {
    head = header.parse(upgradeProject(JSON.parse(external)));
    if (head.id !== key) {
      throw new FolderError("Folder belongs to a different project");
    }
    if (current.head.canvases.some((id) => !head.canvases.includes(id))) {
      throw new FolderError(
        "Canvas list changed outside Lemmata. Reopen the folder in a fresh workspace.",
      );
    }
  }
  stage(manifest, json(head));
  const dirty = new Set<string>();
  for (const [i, g] of graphs.entries()) {
    for (const n of g.nodes) {
      n.sourceFile = sourcePath(n, base?.sources[n.id]);
    }
    const name = canvasPath(g.id);
    const text = await changed(name, render(g));
    if (text !== undefined) {
      const edited = graph.parse(upgradeCanvas(JSON.parse(text)));
      if (edited.id !== g.id) {
        throw new FolderError("Canvas id mismatch");
      }
      for (const n of edited.nodes) {
        const prev = g.nodes.find((p) => p.id === n.id);
        delete n.payload.run;
        delete n.payload.runningSince;
        if (prev) {
          if (
            JSON.stringify({
              ...prev.payload,
              source: undefined,
              run: undefined,
              runningSince: undefined,
            }) !== JSON.stringify(n.payload)
          ) {
            n.updatedAt = isoNow();
          }
          if (n.sourceFile) {
            n.payload.source = prev.payload.source;
          }
          for (const k of ["run", "runningSince"]) {
            if (k in prev.payload) {
              n.payload[k] = prev.payload[k];
            }
          }
        }
      }
      graphs[i] = edited;
      dirty.add(g.id);
    }
  }
  for (const key of head.canvases) {
    if (current.head.canvases.includes(key)) {
      continue;
    }
    const text = await load(canvasPath(key));
    if (!text) {
      throw new FolderError("Missing canvas " + key);
    }
    const added = graph.parse(upgradeCanvas(JSON.parse(text)));
    if (added.id !== key) {
      throw new FolderError("Canvas id mismatch");
    }
    for (const n of added.nodes) {
      delete n.payload.run;
      delete n.payload.runningSince;
      if (n.sourceFile) {
        delete n.payload.source;
      }
    }
    graphs.push(added);
    dirty.add(key);
  }
  validate(head, graphs);
  for (const g of graphs) {
    for (const n of g.nodes) {
      const name = n.sourceFile;
      if (!name) {
        continue;
      }
      next.sources[n.id] = name;
      const source = String(n.payload.source ?? "");
      const text = await changed(name, source);
      if (dirty.has(g.id) && disk.get(name) === undefined) {
        throw new FolderError("Missing source file " + name);
      }
      if (text !== undefined) {
        if (base && !base.files[name] && !dirty.has(g.id)) {
          throw new FolderError(
            "An existing file already uses " +
              name +
              ". Move it or choose another module name.",
          );
        }
        if (!base && disk.get(manifest) === undefined) {
          const backup = ".lemmata/recovery/" + n.id + "-" + hash(text);
          await load(backup);
          stage(backup, text);
        } else {
          n.payload.source = text;
          n.updatedAt = g.updatedAt = isoNow();
          dirty.add(g.id);
        }
      }
      stage(name, String(n.payload.source ?? ""));
    }
    stage(canvasPath(g.id), render(g));
  }
  next.inputs = inputs(graphs);
  let legacy: Record<string, string> | undefined;
  for (const g of graphs) {
    for (const n of g.nodes) {
      if (!n.payload.run) {
        continue;
      }
      const digest = next.inputs[n.id];
      if (!digest) {
        continue;
      }
      if (
        base?.inputs[n.id] &&
        base.inputs[n.id] !== digest &&
        base.inputs[n.id] !== (legacy ??= inputs(graphs, true))[n.id]
      ) {
        delete n.payload.run;
        dirty.add(g.id);
      } else {
        history.runs[n.id] = { hash: digest, run: n.payload.run };
      }
    }
  }
  if (dirty.size || external !== undefined) {
    await db.transaction(async (tx) => {
      const [row] = await tx
        .select()
        .from(s.project)
        .where(eq(s.project.id, key));
      if (!row) {
        throw new FolderError("Project closed");
      }
      const latest = await snapshot(tx, row);
      if (
        json(latest.graphs) !== json(original) ||
        json(latest.head) !== json(current.head)
      ) {
        throw new FolderError("Project changed while reading files. Retry.");
      }
      if (external !== undefined) {
        const { version: _version, canvases: _canvases, ...fields } = head;
        await tx.update(s.project).set(fields).where(eq(s.project.id, key));
      }
      for (const [i, g] of graphs.entries()) {
        if (dirty.has(g.id)) {
          await indexGraph(tx, g, original[i]);
        }
      }
      for (const g of graphs.slice(original.length)) {
        if (g.parentCanvasId) {
          await tx
            .update(s.canvas)
            .set({ parentCanvasId: g.parentCanvasId })
            .where(eq(s.canvas.id, g.id));
        }
      }
    });
  }
  await load(historyPath);
  stage(historyPath, json(history));
  const counts = await db
    .select({
      attemptId: s.attemptEvent.attemptId,
      last: sql<number>`max(${s.attemptEvent.id})`,
    })
    .from(s.attemptEvent)
    .innerJoin(s.attempt, eq(s.attempt.id, s.attemptEvent.attemptId))
    .where(eq(s.attempt.projectId, key))
    .groupBy(s.attemptEvent.attemptId);
  for (const { attemptId, last } of counts) {
    const name = eventPath(attemptId);
    next.events[attemptId] = last;
    if (base?.files[name] && base.events[attemptId] === last) {
      next.files[name] = base.files[name]!;
      continue;
    }
    const events = await db.query.attemptEvent.findMany({
      where: { attemptId },
      orderBy: { id: "asc" },
      columns: { kind: true, data: true, createdAt: true },
    });
    const text = json(events);
    await write(join(root, name), text, await read(join(root, name)));
    next.files[name] = hash(text);
  }
  if (!base) {
    const ignore = await read(join(root, ".gitignore"));
    const rules = ["/.lemmata/", "/artifacts/", "/figures/"].filter(
      (rule) => !ignore?.split(/\r?\n/).includes(rule),
    );
    if (rules.length) {
      await write(
        join(root, ".gitignore"),
        (ignore ? ignore + (ignore.endsWith("\n") ? "" : "\n") : "") +
          rules.join("\n") +
          "\n",
        ignore,
      );
    }
  }
  for (const [name, { value, expected }] of writes) {
    const path = join(root, name);
    await write(path, value, expected);
    stamps.delete(path);
  }
  for (const name of Object.values(base?.sources ?? {})) {
    if (
      name in next.files ||
      !/^(cards|modules)\/[\w.'-]+\.(py|cpp|hpp|lean)$/.test(name)
    ) {
      continue;
    }
    const text = await load(name);
    if (text !== undefined && hash(text) === base?.files[name]) {
      const backup = join(
        root,
        ".lemmata",
        "removed",
        randomUUID() + "-" + name.split("/")[1],
      );
      await mkdir(dirname(backup), { recursive: true });
      await rename(join(root, name), backup);
    }
  }
  if (!base && disk.get(manifest) === undefined) {
    await migrateGeneratedFiles(root, next.sources);
  }
  await write(statePath, json(next), raw);
  if (!writes.size) {
    cache.set(root, { key, revision, stamps });
  }
}
