import { REPO_ROOT } from "../../devRun.js";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { RunEvent } from "runner";
import type { Canvas, ChatEvent, ChatMessage, Project } from "shared";
import { expect, it } from "vitest";
import { interruptRuns, MAX_TURNS, runCount } from "../../chat.js";
import { authed, testApp } from "../helpers/app.js";
import {
  parseSse,
  ScriptedAgent,
  type App,
  type Step,
} from "../helpers/mcp.js";

const json = (method: string, body?: unknown) => ({
  method,
  headers: authed({ "content-type": "application/json" }),
  body: body === undefined ? undefined : JSON.stringify(body),
});

const spend = (input: number): RunEvent => ({
  type: "usage",
  messageId: `m${input}`,
  usage: { input, output: 0, cacheRead: 0, cacheWrite: 0 },
});

const OVER: RunEvent[] = [
  { type: "text", text: "Half way." },
  spend(1_000_001),
];

async function setup(step: Step, devMode = false) {
  const holder = {} as { app: App };
  const agent = new ScriptedAgent(() => holder.app, step);
  holder.app = await testApp(
    undefined,
    await mkdtemp(join(tmpdir(), "lemmata-ws-")),
    () => agent,
    undefined,
    devMode,
  );
  const { app } = holder;
  const project = (await (
    await app.request("/api/projects", json("POST", { title: "P" }))
  ).json()) as Project;
  const [canvas] = (await (
    await app.request(`/api/canvases?projectId=${project.id}`, json("GET"))
  ).json()) as Canvas[];
  const base = `/api/canvases/${canvas!.id}`;
  const post = async (body: unknown) => {
    const res = await app.request(`${base}/chat`, json("POST", body));
    return {
      res,
      events: res.status === 200 ? parseSse(await res.text()) : [],
    };
  };
  const messages = async () =>
    (await (
      await app.request(`${base}/messages`, json("GET"))
    ).json()) as ChatMessage[];

  return { app, agent, base, post, messages };
}

const reply = (events: ChatEvent[]) =>
  (events.at(-1) as Extract<ChatEvent, { type: "done" }>).message!;

it("continues an agent that hit its cap in the same session, once", async () => {
  let runs = 0;
  const { app, agent, base, post, messages } = await setup(async () =>
    ++runs === 1 ? OVER : [spend(900_000), { type: "text", text: "Finished." }],
  );
  await app.request(
    `${base}/agents`,
    json("POST", { role: "referee", model: "fast" }),
  );

  const first = await post({ text: "/referee goal use induction" });
  expect(first.events.at(-1)).toMatchObject({ status: "stopped_budget" });
  const { attemptId } = reply(first.events);
  expect((await messages()).at(-1)!.attemptStatus).toBe("stopped_budget");

  const second = await post({ continueAttemptId: attemptId });
  expect(second.events.at(-1)).toMatchObject({
    status: "done",
    message: { text: "Finished.", attemptStatus: "done" },
  });
  expect(agent.starts[1]).toMatchObject({
    resumeSessionId: "session-1",
    model: { provider: "scripted", id: "fast" },
  });
  expect(agent.starts[1]!.prompt).toContain("reached its token cap");
  expect(agent.starts[1]!.prompt).toContain("use induction");
  expect((await messages()).map((m) => m.role)).toEqual([
    "user",
    "assistant",
    "assistant",
  ]);

  const again = await post({ continueAttemptId: attemptId });
  expect(again.res.status).toBe(409);
  expect(await again.res.json()).toMatchObject({ code: "not_continuable" });
});

it("continues a continued run when it stops again", async () => {
  let runs = 0;
  const { agent, post } = await setup(async () =>
    ++runs < 3 ? OVER : [{ type: "text", text: "Finished." }],
  );
  const first = await post({ text: "look into it" });
  const second = await post({
    continueAttemptId: reply(first.events).attemptId,
  });
  const third = await post({
    continueAttemptId: reply(second.events).attemptId,
  });

  expect(third.events.at(-1)).toMatchObject({ status: "done" });
  expect(agent.starts[2]!.resumeSessionId).toBe("session-1");
  expect(agent.starts[2]!.prompt).toContain("look into it");
});

it("starts again from the canvas when the session is gone", async () => {
  let runs = 0;
  const { agent, post } = await setup(async () =>
    ++runs === 1 ? OVER : [{ type: "text", text: "Fresh." }],
  );
  const first = await post({ text: "look into it" });
  const start = agent.start.bind(agent);
  agent.start = (options) => {
    if (!options.resumeSessionId) {
      return start(options);
    }
    agent.starts.push(options);
    return {
      events: (async function* (): AsyncGenerator<RunEvent> {
        yield { type: "error", message: "No conversation found" };
        yield { type: "done", reason: "error" };
      })(),
      abort: async () => {},
    };
  };

  const { events } = await post({
    continueAttemptId: reply(first.events).attemptId,
  });
  expect(events.map((e) => e.type)).toEqual([
    "user",
    "warning",
    "text",
    "done",
  ]);
  expect(events.at(-1)).toMatchObject({ status: "done" });
  expect(agent.starts[2]!.resumeSessionId).toBeUndefined();
  expect(agent.starts[2]!.prompt).toBe("look into it");
  expect(agent.starts[2]!.systemPromptAddendum).toContain(
    "Canvas at the start of this run",
  );
});

it("refuses to continue finished runs, resets and unknown attempts", async () => {
  let over = false;
  const { post } = await setup(async () =>
    over ? OVER : [{ type: "text", text: "ok" }],
  );
  const done = reply((await post({ text: "hi" })).events).attemptId;
  over = true;
  const reset = reply((await post({ text: "/reset" })).events).attemptId;

  for (const continueAttemptId of [done, reset, "nope"]) {
    const { res } = await post({ continueAttemptId });
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ code: "not_continuable" });
  }
});

it("lifts both limits for an unlimited agent", async () => {
  const { app, agent, base, post } = await setup(async () => OVER);
  const added = (await (
    await app.request(
      `${base}/agents`,
      json("POST", { role: "referee", tokenCap: 5, unlimited: true }),
    )
  ).json()) as { id: string };

  expect((await post({ text: "/referee goal" })).events.at(-1)).toMatchObject({
    status: "done",
  });
  expect(agent.starts[0]!.maxTurns).toBeUndefined();

  await app.request(
    `${base}/agents/${added.id}`,
    json("PATCH", { unlimited: false }),
  );
  expect((await post({ text: "/referee goal" })).events.at(-1)).toMatchObject({
    status: "stopped_budget",
  });
});

it("uses the Assistant's settings for chat and tasks, in the same thread", async () => {
  const { app, agent, base, post, messages } = await setup(async () => OVER);

  expect(
    (await post({ text: "hi", model: "fast" })).events.at(-1),
  ).toMatchObject({ status: "stopped_budget" });
  const added = await app.request(
    `${base}/agents`,
    json("POST", { role: "assistant", model: "deep", unlimited: true }),
  );
  expect(added.status).toBe(201);

  for (const text of ["hi", "/literature goal"]) {
    expect((await post({ text, model: "fast" })).events.at(-1)).toMatchObject({
      status: "done",
    });
  }
  expect(agent.starts.map((s) => [s.model?.id, s.maxTurns])).toEqual([
    ["fast", MAX_TURNS],
    ["deep", undefined],
    ["deep", undefined],
  ]);
  expect(agent.starts[1]!.resumeSessionId).toBe("session-1");
  expect((await messages()).every((m) => m.agentId === null)).toBe(true);
});

it("saves an interrupted run and resumes it", async () => {
  let runs = 0;
  let entered!: () => void;
  let release!: () => void;
  const running = new Promise<void>((resolve) => (entered = resolve));
  const gate = new Promise<void>((resolve) => (release = resolve));
  const { agent, post, messages } = await setup(async () => {
    if (++runs === 1) {
      entered();
      await gate;
      return [];
    }
    return [{ type: "text", text: "Finished." }];
  });
  const first = post({ text: "look into it" });
  await running;
  expect(runCount()).toBe(1);

  const stopped = interruptRuns();
  release();
  await stopped;
  expect(runCount()).toBe(0);
  expect((await first).events.at(-1)).toMatchObject({ status: "interrupted" });
  const { attemptId } = (await messages()).at(-1)!;

  const second = await post({ continueAttemptId: attemptId, automatic: true });
  expect(second.events.at(-1)).toMatchObject({ status: "done" });
  expect(agent.starts[1]).toMatchObject({ resumeSessionId: "session-1" });
  expect(agent.starts[1]!.prompt).toContain("because the app restarted");
});

it("refuses /dev outside yarn dev", async () => {
  const { agent, post } = await setup(async () => []);

  expect((await post({ text: "/dev add a button" })).res.status).toBe(409);
  expect(agent.starts).toHaveLength(0);
});

it("runs a human route only through the user and the Referee", async () => {
  const { app, agent, base, post } = await setup(async () => [
    { type: "text", text: "ok" },
  ]);
  const send = async (method: string, path: string, body: unknown) => {
    const res = await app.request(path, json(method, body));
    return {
      status: res.status,
      body: (await res.json()) as { id: string; error?: string },
    };
  };
  for (const role of ["prover", "referee"]) {
    await send("POST", `${base}/agents`, { role });
  }
  const route = await send("POST", `${base}/nodes`, {
    kind: "route",
    payload: { title: "Mine", label: "A1", status: "open", assignee: "human" },
  });
  const node = `/api/nodes/${route.body.id}`;

  for (const text of ["/prover A1", "/referee A1"]) {
    const { res } = await post({ text });
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ code: "human_route" });
  }
  expect((await send("PATCH", node, { status: "submitted" })).status).toBe(409);
  expect((await send("PATCH", node, { status: "worked" })).status).toBe(409);

  const note = await send("POST", `${base}/nodes`, {
    kind: "note",
    payload: { title: "Answer", markdown: "Because $x$." },
  });
  await send("POST", `${base}/edges`, {
    fromNode: route.body.id,
    toNode: note.body.id,
    kind: "answered-by",
  });
  expect((await send("PATCH", node, { status: "submitted" })).status).toBe(200);
  expect((await post({ text: "/referee A1" })).res.status).toBe(200);
  expect(agent.starts).toHaveLength(1);
  expect(agent.starts[0]!.prompt).toContain("Review the user's answer");
  expect(agent.starts[0]!.systemPromptAddendum).toContain("Because $x$.");
});

it("plans routes without running them, within the limits", async () => {
  const { app, agent, base, post } = await setup(async () => [
    { type: "text", text: "ok" },
  ]);
  const add = (kind: string, payload: object) =>
    app.request(`${base}/nodes`, json("POST", { kind, payload }));
  await app.request(`${base}/agents`, json("POST", { role: "prover" }));
  await add("hypothesis", { title: "Main", label: "H1", status: "open" });

  expect((await post({ text: "/route goal" })).res.status).toBe(409);
  expect((await post({ text: "/route H1" })).res.status).toBe(200);
  expect((await post({ text: "/human-route goal" })).res.status).toBe(200);
  // No second run to record progress: planning is not proving.
  expect(agent.starts).toHaveLength(2);
  expect(agent.starts[0]!.prompt).toContain("Plan one AI route");
  expect(agent.starts[1]!.prompt).toContain("assignee human");

  for (const label of ["A1", "A2", "A3"]) {
    await add("route", {
      title: label,
      label,
      status: "open",
      assignee: "human",
    });
  }
  const { res } = await post({ text: "/human-route H1" });
  expect(res.status).toBe(409);
  expect(await res.json()).toMatchObject({ code: "human_route" });
});

it("lets the Assistant edit the app only under yarn dev, and names the files", async () => {
  const file = join(REPO_ROOT, `zz-app-edit-${process.pid}.txt`);
  const step: Step = async () => {
    await writeFile(file, "x");
    return [
      { type: "tool_use", id: "1", name: "Bash", input: { command: "echo" } },
      { type: "tool_result", id: "1", output: "", isError: false },
      { type: "text", text: "The list now sorts by date." },
    ];
  };
  try {
    const dev = await setup(step, true);
    await dev.post({ text: "sort the list by date" });

    expect(dev.agent.starts[0]!.editable?.dir).toBe(REPO_ROOT);
    expect(dev.agent.starts[0]!.mcpServers).toHaveProperty("lemmata");
    expect(dev.agent.starts[0]!.systemPromptAddendum).toContain(
      "you may edit its source code",
    );
    const reply = (await dev.messages()).at(-1)!.text;
    expect(reply).toContain("The list now sorts by date.");
    expect(reply).toContain("App files changed during this run:");
    expect(reply).toContain(`zz-app-edit-${process.pid}.txt`);
  } finally {
    await rm(file, { force: true });
  }

  const production = await setup(async () => [{ type: "text", text: "ok" }]);
  await production.post({ text: "sort the list by date" });
  expect(production.agent.starts[0]!.editable).toBeUndefined();
  expect(production.agent.starts[0]!.tools).toBeUndefined();
  expect(production.agent.starts[0]!.systemPromptAddendum).not.toContain(
    "App source",
  );
});
