import { MCP_TEXT_LIMIT } from "../../mcp/instructions.js";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/client";
import type { CallToolResult } from "@modelcontextprotocol/client";
import type { AgentAdapter, RunEvent, StartOptions } from "runner";
import type { Canvas, Project } from "shared";
import { expect, it } from "vitest";
import {
  mcpConfigFor,
  registerRun,
  unregisterRun,
} from "../../mcp/registry.js";
import type { ArxivClient } from "../../arxiv/arxiv.js";
import { feedArxiv } from "../helpers/arxiv.js";
import { authed, HOST, testApp } from "../helpers/app.js";
import { hasPillow, STUB_PYPLOT } from "../helpers/matplotlib.js";
import { isCardRunning } from "../../runCard.js";
import { TOOL_META } from "../../mcp/tools/annotations.js";
import { callTool, connectMcp, textOf, type App } from "../helpers/mcp.js";

async function setup(arxiv?: ArxivClient) {
  const app = await testApp(
    undefined,
    await mkdtemp(join(tmpdir(), "lemmata-ws-")),
    undefined,
    arxiv,
  );
  const json = { ...authed({ "content-type": "application/json" }) };
  const project = (await (
    await app.request("/api/projects", {
      method: "POST",
      headers: json,
      body: JSON.stringify({ title: "Collatz", statement: "Orbits reach 1." }),
    })
  ).json()) as Project;
  const [canvas] = (await (
    await app.request(`/api/canvases?projectId=${project.id}`, {
      headers: authed(),
    })
  ).json()) as Canvas[];
  const secret = registerRun({
    canvasId: canvas!.id,
    author: { role: "assistant", agentId: "a1" },
  });

  return { app, canvas: canvas!, secret };
}

const connect = (app: App, options: StartOptions) =>
  connectMcp(() => app, options);
const call = callTool;

class ScriptedTools implements AgentAdapter {
  readonly name = "scripted-tools";
  readonly models = [];

  constructor(
    private readonly app: App,
    private readonly script: (client: Client) => Promise<CallToolResult[]>,
  ) {}

  start(options: StartOptions) {
    const { app, script } = this;

    async function* events(): AsyncGenerator<RunEvent> {
      const client = await connect(app, options);
      for (const result of await script(client)) {
        yield result.isError
          ? { type: "error", message: textOf(result) }
          : { type: "text", text: textOf(result) };
      }
      yield { type: "done", reason: "completed" };
    }

    return { events: events(), abort: async () => {} };
  }
}

it("lists tools for a live secret", async () => {
  const { app, secret } = await setup();
  const client = await connect(app, {
    cwd: "/tmp",
    prompt: "",
    mcpServers: mcpConfigFor(secret, 4317),
  });
  const { tools } = await client.listTools();

  expect(client.getInstructions()).toContain("get_card");
  // Claude Code cuts longer ones, so agents would never see the rest.
  expect(client.getInstructions()!.length).toBeLessThanOrEqual(MCP_TEXT_LIMIT);
  expect(
    tools
      .filter((t) => (t.description?.length ?? 0) > MCP_TEXT_LIMIT)
      .map((t) => t.name),
  ).toEqual([]);
  expect(tools.map((t) => t.name).sort()).toEqual([
    "add_paper",
    "add_repository",
    "archive_cards",
    "check_cpp",
    "check_lean",
    "check_python",
    "connect_cards",
    "create_cards",
    "disconnect_cards",
    "edit_card",
    "get_canvas_index",
    "get_card",
    "get_module_declaration",
    "get_module_index",
    "list_artifacts",
    "read_canvas",
    "read_paper",
    "read_repository",
    "record_literature",
    "remember",
    "resolve_note",
    "run_card",
    "search_card_history",
    "search_cards",
    "search_lean",
    "search_literature",
    "search_project_cards",
    "search_python",
    "search_repository",
    "stop_card",
    "update_card",
    "update_progress",
    "wait_card",
  ]);
});

it("gives every tool a title and behaviour hints", async () => {
  const { app, secret } = await setup();
  const client = await connect(app, {
    cwd: "/tmp",
    prompt: "",
    mcpServers: mcpConfigFor(secret, 4317),
  });
  const { tools } = await client.listTools();
  const preprint = Object.keys(TOOL_META).filter((t) => t.endsWith("preprint"));

  expect(preprint).toHaveLength(4);
  expect([...tools.map((t) => t.name), ...preprint].sort()).toEqual(
    Object.keys(TOOL_META).sort(),
  );
  for (const tool of tools) {
    const hints = tool.annotations ?? {};

    expect(tool.title, tool.name).toBeTruthy();
    expect(typeof hints.readOnlyHint, tool.name).toBe("boolean");
    expect(typeof hints.openWorldHint, tool.name).toBe("boolean");
    if (!hints.readOnlyHint) {
      expect(typeof hints.destructiveHint, tool.name).toBe("boolean");
    }
  }
  const byName = new Map(tools.map((t) => [t.name, t.annotations]));
  expect(byName.get("read_canvas")?.readOnlyHint).toBe(true);
  expect(byName.get("archive_cards")?.destructiveHint).toBe(true);
  expect(byName.get("search_literature")?.openWorldHint).toBe(true);
});

it("search_project_cards finds cards on every canvas of the project", async () => {
  const { app, canvas, secret } = await setup();
  const client = await connect(app, {
    cwd: "/tmp",
    prompt: "",
    mcpServers: mcpConfigFor(secret, 4317),
  });
  const other = (await (
    await app.request(`/api/projects/${canvas.projectId}/canvases`, {
      method: "POST",
      headers: authed({ "content-type": "application/json" }),
      body: JSON.stringify({ title: "Branch" }),
    })
  ).json()) as Canvas;
  await app.request(`/api/canvases/${other.id}/nodes`, {
    method: "POST",
    headers: authed({ "content-type": "application/json" }),
    body: JSON.stringify({
      kind: "note",
      payload: { title: "Elsewhere lemma" },
    }),
  });
  await call(client, "create_cards", {
    cards: [{ kind: "note", title: "Here lemma", text: "x" }],
  });

  const own = await call(client, "search_cards", { query: "lemma" });
  expect(JSON.parse(textOf(own)).total).toBe(1);
  const result = await call(client, "search_project_cards", {
    query: "lemma",
  });
  expect(result.isError).toBeFalsy();
  const found = JSON.parse(textOf(result));
  expect(found.total).toBe(2);
  expect(
    found.cards.map((c: { canvasId: string }) => c.canvasId).sort(),
  ).toEqual([canvas.id, other.id].sort());
});

it("indexes all canvas cards by type and reports LaTeX errors to agents", async () => {
  const { app, secret } = await setup();
  const client = await connect(app, {
    cwd: "/tmp",
    prompt: "",
    mcpServers: mcpConfigFor(secret, 4317),
  });
  const broken = await call(client, "create_cards", {
    cards: [{ kind: "statement", title: "Broken", text: "$\\frac{1}{$" }],
  });
  expect(broken.isError).toBe(true);
  expect(textOf(broken)).toContain("Invalid LaTeX in text");
  expect(textOf(broken)).toContain("retry the call");

  for (let start = 0; start < 55; start += 8) {
    const result = await call(client, "create_cards", {
      cards: Array.from({ length: Math.min(8, 55 - start) }, (_, i) => ({
        kind: "note",
        title: `Note ${start + i}`,
        markdown: "Private body",
      })),
    });
    expect(result.isError).toBeFalsy();
  }
  await call(client, "create_cards", {
    cards: [{ kind: "hypothesis", title: "Claim", text: "$x^2$" }],
  });
  const archived = await call(client, "archive_cards", {
    ids: ["Note 0"],
    reason: "superseded",
  });
  expect(archived.isError).toBeFalsy();
  expect(textOf(archived)).toContain("Archived 1 card");
  const index = async (args: Record<string, unknown> = {}) => {
    const result = await call(client, "get_canvas_index", args);
    expect(result.isError).toBeFalsy();
    return JSON.parse(textOf(result));
  };
  const notes = await index({ kind: "note" });
  expect(notes.total).toBe(54);
  expect(notes.cards).toHaveLength(54);
  expect(JSON.stringify(notes)).not.toContain("Private body");
  expect(await index({ kind: "lean" })).toEqual({ total: 0, cards: [] });
  const hypotheses = await index({ kind: "hypothesis" });
  expect(hypotheses.cards).toEqual([
    expect.objectContaining({
      kind: "hypothesis",
      title: "Claim",
      label: "H1",
      status: "open",
    }),
  ]);
  expect((await index()).total).toBe(56);
  const allNotes = await index({ kind: "note", includeArchived: true });
  expect(allNotes.total).toBe(55);
  expect(
    allNotes.cards.find((card: { archived?: boolean }) => card.archived),
  ).toMatchObject({ title: "Note 0" });
  expect(
    (await call(client, "get_canvas_index", { kind: "banana" })).isError,
  ).toBe(true);

  await app.request("/api/projects", {
    method: "POST",
    headers: authed({ "content-type": "application/json" }),
    body: JSON.stringify({ title: "Other canvas", statement: "Other goal" }),
  });
  expect((await index()).total).toBe(56);
});

it("indexes module cards, reads one declaration, and runs cards that import them", async () => {
  const { app, secret } = await setup();
  const client = await connect(app, {
    cwd: "/tmp",
    prompt: "",
    mcpServers: mcpConfigFor(secret, 4317),
  });
  const json = (result: CallToolResult) => JSON.parse(textOf(result));

  expect(json(await call(client, "get_module_index", {})).total).toBe(0);
  const created = await call(client, "create_cards", {
    cards: [
      {
        kind: "python",
        title: "Arithmetic",
        module: "arith",
        source:
          "def double(n):\n    return 2 * n\n\ndef other():\n    return 0\n\nif __name__ == '__main__':\n    print('demo')",
      },
      {
        kind: "lean",
        title: "Doubling",
        module: "Arith.Double",
        source: "def double (n : Nat) := n + n",
      },
      {
        kind: "python",
        title: "uses arith",
        source: "from arith import double\nprint(double(21))",
      },
    ],
  });
  expect(created.isError).toBeFalsy();

  const index = json(await call(client, "get_module_index", { limit: 1 }));
  expect(index.modules.map((m: { module: string }) => m.module).sort()).toEqual(
    ["Arith.Double", "arith"],
  );
  expect(index.total).toBe(3);
  expect(index.nextOffset).toBe(1);
  expect(index.entries[0]).not.toHaveProperty("source");
  expect(
    json(await call(client, "get_module_index", { offset: 1 })).modules,
  ).toBeUndefined();
  expect(
    json(
      await call(client, "get_module_index", {
        language: "lean",
        query: "double",
      }),
    ).total,
  ).toBe(1);

  expect(
    (await call(client, "get_module_declaration", { name: "double" })).isError,
  ).toBe(true);
  const definition = json(
    await call(client, "get_module_declaration", {
      name: "double",
      module: "arith",
    }),
  );
  expect(definition.source).toBe("def double(n):\n    return 2 * n");
  expect(
    (await call(client, "get_module_declaration", { name: "absent" })).isError,
  ).toBe(true);

  const run = textOf(await call(client, "run_card", { id: "uses arith" }));
  expect(run).toContain("stdout:\n42");
  expect(run).not.toContain("demo");

  const draft = textOf(
    await call(client, "check_python", {
      source: "from arith import double\nprint(double(21))",
      modules: [{ name: "arith", source: "def double(n):\n    return 3 * n" }],
    }),
  );
  expect(draft).toContain("63");

  const clash = await call(client, "create_cards", {
    cards: [{ kind: "python", title: "Again", module: "arith", source: "" }],
  });
  expect(clash.isError).toBe(true);
  expect(textOf(clash)).toMatch(/already exists in this project/);
});

it("adds a checked source as a card when the run matches addCard.when", async () => {
  const { app, secret } = await setup();
  const client = await connect(app, {
    cwd: "/tmp",
    prompt: "",
    mcpServers: mcpConfigFor(secret, 4317),
  });

  const skipped = textOf(
    await call(client, "check_python", {
      source: "raise SystemExit(1)",
      addCard: { when: "passed", title: "Never saved" },
    }),
  );
  expect(skipped).toContain("no card was added (when: passed)");
  expect((await call(client, "get_card", { id: "Never saved" })).isError).toBe(
    true,
  );

  const added = textOf(
    await call(client, "check_python", {
      source: "print(6 * 7)",
      addCard: { title: "Product", text: "Prints `6 * 7`." },
    }),
  );
  expect(added).toContain("stdout:\n42");
  expect(added).toMatch(/added python card \[[^\]]+\] "Product"/);

  const card = textOf(
    await call(client, "get_card", { id: "Product", field: "output" }),
  );
  expect(card).toContain("42");

  const plotted = await call(client, "check_python", {
    source: `${STUB_PYPLOT}\nplt._plot(1, title="Curve")`,
    addCard: { title: "Plot" },
  });
  expect(textOf(plotted)).toMatch(/added python card/);
  expect(plotted.content.filter((c) => c.type === "image")).toHaveLength(1);

  await call(client, "create_cards", {
    cards: [{ kind: "python", title: "Placeholder", source: "" }],
  });
  const filled = textOf(
    await call(client, "check_python", {
      source: "print('filled')",
      addCard: { card: "Placeholder" },
    }),
  );
  expect(filled).toMatch(/saved the source and this result on python card/);
  expect(
    textOf(
      await call(client, "get_card", { id: "Placeholder", field: "source" }),
    ),
  ).toContain("print('filled')");
  expect(
    textOf(
      await call(client, "get_card", { id: "Placeholder", field: "output" }),
    ),
  ).toContain("filled");

  const wrongKind = await call(client, "check_python", {
    source: "print(1)",
    addCard: { card: "goal" },
  });
  expect(wrongKind.isError).toBe(true);
  expect(textOf(wrongKind)).toMatch(/must be a python card/);

  const untitled = await call(client, "check_python", {
    source: "print(1)",
    addCard: {},
  });
  expect(untitled.isError).toBe(true);

  const withDrafts = await call(client, "check_python", {
    source: "print(1)",
    modules: [{ name: "m", source: "" }],
    addCard: { title: "Drafty" },
  });
  expect(withDrafts.isError).toBe(true);
  expect(textOf(withDrafts)).toMatch(/draft modules/);
});

it("lets agents list a python card's packages", async () => {
  const { app, secret } = await setup();
  const client = await connect(app, {
    cwd: "/tmp",
    prompt: "",
    mcpServers: mcpConfigFor(secret, 4317),
  });
  const create = (card: object) =>
    call(client, "create_cards", { cards: [{ title: "ODE", ...card }] });
  const read = async () =>
    textOf(await call(client, "get_card", { id: "ODE" }));

  await create({ kind: "python", source: "", packages: ["scipy>=1.10"] });
  expect(await read()).toContain("packages: scipy>=1.10");
  await call(client, "update_card", { id: "ODE", packages: [] });
  expect(await read()).not.toContain("packages:");

  expect((await create({ kind: "lean", packages: ["scipy"] })).isError).toBe(
    true,
  );
  expect((await create({ kind: "python", packages: ["./x"] })).isError).toBe(
    true,
  );
});

it("answers a repeated, unchanged get_card with a short notice", async () => {
  const { app, secret } = await setup();
  const client = await connect(app, {
    cwd: "/tmp",
    prompt: "",
    mcpServers: mcpConfigFor(secret, 4317),
  });
  await call(client, "create_cards", {
    cards: [{ kind: "hypothesis", title: "Orbits shrink", markdown: "Body" }],
  });
  const read = async (args: object = {}) =>
    textOf(await call(client, "get_card", { id: "H1", ...args }));

  expect(await read()).toContain("markdown: Body");
  expect(await read()).toMatch(/H1 "Orbits shrink" is unchanged since/);
  expect(await read({ refresh: true })).toContain("markdown: Body");
  await call(client, "update_card", { id: "H1", markdown: "New body" });
  expect(await read()).toContain("markdown: New body");
});

it("answers 401 without a secret or after the run ends", async () => {
  const { app, secret } = await setup();
  const post = (auth?: string) =>
    app.request("/mcp", {
      method: "POST",
      headers: {
        host: HOST,
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
        ...(auth && { authorization: `Bearer ${auth}` }),
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
    });

  expect((await post()).status).toBe(401);
  unregisterRun(secret);
  expect((await post(secret)).status).toBe(401);
});

it("searches cards with compact pages, content matches and archive filtering", async () => {
  const { app, secret } = await setup();
  const client = await connect(app, {
    cwd: "/tmp",
    prompt: "",
    mcpServers: mcpConfigFor(secret, 4317),
  });
  const long = "x".repeat(10_000);
  const created = await call(client, "create_cards", {
    cards: [
      {
        kind: "hypothesis",
        title: "Parity route",
        markdown: `${long} HiddenLemma ${long}`,
      },
      {
        kind: "python",
        title: "Parity check",
        source: `${long} modular_check ${long}`,
      },
      { kind: "note", title: "Old parity route", text: "Archived detail" },
    ],
  });
  expect(created.isError).toBeFalsy();
  const archived = await call(client, "archive_cards", {
    ids: ["Old parity route"],
    reason: "superseded",
  });
  expect(archived.isError).toBeFalsy();

  const search = async (args: Record<string, unknown> = {}) => {
    const result = await call(client, "search_cards", args);
    expect(result.isError).toBeFalsy();
    return JSON.parse(textOf(result));
  };
  const index = await search();
  expect(index.total).toBe(3);
  expect(index.nextOffset).toBeNull();
  expect(
    index.cards.find((card: { label?: string }) => card.label === "H1"),
  ).toMatchObject({
    title: "Parity route",
    kind: "hypothesis",
    status: "open",
  });
  expect(JSON.stringify(index)).not.toContain("HiddenLemma");
  expect(JSON.stringify(index).length).toBeLessThan(1_000);

  const first = await search({ query: "  PARITY  ", limit: 1 });
  expect(first.total).toBe(2);
  expect(first.cards).toHaveLength(1);
  expect(first.nextOffset).toBe(1);
  const second = await search({
    query: "parity",
    limit: 1,
    offset: first.nextOffset,
  });
  expect(second.cards).toHaveLength(1);
  expect(second.cards[0].id).not.toBe(first.cards[0].id);
  expect(second.nextOffset).toBeNull();
  expect((await search({ query: "H1" })).cards[0].label).toBe("H1");
  expect((await search({ query: first.cards[0].id })).cards[0].id).toBe(
    first.cards[0].id,
  );

  const body = await search({ query: "hiddenlemma" });
  expect(body.cards).toHaveLength(1);
  expect(body.cards[0].snippet).toContain("HiddenLemma");
  expect(body.cards[0].snippet.length).toBeLessThan(220);
  const code = await search({ query: "MODULAR_CHECK", kind: "python" });
  expect(code.cards[0].snippet).toContain("modular_check");
  expect((await search({ query: "modular_check", kind: "note" })).total).toBe(
    0,
  );
  expect(await search({ query: "no such card" })).toEqual({
    total: 0,
    cards: [],
    nextOffset: null,
  });
  expect((await search({ offset: 100 })).cards).toEqual([]);
  const all = await search({ query: "parity", includeArchived: true });
  expect(all.total).toBe(3);
  expect(
    all.cards.find((card: { archived?: boolean }) => card.archived),
  ).toMatchObject({ title: "Old parity route", archived: true });

  await app.request("/api/projects", {
    method: "POST",
    headers: authed({ "content-type": "application/json" }),
    body: JSON.stringify({
      title: "Other parity project",
      statement: "HiddenLemma",
    }),
  });
  expect((await search()).total).toBe(3);
  const id = body.cards[0].id;
  const full = textOf(await call(client, "get_card", { id }));
  expect(full).toContain(`${long} HiddenLemma `);
  expect(full).toContain(
    `more chars; get_card ${id} with field "markdown" and offset 20000 reads on`,
  );
  const page = (offset: number) =>
    call(client, "get_card", { id, field: "markdown", offset });
  const pages = [textOf(await page(0)), textOf(await page(20_000))];
  expect(pages[0]).toContain(`chars 0-20000 of ${long.length * 2 + 13}`);
  expect(pages[1]).toMatch(/x{13}\n\[end\]$/);
  expect(pages.map((p) => p.split("\n").slice(1, -1).join("\n")).join("")).toBe(
    `${long} HiddenLemma ${long}`,
  );
  for (const args of [{ limit: 51 }, { limit: 0 }, { offset: -1 }]) {
    expect((await call(client, "search_cards", args)).isError).toBe(true);
  }
});

it("lets an agent create, run and settle a hypothesis, then nudges", async () => {
  const { app, secret } = await setup();
  const agent = new ScriptedTools(app, async (client) => [
    await call(client, "create_cards", {
      cards: [
        { kind: "hypothesis", title: "Small cases hold" },
        {
          kind: "python",
          title: "check small cases",
          source: "print(all(n > 0 for n in range(1, 10)))",
          connectFrom: "H1",
        },
      ],
    }),
    await call(client, "update_card", { id: "H1", status: "supported" }),
    await call(client, "run_card", { id: "check small cases" }),
    await call(client, "update_card", { id: "H1", status: "supported" }),
    await call(client, "read_canvas", {}),
  ]);
  const events: RunEvent[] = [];

  for await (const event of agent.start({
    cwd: "/tmp",
    prompt: "go",
    mcpServers: mcpConfigFor(secret, 4317),
  }).events) {
    events.push(event);
  }

  const [created, gated, ran, settled, canvas] = events;
  expect(created).toMatchObject({ type: "text" });
  expect(gated).toMatchObject({
    type: "error",
    message: expect.stringContaining("Run them with run_card first"),
  });
  expect(ran).toMatchObject({
    type: "text",
    text: expect.stringContaining("True"),
  });
  expect(settled).toMatchObject({
    type: "text",
    text: expect.stringContaining(
      'update_card({ id: "goal", status: "proved" })',
    ),
  });
  expect(canvas).toMatchObject({
    type: "text",
    text: expect.stringContaining("status: Supported"),
  });
});

it("returns invalid arguments as isError text", async () => {
  const { app, secret } = await setup();
  const client = await connect(app, {
    cwd: "/tmp",
    prompt: "",
    mcpServers: mcpConfigFor(secret, 4317),
  });

  const bad = await call(client, "create_cards", { cards: "nope" });
  const unknown = await call(client, "get_card", { id: "H9" });

  expect(bad.isError).toBe(true);
  expect(textOf(bad)).toMatch(/cards/);
  expect(unknown.isError).toBe(true);
  expect(textOf(unknown)).toContain('No card matches "H9"');
});

it.skipIf(!hasPillow)(
  "returns figures from run_card as images, 3D ones from four angles",
  async () => {
    const { app, secret } = await setup();
    const client = await connect(app, {
      cwd: "/tmp",
      prompt: "",
      mcpServers: mcpConfigFor(secret, 4317),
    });

    await call(client, "create_cards", {
      cards: [
        {
          kind: "python",
          title: "plots",
          source: `${STUB_PYPLOT}\nplt._plot(1, title="Curve")\nplt._plot(2, "3d", "Saddle")`,
        },
      ],
    });
    const result = await call(client, "run_card", { id: "plots" });
    const [message, ...images] = result.content;

    expect(result.isError).toBeFalsy();
    expect(message).toMatchObject({ type: "text" });
    expect(textOf(result)).toContain('fig-1.png "Curve"');
    expect(textOf(result)).toContain(
      'fig-2.png "Saddle" (3D, 4 angles attached)',
    );
    expect(images).toHaveLength(2);
    expect(
      images.every((i) => i.type === "image" && i.mimeType === "image/png"),
    ).toBe(true);
    expect(images[1]).not.toEqual(images[0]);
  },
);

it("stop_card ends a running card and run_card returns what it printed", async () => {
  const { app, secret } = await setup();
  const client = await connect(app, {
    cwd: "/tmp",
    prompt: "",
    mcpServers: mcpConfigFor(secret, 4317),
  });
  const created = await call(client, "create_cards", {
    cards: [
      {
        kind: "python",
        title: "spin",
        source:
          "import time\nprint('started')\ndef spin():\n    while True:\n        time.sleep(0.05)\nspin()",
      },
    ],
  });
  const id = textOf(created).match(/\[(\w+)\]/)![1]!;

  expect(textOf(await call(client, "stop_card", { id }))).toContain(
    "is not running",
  );

  const running = call(client, "run_card", { id });
  for (let i = 0; i < 200 && !isCardRunning(id); i++) {
    await new Promise((done) => setTimeout(done, 25));
  }
  await new Promise((done) => setTimeout(done, 500));
  const stopped = await call(client, "stop_card", { id });
  const result = await running;

  expect(textOf(stopped)).toContain(`Stopped [${id}]`);
  expect(textOf(result)).toContain("Result: Stopped");
  expect(textOf(result)).toContain("started");
  expect(textOf(result)).toContain("in spin");
  expect(textOf(result)).toContain("The run was stopped");
  expect(isCardRunning(id)).toBe(false);
  expect(textOf(await call(client, "stop_card", { id: "goal" }))).toContain(
    "cannot be run",
  );
});

it("runs a card in the background, waits for it, and lists its artifacts", async () => {
  const { app, secret } = await setup();
  const client = await connect(app, {
    cwd: "/tmp",
    prompt: "",
    mcpServers: mcpConfigFor(secret, 4317),
  });
  const created = await call(client, "create_cards", {
    cards: [
      {
        kind: "python",
        title: "slow table",
        source: [
          "import lemmata, time",
          "print('building', lemmata.params(), flush=True)",
          "time.sleep(1)",
          "lemmata.save('table-%d' % lemmata.params()['k'], list(range(5)))",
        ].join("\n"),
      },
    ],
  });
  const id = textOf(created).match(/\[(\w+)\]/)![1]!;

  const started = textOf(
    await call(client, "run_card", {
      id,
      background: true,
      timeout_minutes: 30,
      params: [{ k: 1 }, { k: 2 }],
    }),
  );
  expect(started).toContain("in the background");

  const early = textOf(await call(client, "wait_card", { id, minutes: 0.005 }));
  expect(early).toContain("Still running");

  const done = textOf(await call(client, "wait_card", { id }));
  expect(done).toContain("Result: Batch 2/2 passed");
  expect(done).toContain("artifacts: saved table-1");
  expect(done).toMatch(/resources: peak memory/);

  const card = textOf(await call(client, "get_card", { id }));
  expect(card).toContain("timeout: 30 min");
  expect(card).toContain("batch: 2 parameter sets");

  const artifacts = textOf(await call(client, "list_artifacts", {}));
  expect(artifacts).toContain("table-1 · unverified");
  expect(artifacts).toContain("table-2 · unverified");

  const single = textOf(await call(client, "run_card", { id, params: [] }));
  expect(single).toContain("Result: Exit 1");
  expect(single).toContain("KeyError");
});

const PAPER_TEX = [
  "\\documentclass{article}",
  "\\begin{document}",
  "\\section{Introduction}",
  "We study ordinary lines.",
  "\\section{Main result}",
  "\\begin{theorem}[Green--Tao]",
  "Few ordinary lines force a near-pencil.",
  "\\end{theorem}",
  "x".repeat(8_000),
  "\\end{document}",
].join("\n");

it("adds a paper and reads it by contents, section and query", async () => {
  const arxiv: ArxivClient = {
    ...feedArxiv,
    fetchSource: async () => ({
      file: { name: "main.tex", data: new TextEncoder().encode(PAPER_TEX) },
      files: ["main.tex"],
    }),
  };
  const { app, secret } = await setup(arxiv);
  const client = await connect(app, {
    cwd: "/tmp",
    prompt: "",
    mcpServers: mcpConfigFor(secret, 4317),
  });

  const added = await call(client, "add_paper", { id: "arXiv:1208.0053" });
  const id = /\[([^\]]+)\]/.exec(textOf(added))![1]!;

  const contents = textOf(await call(client, "read_paper", { card: id }));
  expect(contents).toContain("Abstract:");
  expect(contents).toContain("1. Main result");
  expect(contents).not.toContain("We study ordinary lines.");

  const section = textOf(
    await call(client, "read_paper", { card: id, section: "theorem" }),
  );
  expect(section).toContain("Few ordinary lines force");
  expect(section).toMatch(/\.\.\. \[\d+ more chars\]$/);

  const found = textOf(
    await call(client, "read_paper", { card: id, query: "ORDINARY lines" }),
  );
  expect(found).toContain("1 passage(s)");
  expect(found).toContain("near-pencil");
  expect(found).toContain("[0. Introduction]");

  const canvas = textOf(await call(client, "read_canvas", {}));
  expect(canvas).not.toContain("We study ordinary lines.");
});

it("refuses read_paper on a card that is not a paper", async () => {
  const { app, secret } = await setup();
  const client = await connect(app, {
    cwd: "/tmp",
    prompt: "",
    mcpServers: mcpConfigFor(secret, 4317),
  });
  const result = await call(client, "read_paper", { card: "goal" });

  expect(result.isError).toBe(true);
  expect(textOf(result)).toContain("not a paper");
});

it("tells agents when updating or linking a card restored it from the archive", async () => {
  const { app, secret } = await setup();
  const client = await connect(app, {
    cwd: "/tmp",
    prompt: "",
    mcpServers: mcpConfigFor(secret, 4317),
  });
  await call(client, "create_cards", {
    cards: [
      { kind: "note", title: "Old note" },
      { kind: "note", title: "Older note" },
      { kind: "hypothesis", title: "Claim" },
    ],
  });
  await call(client, "archive_cards", {
    ids: ["Old note", "Older note"],
    reason: "superseded",
  });

  const linked = await call(client, "connect_cards", {
    from: "H1",
    to: "Old note",
    kind: "depends-on",
  });
  expect(textOf(linked)).toContain('Restored "Old note" from the archive');

  const updated = await call(client, "update_card", {
    id: "Older note",
    markdown: "still relevant",
  });
  expect(textOf(updated)).toContain("restored and visible again");
  const again = await call(client, "update_card", {
    id: "Older note",
    markdown: "still relevant, twice",
  });
  expect(textOf(again)).not.toContain("restored");
});

it("disconnect_cards removes links between two cards", async () => {
  const { app, secret } = await setup();
  const client = await connect(app, {
    cwd: "/tmp",
    prompt: "",
    mcpServers: mcpConfigFor(secret, 4317),
  });
  await call(client, "create_cards", {
    cards: [
      { kind: "hypothesis", title: "Claim" },
      { kind: "note", title: "Stale note" },
    ],
  });
  await call(client, "connect_cards", {
    from: "H1",
    to: "Stale note",
    kind: "depends-on",
  });

  const wrongKind = await call(client, "disconnect_cards", {
    from: "H1",
    to: "Stale note",
    kind: "tested-by",
    reason: "wrong",
  });
  expect(wrongKind.isError).toBe(true);

  const removed = await call(client, "disconnect_cards", {
    from: "Stale note",
    to: "H1",
    reason: "no longer relevant",
  });
  expect(textOf(removed)).toContain("Removed 1 link (depends-on)");
  expect(textOf(await call(client, "get_card", { id: "H1" }))).not.toContain(
    "Stale note",
  );
});

it("updates one markdown section without resending the card", async () => {
  const { app, secret } = await setup();
  const client = await connect(app, {
    cwd: "/tmp",
    prompt: "",
    mcpServers: mcpConfigFor(secret, 4317),
  });
  await call(client, "create_cards", {
    cards: [
      {
        kind: "hypothesis",
        title: "Claim",
        markdown: "Long argument.\n\n## Progress\nold",
      },
    ],
  });

  const updated = await call(client, "update_card", {
    id: "H1",
    section: { heading: "Progress", content: "**Next** step two" },
  });
  expect(updated.isError).toBeFalsy();
  expect(textOf(await call(client, "get_card", { id: "H1" }))).toContain(
    "Long argument.\n\n## Progress\n\n**Next** step two",
  );
  const both = await call(client, "update_card", {
    id: "H1",
    markdown: "x",
    section: { heading: "Progress", content: "y" },
  });
  expect(both.isError).toBe(true);
});

it.each([
  ["auto", "2026-07-28"],
  ["legacy", "2025-11-25"],
] as const)("serves %s clients over protocol %s", async (mode, version) => {
  const { app, secret } = await setup();
  const client = await connectMcp(
    () => app,
    { mcpServers: mcpConfigFor(secret, 4317) } as unknown as StartOptions,
    mode,
  );

  expect(client.getNegotiatedProtocolVersion()).toBe(version);
  expect((await client.listTools()).tools.length).toBeGreaterThan(20);
  expect(textOf(await call(client, "read_canvas", {}))).toContain("Collatz");
});

it("answers Claude Code's server/discover probe", async () => {
  const { app, secret } = await setup();
  const res = await app.request("/mcp", {
    method: "POST",
    headers: {
      host: HOST,
      authorization: `Bearer ${secret}`,
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
      "mcp-protocol-version": "2026-07-28",
      "mcp-method": "server/discover",
    },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: "server-discover-probe-1",
      method: "server/discover",
      params: {
        _meta: {
          "io.modelcontextprotocol/protocolVersion": "2026-07-28",
          "io.modelcontextprotocol/clientInfo": {
            name: "claude-code",
            version: "2.1.358",
          },
          "io.modelcontextprotocol/clientCapabilities": {},
        },
      },
    }),
  });

  expect(res.status).toBe(200);
  expect(await res.json()).toMatchObject({
    result: { supportedVersions: expect.arrayContaining(["2026-07-28"]) },
  });
});
