import {
  chmod,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  writeFile,
} from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { afterEach, expect, it, vi } from "vitest";
import {
  MIGRATIONS_FOLDER,
  addNode,
  createCanvas,
  createProject,
  openDb,
  parsePayload,
  type CanvasNode,
  type Db,
} from "core";
import {
  clearStaleRuns,
  figuresDir,
  nodeFiguresDir,
  projectDir,
  runCardNode,
  runSource,
  tidyFigures,
} from "../runCard.js";
import { STUB_PYPLOT } from "./helpers/matplotlib.js";

afterEach(() => vi.unstubAllEnvs());

async function fixture(db: Db) {
  const project = await createProject(db, {
    title: "P",
    dir: await mkdtemp(join(tmpdir(), "lemmata-p-")),
  });
  return (await createCanvas(db, project.id)).id;
}

const pythonOptions = (workspaceDir: string) => ({
  workspaceDir,
  toolchain: Promise.resolve({
    claude: null,
    uv: null,
    python: "Python 3",
    lean: null,
  }),
  isolated: false,
});

const runOf = (node: CanvasNode) =>
  parsePayload(node.payload).run as {
    ok: boolean;
    badge: string;
    figures: unknown[];
  };

async function setup() {
  const db = await openDb(":memory:", MIGRATIONS_FOLDER);
  const workspaceDir = await mkdtemp(join(tmpdir(), "lemmata-ws-"));
  return { db, workspaceDir };
}

it("keeps figures from a card that plots and then raises, and clears them next run", async () => {
  const { db, workspaceDir } = await setup();
  const canvas = await fixture(db);
  const options = {
    workspaceDir,
    toolchain: Promise.resolve({
      claude: null,
      uv: null,
      python: "Python 3",
      lean: null,
    }),
    isolated: false,
  };
  const node = await addNode(db, {
    canvasId: canvas,
    kind: "python",
    payload: {
      kind: "python",
      title: "plot",
      source: `${STUB_PYPLOT}\nplt._plot(1)\nplt._plot(2)\nraise ValueError("x")`,
    },
    x: 0,
    y: 0,
    w: 100,
    h: 100,
  });

  const first = await runCardNode(db, node, options);
  const run = runOf(first!);

  expect(run.ok).toBe(false);
  expect(run.figures).toHaveLength(2);
  expect(run.badge).toContain("2 figures");
  expect(
    await readdir((await nodeFiguresDir(db, workspaceDir, node.id))!),
  ).toContain("fig-2.png");

  const quiet = await addNode(db, {
    canvasId: canvas,
    kind: "python",
    payload: { kind: "python", title: "quiet", source: "print(1)" },
    x: 0,
    y: 0,
    w: 100,
    h: 100,
  });
  const quietDir = (await nodeFiguresDir(db, workspaceDir, quiet.id))!;
  await mkdir(quietDir, { recursive: true });
  await writeFile(join(quietDir, "fig-9.png"), "old");

  const again = await runCardNode(db, quiet, options);
  const rerun = runOf(again!);

  expect(rerun.figures).toEqual([]);
  expect((await readdir(quietDir)).filter((f) => f.endsWith(".png"))).toEqual(
    [],
  );
});

it("prunes figure folders of deleted cards and scratch checks, and nothing else", async () => {
  const { db, workspaceDir } = await setup();
  const canvas = await fixture(db);
  const root = await projectDir(db, canvas, workspaceDir);
  const live = await addNode(db, {
    canvasId: canvas,
    kind: "note",
    payload: { kind: "note", title: "n" },
    x: 0,
    y: 0,
    w: 100,
    h: 100,
  });
  const ghost = "01ARZ3NDEKTSV4RRFFQ69G5FAV";
  const scratch = "check-0b6f1f3e-8d3b-4c1e-9d3e-2f1b0c9a7e11";

  for (const name of [live.id, ghost, scratch, "my-own-plots"]) {
    await mkdir(figuresDir(root, name), { recursive: true });
  }
  await tidyFigures(db, workspaceDir);

  expect((await readdir(join(root, "figures"))).sort()).toEqual(
    [live.id, "my-own-plots"].sort(),
  );
});

it("moves figures from the old workspace folder into the card's project", async () => {
  const { db, workspaceDir } = await setup();
  const canvas = await fixture(db);
  const root = await projectDir(db, canvas, workspaceDir);
  const live = await addNode(db, {
    canvasId: canvas,
    kind: "python",
    payload: { kind: "python", title: "p", source: "" },
    x: 0,
    y: 0,
    w: 100,
    h: 100,
  });
  const legacy = join(workspaceDir, ".lemmata", "figures");

  await mkdir(join(legacy, live.id), { recursive: true });
  await writeFile(join(legacy, live.id, "fig-1.png"), "png");
  await mkdir(join(legacy, "01ARZ3NDEKTSV4RRFFQ69G5FAV"), { recursive: true });
  await tidyFigures(db, workspaceDir);

  expect(await readdir(figuresDir(root, live.id))).toEqual(["fig-1.png"]);
  expect(await readdir(join(workspaceDir, ".lemmata"))).not.toContain(
    "figures",
  );
});

it("runs a saved card from its source in the project folder and logs its output", async () => {
  const { db, workspaceDir } = await setup();
  const canvas = await fixture(db);
  const root = await projectDir(db, canvas, workspaceDir);
  await addNode(db, {
    canvasId: canvas,
    kind: "python",
    payload: {
      kind: "python",
      title: "helper",
      module: "helper",
      source: "VALUE = 41",
    },
  });
  const node = await addNode(db, {
    canvasId: canvas,
    kind: "python",
    payload: {
      kind: "python",
      title: "Count edges!",
      source: "import helper\nprint(__file__, helper.VALUE + 1)",
    },
  });

  const done = await runCardNode(db, node, pythonOptions(workspaceDir));
  const run = parsePayload(done!.payload).run as {
    ok: boolean;
    output: { stdout: string };
  };
  const cards = await readdir(join(root, "cards"));
  const logs = await readdir(join(root, ".lemmata", "runs"));

  expect(run.ok).toBe(true);
  expect(cards).toEqual([`count-edges-${node.id.toLowerCase()}.py`]);
  expect(await readdir(join(root, "modules"))).toEqual(["helper.py"]);
  expect(run.output.stdout).toContain("42");
  expect(logs).toHaveLength(1);
  expect(
    await readFile(join(root, ".lemmata", "runs", logs[0]!), "utf8"),
  ).toContain("42");
});

it("uses a workspace folder instead of the home folder", async () => {
  const { db, workspaceDir } = await setup();
  const project = await createProject(db, { title: "P", dir: homedir() });
  const canvas = (await createCanvas(db, project.id)).id;

  expect(await projectDir(db, canvas, workspaceDir)).toBe(
    join(workspaceDir, "projects", project.id),
  );
});

it("clears the running mark of runs that died with the daemon", async () => {
  const { db } = await setup();
  const canvas = await fixture(db);
  const node = await addNode(db, {
    canvasId: canvas,
    kind: "python",
    payload: { kind: "python", source: "", runningSince: 1 },
  });

  await clearStaleRuns(db);

  const row = await db.query.canvasNode.findFirst({ where: { id: node.id } });
  expect(parsePayload(row!.payload).runningSince).toBeUndefined();
});

it("ignores figure names a card writes into figures.json", async () => {
  const { db, workspaceDir } = await setup();
  const canvas = await fixture(db);
  const node = await addNode(db, {
    canvasId: canvas,
    kind: "python",
    payload: {
      kind: "python",
      title: "sneaky",
      source: [
        "import sys, json",
        "f = sys._getframe()",
        'while "outdir" not in f.f_globals: f = f.f_back',
        'outdir = f.f_globals["outdir"]',
        'bad = [{"name": "../../secret.png", "title": None, "is3d": False, "views": None},',
        '       {"name": "fig-1.png", "title": None, "is3d": True, "views": "../x.png"},',
        '       {"name": "fig-2.png", "title": None, "is3d": False, "views": None}]',
        'json.dump(bad, open(outdir + "/figures.json", "w"))',
      ].join("\n"),
    },
    x: 0,
    y: 0,
    w: 100,
    h: 100,
  });
  const done = await runCardNode(db, node, {
    workspaceDir,
    toolchain: Promise.resolve({
      claude: null,
      uv: null,
      python: "Python 3",
      lean: null,
    }),
    isolated: false,
  });

  expect(runOf(done!).figures).toEqual([
    { name: "fig-2.png", title: null, is3d: false, views: null },
  ]);
});

it("runs one card's runs one after another", async () => {
  const { db, workspaceDir } = await setup();
  const canvas = await fixture(db);
  const node = await addNode(db, {
    canvasId: canvas,
    kind: "python",
    payload: {
      kind: "python",
      title: "plot",
      source: `${STUB_PYPLOT}\nplt._plot(1)`,
    },
    x: 0,
    y: 0,
    w: 100,
    h: 100,
  });
  const options = {
    workspaceDir,
    toolchain: Promise.resolve({
      claude: null,
      uv: null,
      python: "Python 3",
      lean: null,
    }),
    isolated: false,
  };
  const runs = await Promise.all([
    runCardNode(db, node, options),
    runCardNode(db, node, options),
    runCardNode(db, node, options),
  ]);

  expect(runs.map((r) => runOf(r!).figures.length)).toEqual([1, 1, 1]);
  expect(
    await readdir((await nodeFiguresDir(db, workspaceDir, node.id))!),
  ).toContain("fig-1.png");
});

it.skipIf(process.platform === "win32")(
  "passes a card's packages, and those of the modules it imports, to uv",
  async () => {
    const { db, workspaceDir } = await setup();
    const canvas = await fixture(db);
    const bin = await mkdtemp(join(tmpdir(), "lemmata-bin-"));
    await writeFile(
      join(bin, "uv"),
      '#!/bin/sh\nwhile [ $# -gt 0 ]; do [ "$1" = --with ] && echo "$2"; shift; done\n',
    );
    await chmod(join(bin, "uv"), 0o755);
    vi.stubEnv("PATH", `${bin}${delimiter}${process.env.PATH}`);

    const options = {
      workspaceDir,
      toolchain: Promise.resolve({
        claude: null,
        uv: "uv 1",
        python: null,
        lean: null,
      }),
      isolated: false,
    };
    const python = (payload: Record<string, unknown>) =>
      addNode(db, { canvasId: canvas, kind: "python", payload });
    await python({ module: "base", source: "", packages: ["networkx"] });
    await python({ module: "mid", source: "import base" });
    await python({ module: "unused", source: "", packages: ["qutip"] });
    const node = await python({
      source: "import mid",
      packages: ["scipy>=1.10,<2", "numpy"],
    });
    const base = ["numpy", "sympy", "matplotlib", "manim"];
    const lines = (stdout: string) => stdout.trim().split("\n");

    const done = await runCardNode(db, node, options);
    const { output } = parsePayload(done!.payload).run as {
      output: { stdout: string };
    };
    expect(lines(output.stdout)).toEqual([
      ...base,
      "scipy>=1.10,<2",
      "networkx",
    ]);

    const draft = (packages?: string[]) =>
      runSource(
        db,
        {
          canvasId: canvas,
          kind: "python",
          source: "import base",
          figuresKey: "draft",
          drafts: [{ name: "base", source: "", packages }],
        },
        options,
      );
    expect(lines((await draft()).output.stdout)).toEqual([...base, "networkx"]);
    expect(lines((await draft([])).output.stdout)).toEqual(base);
  },
);

it("discards the result when an editor saves during execution", async () => {
  const { db, workspaceDir } = await setup();
  const canvasId = await fixture(db);
  const root = await projectDir(db, canvasId, workspaceDir);
  const node = await addNode(db, {
    canvasId,
    kind: "python",
    payload: {
      title: "change",
      source:
        "from pathlib import Path\nimport time\nPath('started').touch()\ntime.sleep(0.4)\nprint(1)",
    },
  });
  const running = runCardNode(db, node, pythonOptions(workspaceDir));
  await vi.waitFor(
    async () => expect(await readdir(root)).toContain("started"),
    { timeout: 4000 },
  );
  const file = join(root, "cards", (await readdir(join(root, "cards")))[0]!);
  await writeFile(file, "print(2)");
  const row = await running;
  expect(parsePayload(row!.payload).source).toBe("print(2)");
  expect(parsePayload(row!.payload).run).toBeUndefined();
  const again = await runCardNode(db, row!, pythonOptions(workspaceDir));
  expect(parsePayload(again!.payload).run).toMatchObject({
    ok: true,
    output: { stdout: "2\n" },
  });
});

it("keeps a running card and its result when an unrelated module appears", async () => {
  const { db, workspaceDir } = await setup();
  const canvasId = await fixture(db);
  const node = await addNode(db, {
    canvasId,
    kind: "python",
    payload: { source: "print(42)" },
  });
  const options = pythonOptions(workspaceDir);
  let resume!: () => void;
  const gate = new Promise<void>((resolve) => {
    resume = resolve;
  });
  const running = runCardNode(db, node, {
    ...options,
    toolchain: gate.then(() => options.toolchain),
  });
  const since = async () => {
    const row = await db.query.canvasNode.findFirst({ where: { id: node.id } });
    return parsePayload(row!.payload).runningSince;
  };
  try {
    await vi.waitFor(async () => expect(await since()).toBeTypeOf("number"));
    const started = await since();
    await addNode(db, {
      canvasId,
      kind: "python",
      payload: { module: "unrelated", source: "x = 1" },
    });
    expect(await since()).toBe(started);
  } finally {
    resume();
  }
  const done = await running;
  expect(await since()).toBeUndefined();
  expect(runOf(done!).ok).toBe(true);
  const saved = await db.query.canvasNode.findFirst({ where: { id: node.id } });
  expect(runOf(saved!).ok).toBe(true);
});
