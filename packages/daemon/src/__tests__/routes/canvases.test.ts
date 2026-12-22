import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, vi } from "vitest";
import type { Canvas, CanvasDetail, CanvasEdge, CanvasNode } from "shared";
import type { ArxivClient } from "../../arxiv/arxiv.js";
import { authed, testApp } from "../helpers/app.js";
import { feedArxiv } from "../helpers/arxiv.js";

const send = (method: string, body?: unknown) => ({
  method,
  headers: authed({ "content-type": "application/json" }),
  body: body === undefined ? undefined : JSON.stringify(body),
});

async function setup(arxiv?: ArxivClient) {
  const app = await testApp(
    undefined,
    await mkdtemp(join(tmpdir(), "lemmata-ws-")),
    undefined,
    arxiv,
  );
  const project = await (
    await app.request(
      "/api/projects",
      send("POST", { title: "Collatz", statement: "Every orbit reaches 1." }),
    )
  ).json();
  const [canvas] = (await (
    await app.request(`/api/canvases?projectId=${project.id}`, send("GET"))
  ).json()) as Canvas[];
  const detail = async () =>
    (await (
      await app.request(`/api/canvases/${canvas!.id}`, send("GET"))
    ).json()) as CanvasDetail;
  const goal = (await detail()).nodes[0]!;

  return { app, project, canvas: canvas!, goal, detail };
}

it("stores collapse and expand state in the canvas response and validates input", async () => {
  const { app, goal, detail } = await setup();
  const endpoint = `/api/nodes/${goal.id}/collapsed`;
  for (const collapsed of [true, false]) {
    const response = await app.request(endpoint, send("PATCH", { collapsed }));
    expect(response.status).toBe(200);
    expect((await response.json()).collapsed).toBe(collapsed);
    expect((await detail()).nodes[0]!.collapsed).toBe(collapsed);
  }
  expect(
    (await app.request(endpoint, send("PATCH", { collapsed: "true" }))).status,
  ).toBe(400);
  expect(
    (
      await app.request(
        "/api/nodes/missing/collapsed",
        send("PATCH", { collapsed: true }),
      )
    ).status,
  ).toBe(404);
});

it("lists a project's canvases and returns the detail with a parsed goal", async () => {
  const { goal } = await setup();

  expect(goal.kind).toBe("goal");
  expect(goal.payload).toMatchObject({
    title: "Collatz",
    text: "Every orbit reaches 1.",
    status: "open",
  });
});

it("requires projectId when listing", async () => {
  const app = await testApp();
  const res = await app.request("/api/canvases", send("GET"));

  expect(res.status).toBe(400);
});

it("creates a canvas for a project, 404 for a missing one", async () => {
  const { app, project } = await setup();

  const res = await app.request(
    `/api/projects/${project.id}/canvases`,
    send("POST", { title: "Second" }),
  );
  expect(res.status).toBe(201);
  expect(await res.json()).toMatchObject({ title: "Second" });

  const missing = await app.request(
    "/api/projects/missing/canvases",
    send("POST", {}),
  );
  expect(missing.status).toBe(404);
});

it("adds, updates, moves and deletes a node", async () => {
  const { app, canvas, detail } = await setup();

  const added = await app.request(
    `/api/canvases/${canvas.id}/nodes`,
    send("POST", { kind: "note", x: 10, y: 20, payload: { title: "Idea" } }),
  );
  expect(added.status).toBe(201);
  const node = (await added.json()) as CanvasNode;
  expect(node.payload).toEqual({ title: "Idea" });

  const patched = await app.request(
    `/api/nodes/${node.id}`,
    send("PATCH", { text: "More" }),
  );
  expect(patched.status).toBe(200);
  expect((await patched.json()).payload).toEqual({
    title: "Idea",
    text: "More",
  });

  const moved = await app.request(
    `/api/canvases/${canvas.id}/nodes`,
    send("PATCH", { nodes: [{ id: node.id, x: 100, y: 200, w: 300 }] }),
  );
  expect(moved.status).toBe(200);
  expect((await detail()).nodes[1]).toMatchObject({ x: 100, y: 200, w: 300 });

  const deleted = await app.request(`/api/nodes/${node.id}`, send("DELETE"));
  expect(deleted.status).toBe(200);
  expect((await detail()).nodes).toHaveLength(1);
});

it("allows users to create cards with broken LaTeX", async () => {
  const { app, canvas } = await setup();
  const payload = {
    title: "$\\broken",
    text: "$\\frac{1}{$",
    markdown: "$$unclosed",
  };
  const response = await app.request(
    `/api/canvases/${canvas.id}/nodes`,
    send("POST", { kind: "statement", payload }),
  );
  expect(response.status).toBe(201);
  expect(await response.json()).toMatchObject({ createdBy: "user", payload });
});

it("rejects an unknown node kind", async () => {
  const { app, canvas } = await setup();
  const res = await app.request(
    `/api/canvases/${canvas.id}/nodes`,
    send("POST", { kind: "banana" }),
  );

  expect(res.status).toBe(400);
});

it("answers 409 when deleting the goal node", async () => {
  const { app, goal } = await setup();
  const res = await app.request(`/api/nodes/${goal.id}`, send("DELETE"));

  expect(res.status).toBe(409);
});

it("adds an edge once and deletes it", async () => {
  const { app, canvas, goal, detail } = await setup();
  const node = (await (
    await app.request(
      `/api/canvases/${canvas.id}/nodes`,
      send("POST", { kind: "hypothesis", payload: { title: "H1" } }),
    )
  ).json()) as CanvasNode;
  const body = { fromNode: goal.id, toNode: node.id, kind: "depends-on" };

  const first = await app.request(
    `/api/canvases/${canvas.id}/edges`,
    send("POST", body),
  );
  expect(first.status).toBe(201);
  const edge = (await first.json()) as CanvasEdge;

  const again = (await (
    await app.request(`/api/canvases/${canvas.id}/edges`, send("POST", body))
  ).json()) as CanvasEdge;
  expect(again.id).toBe(edge.id);
  expect((await detail()).edges).toHaveLength(1);

  const deleted = await app.request(`/api/edges/${edge.id}`, send("DELETE"));
  expect(deleted.status).toBe(200);
  expect((await detail()).edges).toHaveLength(0);
});

it("answers 404 for missing canvases, nodes and edges", async () => {
  const { app, goal } = await setup();
  const cases: [string, ReturnType<typeof send>][] = [
    ["/api/canvases/missing", send("GET")],
    ["/api/canvases/missing/nodes", send("POST", { kind: "note" })],
    ["/api/canvases/missing/nodes", send("PATCH", { nodes: [] })],
    [
      "/api/canvases/missing/edges",
      send("POST", { fromNode: goal.id, toNode: goal.id, kind: "used-by" }),
    ],
    ["/api/nodes/missing", send("PATCH", { title: "x" })],
    ["/api/nodes/missing", send("DELETE")],
    ["/api/edges/missing", send("DELETE")],
  ];

  for (const [path, init] of cases) {
    const res = await app.request(path, init);
    expect(res.status, `${init.method} ${path}`).toBe(404);
  }
});

it("runs a python card and clears the run when the source changes", async () => {
  const { app, canvas } = await setup();
  const node = (await (
    await app.request(
      `/api/canvases/${canvas.id}/nodes`,
      send("POST", {
        kind: "python",
        payload: { title: "check", source: "print(6*7)" },
      }),
    )
  ).json()) as CanvasNode;

  const res = await app.request(`/api/nodes/${node.id}/run`, send("POST"));
  expect(res.status).toBe(200);
  expect((await res.json()).payload.run).toMatchObject({
    ok: true,
    output: { stdout: "42\n", exitCode: 0 },
  });

  const edited = await app.request(
    `/api/nodes/${node.id}`,
    send("PATCH", { source: "print(1)" }),
  );
  expect((await edited.json()).payload.run).toBeUndefined();
});

it("stops a running card", async () => {
  const { app, canvas, detail } = await setup();
  const node = (await (
    await app.request(
      `/api/canvases/${canvas.id}/nodes`,
      send("POST", {
        kind: "python",
        payload: { title: "spin", source: "while True:\n    pass" },
      }),
    )
  ).json()) as CanvasNode;
  const stop = () => app.request(`/api/nodes/${node.id}/stop`, send("POST"));
  const current = async () =>
    (await detail()).nodes.find((n) => n.id === node.id)!.payload as {
      runningSince?: number;
    };

  expect(await (await stop()).json()).toEqual({ stopped: 0 });

  const run = app.request(`/api/nodes/${node.id}/run`, send("POST"));
  await vi.waitFor(async () =>
    expect((await current()).runningSince).toBeDefined(),
  );

  expect(await (await stop()).json()).toEqual({ stopped: 1 });
  expect((await current()).runningSince).toBeUndefined();
  expect((await run).status).toBe(200);
  expect(
    (await app.request("/api/nodes/missing/stop", send("POST"))).status,
  ).toBe(404);
});

it("refuses to run a card that is not code", async () => {
  const { app, goal } = await setup();
  const res = await app.request(`/api/nodes/${goal.id}/run`, send("POST"));

  expect(res.status).toBe(400);
});

const TEX =
  "\\documentclass{article}\n\\section{Intro}\nHello.\n\\section{Main}\nWorld.";
const sourceArxiv: ArxivClient = {
  ...feedArxiv,
  fetchSource: async () => ({
    file: { name: "main.tex", data: new TextEncoder().encode(TEX) },
    files: ["main.tex"],
  }),
};

it("adds a paper card by link and fetches its source without the text", async () => {
  const { app, canvas, goal, detail } = await setup(sourceArxiv);
  const added = await app.request(
    `/api/canvases/${canvas.id}/papers`,
    send("POST", { arxivId: "https://arxiv.org/abs/1208.0053v2" }),
  );
  const node = (await added.json()) as CanvasNode;

  expect(added.status).toBe(201);
  expect(node).toMatchObject({
    kind: "arxiv",
    createdBy: "user",
    payload: { arxivId: "1208.0053" },
  });
  expect((await detail()).edges).toEqual([
    expect.objectContaining({ fromNode: goal.id, toNode: node.id }),
  ]);

  const fetched = await app.request(
    `/api/nodes/${node.id}/source`,
    send("POST"),
  );
  const body = (await fetched.json()) as CanvasNode;
  const source = (body.payload as { source?: { sections: unknown[] } }).source;

  expect(fetched.status).toBe(200);
  expect(source?.sections).toEqual([
    { index: 0, title: "Intro" },
    { index: 1, title: "Main" },
  ]);
  expect(JSON.stringify(body)).not.toContain("Hello.");
});

it("refuses a bad or unknown paper and a source for another card", async () => {
  const { app, canvas, goal } = await setup(sourceArxiv);
  const add = (arxivId: string, extra = {}) =>
    app.request(
      `/api/canvases/${canvas.id}/papers`,
      send("POST", { arxivId, ...extra }),
    );

  expect((await add("https://evil.test/x")).status).toBe(400);
  expect((await add("2101.99999")).status).toBe(400);
  expect((await add("1208.0053", { connectFrom: "H9" })).status).toBe(400);
  expect(
    (await app.request(`/api/nodes/${goal.id}/source`, send("POST"))).status,
  ).toBe(400);
  expect(
    (await app.request("/api/nodes/nope/source", send("POST"))).status,
  ).toBe(404);
});

it("branches a card into a new linked canvas", async () => {
  const { app, project, canvas, goal, detail } = await setup();
  const node = (await (
    await app.request(
      `/api/canvases/${canvas.id}/nodes`,
      send("POST", { kind: "hypothesis", payload: { title: "Split me" } }),
    )
  ).json()) as CanvasNode;
  await app.request(
    `/api/canvases/${canvas.id}/edges`,
    send("POST", { fromNode: goal.id, toNode: node.id, kind: "depends-on" }),
  );

  const response = await app.request(
    `/api/nodes/${node.id}/branch`,
    send("POST"),
  );
  expect(response.status).toBe(201);
  const { canvas: created } = await response.json();
  expect(created.parentCanvasId).toBe(canvas.id);
  const source = await detail();
  expect(source.nodes.map((n) => n.kind)).toEqual(["goal", "canvas"]);
  expect(source.nodes[1]!.payload).toMatchObject({ canvasId: created.id });
  expect(source.edges.map((e) => [e.fromNode, e.toNode])).toEqual([
    [goal.id, source.nodes[1]!.id],
  ]);
  const moved = (await (
    await app.request(`/api/canvases/${created.id}`, send("GET"))
  ).json()) as CanvasDetail;
  expect(moved.nodes.map((n) => [n.id, n.kind])).toEqual([[node.id, "goal"]]);

  const list = (await (
    await app.request(`/api/canvases?projectId=${project.id}`, send("GET"))
  ).json()) as Canvas[];
  expect(list).toHaveLength(2);

  expect(
    (await app.request(`/api/nodes/${goal.id}/branch`, send("POST"))).status,
  ).toBe(400);
  expect(
    (await app.request("/api/nodes/missing/branch", send("POST"))).status,
  ).toBe(404);
});

it("stores a python card's packages and refuses anything but PyPI names", async () => {
  const { app, canvas } = await setup();
  const add = (payload: object, kind = "python") =>
    app.request(
      `/api/canvases/${canvas.id}/nodes`,
      send("POST", { kind, payload }),
    );
  const created = await add({ title: "ODE", packages: ["scipy"] });
  expect(created.status).toBe(201);
  const node = (await created.json()) as CanvasNode;
  expect(node.payload).toMatchObject({ packages: ["scipy"] });

  expect((await add({ packages: ["--index-url=x"] })).status).toBe(400);
  expect((await add({ packages: ["scipy"] }, "lean")).status).toBe(400);
  const patched = await app.request(
    `/api/nodes/${node.id}`,
    send("PATCH", { packages: ["git+https://x.test/y"] }),
  );
  expect(patched.status).toBe(400);
  expect((await patched.json()).error).toMatch(/not a PyPI package/);
});

it("archives a user's card, sends it as a stub and restores it whole", async () => {
  const { app, canvas, goal, detail } = await setup();
  const source = "x = 1\n".repeat(200);
  const run = {
    ok: true,
    badge: "Passed",
    runAt: "now",
    output: {
      stdout: "y".repeat(5000),
      stderr: "",
      exitCode: 0,
      timedOut: false,
      durationMs: 1,
    },
  };
  const created = (await (
    await app.request(
      `/api/canvases/${canvas.id}/nodes`,
      send("POST", {
        kind: "python",
        payload: {
          title: "Check",
          text: "t".repeat(900),
          markdown: "Body",
          source,
          run,
        },
      }),
    )
  ).json()) as CanvasNode;
  const archive = (id: string) =>
    app.request(`/api/nodes/${id}/archive`, send("POST"));
  const listed = async () =>
    (await detail()).nodes.find(({ id }) => id === created.id)!
      .payload as Record<string, unknown>;

  expect((await listed()).source).toBe(source);
  expect((await archive(goal.id)).status).toBe(409);
  expect((await archive("missing")).status).toBe(404);
  expect((await archive(created.id)).status).toBe(200);

  const stub = await listed();
  expect(stub.archived).toMatchObject({ at: expect.any(String) });
  expect(String(stub.source).length).toBeLessThan(400);
  expect(stub.text).toBe("t".repeat(900));
  expect(stub).not.toHaveProperty("markdown");
  expect(stub.run).toMatchObject({
    ok: true,
    output: { stdout: "", exitCode: 0 },
  });

  const full = (await (
    await app.request(`/api/nodes/${created.id}`, send("GET"))
  ).json()) as CanvasNode;
  expect(full.payload).toMatchObject({ markdown: "Body", source, run });

  await app.request(
    `/api/canvases/${canvas.id}/restore`,
    send("POST", { ids: [created.id] }),
  );
  expect(await listed()).toMatchObject({ source, run, archived: null });
});
