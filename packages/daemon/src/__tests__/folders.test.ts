import {
  mkdtemp,
  readFile,
  writeFile,
  readdir,
  cp,
  rm,
  mkdir,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import {
  addAgent,
  listAgents,
  addNode,
  createProject,
  listCanvases,
  openDb,
  MIGRATIONS_FOLDER,
  syncFolder,
  updateNode,
  parsePayload,
  openFolder,
  addAttemptEvent,
  startAttempt,
  listAttemptEvents,
} from "core";
import { authed, testApp } from "./helpers/app.js";
import { exportProject } from "../export.js";
import { importProject } from "../import.js";
const temp = () => mkdtemp(join(tmpdir(), "lemmata-folder-"));
const send = (method: string, body?: unknown) => ({
  method,
  headers: authed({ "content-type": "application/json" }),
  body: JSON.stringify(body),
});
async function setup() {
  const db = await openDb(":memory:", MIGRATIONS_FOLDER);
  const workspace = await temp();
  const dir = await temp();
  const project = await createProject(db, { title: "Test", dir });
  const [canvas] = await listCanvases(db, project.id);
  const node = await addNode(db, {
    canvasId: canvas!.id,
    kind: "python",
    payload: { source: "print(42)", title: "Answer" },
  });
  const sync = () => syncFolder(db, workspace, project.id, dir);
  await sync();
  const path = join(dir, "cards", (await readdir(join(dir, "cards")))[0]!);
  const payload = async () =>
    parsePayload(
      (await db.query.canvasNode.findFirst({ where: { id: node.id } }))!
        .payload,
    );
  return { db, project, workspace, dir, node, sync, path, payload };
}
it("stores source immediately and opens an edited Git checkout without local history", async () => {
  const dir = await temp();
  const app = await testApp(undefined, await temp());
  const p = await (
    await app.request("/api/projects", send("POST", { title: "Portable", dir }))
  ).json();
  const [canvas] = await (
    await app.request("/api/canvases?projectId=" + p.id, send("GET"))
  ).json();
  const node = await (
    await app.request(
      "/api/canvases/" + canvas.id + "/nodes",
      send("POST", {
        kind: "python",
        x: 0,
        y: 0,
        payload: { title: "Example", source: "print(7)" },
      }),
    )
  ).json();
  const path = join("cards", (await readdir(join(dir, "cards")))[0]!);
  expect(await readFile(join(dir, path), "utf8")).toEqual("print(7)");
  await app.request(
    "/api/nodes/" + node.id,
    send("PATCH", { title: "Renamed" }),
  );
  expect(await readFile(join(dir, path), "utf8")).toEqual("print(7)");
  const clone = await temp();
  await cp(dir, clone, {
    recursive: true,
    filter: (p) => !p.endsWith(".lemmata"),
  });
  await writeFile(join(clone, path), "print(9)");
  const data = join(clone, "canvases", canvas.id + ".json");
  const graph = JSON.parse(await readFile(data, "utf8"));
  expect(JSON.stringify(graph)).not.toContain("print(7)");
  graph.nodes.find((n: { id: string }) => n.id === node.id).x = 123;
  await writeFile(data, JSON.stringify(graph));
  const fresh = await testApp(undefined, await temp());
  const res = await fresh.request(
    "/api/projects/open",
    send("POST", { dir: clone }),
  );
  expect(await res.json()).toMatchObject({ id: p.id, title: "Portable" });
  const get = async () =>
    (await fresh.request("/api/nodes/" + node.id, send("GET"))).json();
  expect(await get()).toMatchObject({
    x: 123,
    payload: { source: "print(9)", title: "Renamed" },
  });
  const old = await get();
  await writeFile(join(clone, path), "print(11)");
  const patch = send("PATCH", { source: "print(12)" });
  const conflict = await fresh.request("/api/nodes/" + node.id, {
    ...patch,
    headers: { ...patch.headers, "If-Match": JSON.stringify(old.updatedAt) },
  });
  expect(conflict.status).toBe(409);
  expect(await readFile(join(clone, path), "utf8")).toEqual("print(11)");
  expect(await get()).toMatchObject({ payload: { source: "print(11)" } });
});
it("preserves both sides of a simultaneous edit and refuses missing files", async () => {
  const { db, node, sync, path, payload } = await setup();
  await updateNode(db, node.id, { source: "print(3)" });
  await writeFile(path, "print(4)");
  await expect(sync()).rejects.toThrow("Conflicting edits");
  expect((await payload()).source).toBe("print(3)");
  expect(await readFile(path, "utf8")).toBe("print(4)");
  await rm(path);
  await expect(sync()).rejects.toThrow("Missing");
});
it("invalidates dependent results on module edits and restores local transcripts", async () => {
  const { db, project, node, sync, dir, payload } = await setup();
  await addNode(db, {
    canvasId: node.canvasId,
    kind: "python",
    payload: { module: "demo", source: "x=1" },
  });
  await updateNode(db, node.id, { source: "import demo" });
  const attempt = await startAttempt(db, {
    title: "Example",
    projectId: project.id,
    canvasId: node.canvasId,
  });
  await addAttemptEvent(db, attempt.id, "test", { result: 1 });
  await sync();
  await updateNode(db, node.id, { run: { ok: true } });
  await sync();
  await writeFile(join(dir, "modules", "demo.py"), "x=2");
  await sync();
  expect((await payload()).run).toBeUndefined();
  const fresh = await openDb(":memory:", MIGRATIONS_FOLDER);
  await openFolder(fresh, await temp(), dir);
  expect(await listAttemptEvents(fresh, attempt.id, 0, 10)).toMatchObject([
    { data: { result: 1 } },
  ]);
});
it("exports durable files and maps their owners to fresh ids on import", async () => {
  const { db, project, workspace, node, dir } = await setup();
  const hash = "a".repeat(16);
  const put = async (name: string, data: string) => {
    const path = join(dir, name);
    await mkdir(join(path, ".."), { recursive: true });
    await writeFile(path, data);
  };
  await put("artifacts/data/" + hash + ".bin", "answer");
  await put(
    "artifacts/data.json",
    JSON.stringify({
      name: "data",
      hash: hash.repeat(4),
      file: "data/" + hash + ".bin",
      producer: node.id,
    }),
  );
  await put(
    ".lemmata/checkpoints/" + node.id + "/" + hash + ".pkl",
    "checkpoint",
  );
  await put(".lemmata/runs/" + node.id + ".log", "output");
  await put("artifacts/unrelated.json", "{}");
  const archive = await exportProject(db, project.id, workspace);
  const dest = await temp();
  const copy = await importProject(db, archive!.stream, {
    dir: dest,
    workspaceDir: workspace,
  });
  const [canvas] = await listCanvases(db, copy.id);
  expect(await readdir(join(dest, "artifacts"))).not.toContain(
    "unrelated.json",
  );
  const other = await db.query.canvasNode.findFirst({
    where: { canvasId: canvas!.id, kind: "python" },
  });
  expect(
    JSON.parse(await readFile(join(dest, "artifacts/data.json"), "utf8"))
      .producer,
  ).toBe(other!.id);
  expect(
    await readFile(join(dest, "artifacts/data", hash + ".bin"), "utf8"),
  ).toBe("answer");
  expect(
    await readFile(
      join(dest, ".lemmata/checkpoints", other!.id, hash + ".pkl"),
      "utf8",
    ),
  ).toBe("checkpoint");
  expect(
    await readFile(join(dest, ".lemmata/runs", other!.id + ".log"), "utf8"),
  ).toBe("output");
});

it("migrates generated copies, checkpoints and logs without touching unrelated files", async () => {
  const db = await openDb(":memory:", MIGRATIONS_FOLDER);
  const dir = await temp();
  const workspace = await temp();
  const project = await createProject(db, { title: "Old", dir });
  const [canvas] = await listCanvases(db, project.id);
  const node = await addNode(db, {
    canvasId: canvas!.id,
    kind: "python",
    payload: { title: "Old", source: "print(1)" },
  });
  const base = "old-" + node.id.slice(-6).toLowerCase();
  for (const path of [
    "cards",
    "runs",
    "checkpoints/" + node.id,
    "build/user",
  ]) {
    await mkdir(join(dir, path), { recursive: true });
  }
  await writeFile(join(dir, "cards", base + ".py"), "print(1)");
  await writeFile(join(dir, "cards", "user.py"), "keep");
  await writeFile(join(dir, "runs", base + ".log"), "old log");
  await writeFile(
    join(dir, "checkpoints", node.id, "123456789abcdef0.pkl"),
    "state",
  );
  await writeFile(join(dir, "build/user/data"), "untouched");
  await writeFile(join(dir, ".gitignore"), "existing\n");
  const sync = () => syncFolder(db, workspace, project.id, dir);
  await sync();
  const before = await readFile(
    join(dir, "canvases", canvas!.id + ".json"),
    "utf8",
  );
  await sync();
  expect(
    await readFile(join(dir, "canvases", canvas!.id + ".json"), "utf8"),
  ).toBe(before);
  expect(await readdir(join(dir, "cards"))).not.toContain(base + ".py");
  expect(await readFile(join(dir, "cards", "user.py"), "utf8")).toBe("keep");
  expect(await readFile(join(dir, "build/user/data"), "utf8")).toBe(
    "untouched",
  );
  expect(
    await readFile(join(dir, ".lemmata", "runs", node.id + ".log"), "utf8"),
  ).toBe("old log");
  expect(
    await readFile(
      join(dir, ".lemmata", "checkpoints", node.id, "123456789abcdef0.pkl"),
      "utf8",
    ),
  ).toBe("state");
  expect(await readFile(join(dir, ".gitignore"), "utf8")).toBe(
    "existing\n/.lemmata/\n/artifacts/\n/figures/\n",
  );
});

it("keeps unrelated results across module edits and invalidates transitive imports", async () => {
  const { db, node, sync, payload, dir } = await setup();
  const addModule = (module: string, source: string) =>
    addNode(db, {
      canvasId: node.canvasId,
      kind: "python",
      payload: { module, source },
    });
  await addModule("base", "x=1");
  await addModule("helper", "from base import x");
  await updateNode(db, node.id, { source: "import helper" });
  await sync();
  await updateNode(db, node.id, { run: { ok: true } });
  await sync();
  await addModule("other", "y=1");
  await sync();
  await writeFile(join(dir, "modules", "other.py"), "y=2");
  await sync();
  expect((await payload()).run).toEqual({ ok: true });
  await writeFile(join(dir, "modules", "base.py"), "x=2");
  await sync();
  expect((await payload()).run).toBeUndefined();
});

it("opens a project saved before agents had an unlimited setting", async () => {
  const { db, project, dir, sync } = await setup();
  const [canvas] = await listCanvases(db, project.id);
  await addAgent(db, { canvasId: canvas!.id, role: "prover", tokenCap: 5 });
  await sync();
  const file = join(dir, "canvases", `${canvas!.id}.json`);
  const saved = JSON.parse(await readFile(file, "utf8"));
  expect(saved.agents[0].unlimited).toBe(false);
  delete saved.agents[0].unlimited;
  await writeFile(file, JSON.stringify(saved, null, 2) + "\n");

  const fresh = await openDb(":memory:", MIGRATIONS_FOLDER);
  await openFolder(fresh, await temp(), dir);

  expect(await listAgents(fresh, canvas!.id)).toMatchObject([
    { role: "prover", tokenCap: 5, unlimited: false },
  ]);
});
