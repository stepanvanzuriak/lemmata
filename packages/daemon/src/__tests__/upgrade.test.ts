import { cp, mkdtemp, readFile, readdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createClient } from "@libsql/client";
import {
  createProject,
  getProject,
  listCanvases,
  MIGRATIONS_FOLDER,
  openDb,
  openFolder,
  syncFolder,
  upgradeCanvas,
} from "core";
import { answerNotes, cardStatus } from "shared";
import { expect, it } from "vitest";
import { loadDetail } from "../cards/load.js";

const temp = () => mkdtemp(join(tmpdir(), "lemmata-upgrade-"));
const V030_LAST = "20261213171615_project_mode";

const task = (label: string, status: string, answer?: string) => ({
  title: `Task ${label}`,
  label,
  status,
  criteria: "A proof",
  ...(answer && { answer }),
});

it("migrates a v0.3.0 learning project and its tasks", async () => {
  const dir = await temp();
  const old = join(dir, "migrations");
  for (const name of await readdir(MIGRATIONS_FOLDER)) {
    if (name <= V030_LAST) {
      await cp(join(MIGRATIONS_FOLDER, name), join(old, name), {
        recursive: true,
      });
    }
  }
  const url = `file:${join(dir, "db.sqlite")}`;
  // openDb needs today's columns only when it queries, not to migrate.
  (await openDb(url, old)).$client.close();
  const raw = createClient({ url });
  const now = "2026-12-14T00:00:00.000Z";
  await raw.batch(
    [
      ...["learning", "research"].map((mode) => ({
        sql: "INSERT INTO project (id,title,mode,created_at,updated_at) VALUES (?,?,?,?,?)",
        args: [mode, mode, mode, now, now],
      })),
      {
        sql: "INSERT INTO canvas (id,project_id,created_at,updated_at) VALUES ('C','learning',?,?)",
        args: [now, now],
      },
      ...[
        ["K1", task("T1", "accepted", "By induction.")],
        ["K2", task("T2", "todo")],
        ["K3", task("T3", "needs-work", "Half.")],
      ].map(([id, payload]) => ({
        sql: "INSERT INTO canvas_node (id,canvas_id,kind,payload,created_at,updated_at) VALUES (?,'C','task',?,?,?)",
        args: [id as string, JSON.stringify(payload), now, now],
      })),
    ],
    "write",
  );
  raw.close();

  const db = await openDb(url, MIGRATIONS_FOLDER);
  expect((await getProject(db, "learning")).familiarity).toBe("none");
  expect((await getProject(db, "research")).familiarity).toBe("expert");

  const detail = await loadDetail(db, "C");
  const status = (id: string) => {
    const node = detail.nodes.find((n) => n.id === id)!;
    return [
      node.kind,
      cardStatus(node, detail)?.label,
      ...answerNotes(node, detail).map(
        (n) => (n.payload as { markdown?: string }).markdown,
      ),
    ];
  };
  expect(status("K1")).toEqual(["route", "Accepted", "By induction."]);
  expect(status("K2")).toEqual(["route", "To do"]);
  expect(status("K3")).toEqual(["route", "Needs work", "Half."]);
  db.$client.close();
});

it("opens a project folder saved by v0.3.0", async () => {
  const dir = await temp();
  const db = await openDb(":memory:", MIGRATIONS_FOLDER);
  const project = await createProject(db, { title: "Old", dir });
  const [canvas] = await listCanvases(db, project.id);
  await syncFolder(db, await temp(), project.id, dir);

  type Json = Record<string, unknown> & {
    nodes: Record<string, unknown>[];
  };
  const edit = async (name: string, change: (value: Json) => void) => {
    const file = join(dir, name);
    const value = JSON.parse(await readFile(file, "utf8")) as Json;
    change(value);
    await writeFile(file, JSON.stringify(value, null, 2) + "\n");
  };
  await edit("lemmata.json", (head) => {
    delete head.familiarity;
    head.mode = "learning";
  });
  await edit(`canvases/${canvas!.id}.json`, (graph) => {
    graph.nodes.push({
      ...graph.nodes[0],
      id: "K1",
      kind: "task",
      payload: task("T1", "submitted", "My answer"),
    });
  });

  const fresh = await openDb(":memory:", MIGRATIONS_FOLDER);
  await openFolder(fresh, await temp(), dir);
  expect((await getProject(fresh, project.id)).familiarity).toBe("none");
  const detail = await loadDetail(fresh, canvas!.id);
  const route = detail.nodes.find((n) => n.id === "K1")!;
  expect(route.payload).toMatchObject({
    assignee: "human",
    status: "submitted",
  });
  expect(answerNotes(route, detail)).toHaveLength(1);
});

it("upgrades exported canvases, whose payloads are text, only once", () => {
  const old = {
    nodes: [
      {
        id: "K1",
        kind: "task",
        payload: JSON.stringify(task("T1", "todo", "a")),
      },
      { id: "K2", kind: "attack", payload: "{}" },
    ],
    edges: [],
  };
  const once = upgradeCanvas(old) as typeof old;

  expect(once.nodes.map((n) => [n.id, n.kind, typeof n.payload])).toEqual([
    ["K1", "route", "string"],
    ["K1N", "note", "string"],
    ["K2", "route", "string"],
  ]);
  expect(upgradeCanvas(once)).toEqual(once);
});
