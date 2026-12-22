import { execFileSync } from "node:child_process";
import { mkdtemp, readdir, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import {
  MIGRATIONS_FOLDER,
  addNode,
  createCanvas,
  createProject,
  openDb,
  parsePayload,
  updateNode,
  type Db,
} from "core";
import type { CardRun } from "shared";
import { listArtifacts } from "../artifacts.js";
import { parseCompilerOutput } from "../cpp.js";
import { projectPaths, sourceHash } from "../projectFiles.js";
import { projectDir, runCardNode } from "../runCard.js";

const hasCompiler = (() => {
  try {
    execFileSync("c++", ["--version"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
})();

const toolchain = Promise.resolve({
  claude: null,
  uv: null,
  python: "Python 3",
  lean: null,
});

async function setup() {
  const db = await openDb(":memory:", MIGRATIONS_FOLDER);
  const workspaceDir = await mkdtemp(join(tmpdir(), "lemmata-ws-"));
  const project = await createProject(db, {
    title: "P",
    dir: await mkdtemp(join(tmpdir(), "lemmata-p-")),
  });
  const canvas = (await createCanvas(db, project.id)).id;
  const root = await projectDir(db, canvas, workspaceDir);
  const options = { workspaceDir, toolchain, isolated: false };
  const card = (kind: string, payload: Record<string, unknown>) =>
    addNode(db, { canvasId: canvas, kind, payload: { kind, ...payload } });
  const run = async (id: string, extra: Record<string, unknown> = {}) => {
    const row = await db.query.canvasNode.findFirst({ where: { id } });
    const done = await runCardNode(db, row!, { ...options, ...extra });
    return parsePayload(done!.payload).run as CardRun;
  };
  return { db, workspaceDir, root, canvas, card, run };
}

const lookup = (db: Db) => {
  const cache = new Map<string, { source: string; label: string }>();
  return async () => {
    const rows = await db.query.canvasNode.findMany();
    cache.clear();
    for (const row of rows) {
      cache.set(row.id, {
        source: String(parsePayload(row.payload).source ?? ""),
        label: row.id,
      });
    }
    return (id: string) => cache.get(id) ?? null;
  };
};

it("resumes a timed-out run from its checkpoint, but not after an edit", async () => {
  const { card, run, db } = await setup();
  const source = [
    "import lemmata, time",
    "state = lemmata.resume({'i': 0})",
    "while state['i'] < 6:",
    "    state['i'] += 1",
    "    lemmata.checkpoint(state)",
    "    print('step', state['i'], flush=True)",
    "    if state['i'] == 3:",
    "        time.sleep(30)",
    "print('done at', state['i'])",
  ].join("\n");
  const node = await card("python", { title: "long", source });

  const first = await run(node.id, { timeoutMs: 3000 });
  expect(first.output.timedOut).toBe(true);
  expect(first.output.stdout).toContain("step 3");

  const resumed = await run(node.id);
  expect(resumed.ok).toBe(true);
  expect(resumed.checkpoint).toEqual({ resumed: true, saved: 3 });
  expect(resumed.output.stdout.trim().split("\n")).toEqual([
    "step 4",
    "step 5",
    "step 6",
    "done at 6",
  ]);

  await updateNode(db, node.id, { source: source.replace("30", "0") });
  const edited = await run(node.id);
  expect(edited.checkpoint?.resumed).toBe(false);
  expect(edited.output.stdout).toContain("step 1");
}, 30_000);

it("shares artifacts between cards and tracks verification and staleness", async () => {
  const { db, root, card, run } = await setup();
  const producer = await card("python", {
    title: "build graph",
    source: [
      "import lemmata",
      "lemmata.save('graph', {'edges': [(1, 2), (2, 3)]}, note='toy')",
    ].join("\n"),
  });
  const consumer = await card("python", {
    title: "use graph",
    source: [
      "import lemmata",
      "g = lemmata.load('graph')",
      "assert len(g['edges']) == 2",
      "lemmata.save('degree', {1: 1, 2: 2, 3: 1})",
      "lemmata.verify('graph')",
      "print('ok')",
    ].join("\n"),
  });

  const built = await run(producer.id);
  expect(built.ok).toBe(true);
  expect(built.artifacts?.saved.map((a) => a.name)).toEqual(["graph"]);

  const used = await run(consumer.id);
  expect(used.ok).toBe(true);
  expect(used.artifacts?.loaded.map((a) => a.name)).toEqual(["graph"]);
  expect(used.artifacts?.verified.map((a) => a.name)).toEqual(["graph"]);

  const cards = lookup(db);
  let list = await listArtifacts(projectPaths(root), await cards());
  expect(list.map((a) => [a.name, a.state])).toEqual([
    ["degree", "unverified"],
    ["graph", "verified"],
  ]);
  expect(list.find((a) => a.name === "degree")!.inputs).toEqual([
    { name: "graph", hash: used.artifacts!.loaded[0]!.hash },
  ]);

  await updateNode(db, producer.id, {
    source: "import lemmata\nlemmata.save('graph', {'edges': [(1, 2)]})",
  });
  list = await listArtifacts(projectPaths(root), await cards());
  expect(list.find((a) => a.name === "graph")!.state).toBe("stale");

  await run(producer.id);
  list = await listArtifacts(projectPaths(root), await cards());
  const graph = list.find((a) => a.name === "graph")!;
  const degree = list.find((a) => a.name === "degree")!;
  expect(graph.state).toBe("unverified");
  expect(graph.sourceHash).toBe(
    sourceHash("import lemmata\nlemmata.save('graph', {'edges': [(1, 2)]})"),
  );
  expect(degree.state).toBe("stale");
  expect(degree.reasons).toEqual(["input graph changed since"]);

  const failed = await run(consumer.id);
  expect(failed.ok).toBe(false);
  expect(failed.artifacts?.verified).toEqual([]);
  expect(await readdir(join(root, "artifacts"))).toEqual(
    expect.arrayContaining(["graph.json", "degree.json", "graph"]),
  );
});

it("does not let a card verify its own artifact", async () => {
  const { card, run } = await setup();
  const node = await card("python", {
    title: "self",
    source: "import lemmata\nlemmata.save('x', 1)\nlemmata.verify('x')",
  });

  const done = await run(node.id);
  expect(done.ok).toBe(true);
  expect(done.artifacts?.verified).toEqual([]);
  expect(done.artifacts?.notes?.[0]).toMatch(/cannot verify it/);
});

it("runs a card once per parameter set, in parallel", async () => {
  const { root, card, run } = await setup();
  const node = await card("python", {
    title: "groups",
    source: [
      "import lemmata, os",
      "p = lemmata.params()",
      "assert os.environ['LEMMATA_PARAM_group'] == str(p['group'])",
      "print('group', p['group'], 'squared', p['group'] ** 2)",
      "if p['group'] == 3: raise SystemExit(2)",
    ].join("\n"),
    params: [{ group: 1 }, { group: 2 }, { group: 3 }],
  });

  const done = await run(node.id);
  expect(done.ok).toBe(false);
  expect(done.batch?.map((b) => [b.params, b.ok])).toEqual([
    [{ group: 1 }, true],
    [{ group: 2 }, true],
    [{ group: 3 }, false],
  ]);
  expect(done.batch?.[1]?.tail).toContain("group 2 squared 4");
  expect(done.badge).toMatch(/^Batch 2\/3 passed/);
  expect(done.stats?.peakMemoryMb).toBeGreaterThan(0);

  const logs = await readdir(join(root, ".lemmata", "runs"));
  const log = await readFile(join(root, ".lemmata", "runs", logs[0]!), "utf8");
  expect(log).toContain("run 3/3");
});

it("uses the card's own timeout", async () => {
  const { card, run } = await setup();
  const node = await card("python", {
    title: "sleepy",
    source: "import time\ntime.sleep(5)",
    timeoutMinutes: 0.02,
  });

  const done = await run(node.id);
  expect(done.output.timedOut).toBe(true);
}, 20_000);

it("parses compiler errors into diagnostics", () => {
  const diagnostics = parseCompilerOutput(
    [
      "<card>: In function 'int main()':",
      "<card>:3:5: error: 'foo' was not declared in this scope",
      "    3 |     foo();",
      "      |     ^~~",
      "<card>:1:1: warning: unused",
    ].join("\n"),
  );

  expect(diagnostics.map((d) => [d.line, d.column, d.severity])).toEqual([
    [3, 5, "error"],
    [1, 1, "warning"],
  ]);
  expect(diagnostics[0]!.message).toContain("foo();");
});

it.skipIf(!hasCompiler)(
  "compiles and runs a cpp card, reusing the build, with batches",
  async () => {
    const { root, card, run, db } = await setup();
    const source = [
      "#include <cstdio>",
      "#include <cstdlib>",
      "int main() {",
      '  const char* n = std::getenv("LEMMATA_PARAM_n");',
      "  long long k = n ? std::atoll(n) : 10, s = 0;",
      "  for (long long i = 1; i <= k; ++i) s += i;",
      '  std::printf("sum %lld\\n", s);',
      "}",
    ].join("\n");
    const node = await card("cpp", { title: "Sum", source });

    const first = await run(node.id);
    expect(first.ok).toBe(true);
    expect(first.output.stdout.trim()).toBe("sum 55");
    expect(first.stats?.cpuSeconds).toBeGreaterThanOrEqual(0);
    expect(await readdir(join(root, "cards"))).toEqual([
      `sum-${node.id.toLowerCase()}.cpp`,
    ]);
    expect(await readdir(join(root, ".lemmata", "build"))).toHaveLength(1);

    await updateNode(db, node.id, { params: [{ n: 3 }, { n: 4 }] });
    const batch = await run(node.id);
    expect(batch.batch?.map((b) => b.tail)).toEqual(["sum 6", "sum 10"]);
    expect(await readdir(join(root, ".lemmata", "build"))).toHaveLength(1);

    await updateNode(db, node.id, { source: "int main() { return x; }" });
    const broken = await run(node.id);
    expect(broken.ok).toBe(false);
    expect(broken.badge).toMatch(/compile error/);
    expect(broken.diagnostics?.[0]).toMatchObject({
      line: 1,
      severity: "error",
    });
  },
  60_000,
);

it.skipIf(!hasCompiler)(
  "builds cpp cards against C++ modules, placing module errors on the include line",
  async () => {
    const { root, card, run, db } = await setup();
    const sums = await card("cpp", {
      title: "Sums",
      module: "sums",
      source: "inline long long tri(long long n) { return n * (n + 1) / 2; }",
    });
    await card("cpp", {
      title: "Wrap",
      module: "wrap",
      source:
        '#include "sums.hpp"\ninline long long twice_tri(long long n) { return 2 * tri(n); }',
    });
    const node = await card("cpp", {
      title: "Use",
      source: [
        "#include <cstdio>",
        '#include "wrap.hpp"',
        '#include "sums.hpp"',
        'int main() { std::printf("%lld\\n", twice_tri(4)); }',
      ].join("\n"),
    });

    const first = await run(node.id);
    expect(first.output.stderr).toBe("");
    expect(first.output.stdout.trim()).toBe("20");
    expect((await readdir(join(root, "modules"))).sort()).toEqual([
      "sums.hpp",
      "wrap.hpp",
    ]);

    await updateNode(db, sums.id, {
      source: "inline long long tri(long long n) { return n * n; }",
    });
    expect((await run(node.id)).output.stdout.trim()).toBe("32");
    expect(await readdir(join(root, ".lemmata", "build"))).toHaveLength(2);

    await updateNode(db, sums.id, {
      source: "\ninline long long tri(long long n) { return m; }",
    });
    const broken = await run(node.id);
    expect(broken.ok).toBe(false);
    expect(broken.diagnostics?.[0]).toMatchObject({
      line: 2,
      severity: "error",
    });
    expect(broken.diagnostics?.[0]!.message).toMatch(
      /^\[module sums line 2\] /,
    );
  },
  60_000,
);

it.skipIf(!hasCompiler)(
  "checkpoints cpp runs and shares json and raw artifacts with python cards",
  async () => {
    const { root, card, run, db } = await setup();
    const counter = [
      '#include "lemmata.hpp"',
      "#include <cstdio>",
      "int main() {",
      "  auto state = lemmata::resume(lemmata::Json::object());",
      '  long long i = state.contains("i") ? state.at("i").as_int() : 0;',
      '  state["i"] = i + 1;',
      "  lemmata::checkpoint(state);",
      '  std::printf("i=%lld\\n", i + 1);',
      "}",
    ].join("\n");
    const count = await card("cpp", { title: "Count", source: counter });
    expect((await run(count.id)).checkpoint).toEqual({
      resumed: false,
      saved: 1,
    });
    const again = await run(count.id);
    expect(again.output.stdout.trim()).toBe("i=2");
    expect(again.checkpoint).toEqual({ resumed: true, saved: 1 });
    await updateNode(db, count.id, { source: `${counter}\n` });
    expect((await run(count.id)).output.stdout.trim()).toBe("i=1");

    const producer = await card("python", {
      title: "py data",
      source: [
        "import array, lemmata",
        "lemmata.save('table', {'xs': [1, 2, 3], 'name': 'caf\\u00e9'}, format='json')",
        "lemmata.save('ints', array.array('q', [5, 6, 7]), format='raw')",
        "lemmata.save('opaque', {1, 2})",
      ].join("\n"),
    });
    const cpp = await card("cpp", {
      title: "cpp side",
      source: [
        '#include "lemmata.hpp"',
        "#include <cstdio>",
        "#include <cstdint>",
        "int main() {",
        '  auto t = lemmata::load("table");',
        "  long long s = 0;",
        '  for (auto x : t.at("xs").get<std::vector<long long>>()) s += x;',
        '  auto ints = lemmata::load_vector<std::int64_t>("ints");',
        "  lemmata::Json out;",
        '  out["sum"] = s + ints[2];',
        '  out["name"] = t.at("name");',
        '  lemmata::save("from_cpp", out, "sum of xs");',
        '  lemmata::save_vector("halves", std::vector<double>{0.5, 1.5});',
        '  lemmata::verify("table");',
        '  try { lemmata::load("opaque"); } catch (const std::exception& e) { std::printf("%s\\n", e.what()); }',
        "}",
      ].join("\n"),
    });
    const consumer = await card("python", {
      title: "py reads cpp",
      source: [
        "import lemmata",
        "d = lemmata.load('from_cpp')",
        "h = lemmata.load('halves')",
        "assert d == {'sum': 13, 'name': 'caf\\u00e9'}, d",
        "assert [float(x) for x in h] == [0.5, 1.5] if not isinstance(h, bytes) else len(h) == 16",
        "assert lemmata.info('halves')['dtype'] == 'float64'",
        "print('ok')",
      ].join("\n"),
    });

    expect((await run(producer.id)).ok).toBe(true);
    const side = await run(cpp.id);
    expect(side.ok).toBe(true);
    expect(side.output.stdout).toMatch(/saved by python with pickle/);
    expect(side.artifacts?.saved.map((a) => a.name)).toEqual([
      "from_cpp",
      "halves",
    ]);
    expect(side.artifacts?.loaded.map((a) => a.name)).toEqual([
      "table",
      "ints",
    ]);
    expect(side.artifacts?.verified.map((a) => a.name)).toEqual(["table"]);

    const read = await run(consumer.id);
    expect(read.output.stderr).toBe("");
    expect(read.ok).toBe(true);

    const list = await listArtifacts(projectPaths(root), await lookup(db)());
    const byName = new Map(list.map((a) => [a.name, a]));
    expect(byName.get("table")).toMatchObject({
      format: "json",
      state: "verified",
    });
    expect(byName.get("from_cpp")).toMatchObject({
      format: "json",
      language: "cpp",
      note: "sum of xs",
      state: "unverified",
      inputs: side.artifacts!.loaded,
    });
    expect(byName.get("opaque")?.format).toBe("pickle");

    await updateNode(db, cpp.id, { source: "int main() {}" });
    const after = await listArtifacts(projectPaths(root), await lookup(db)());
    expect(after.find((a) => a.name === "from_cpp")!.state).toBe("stale");
  },
  90_000,
);
