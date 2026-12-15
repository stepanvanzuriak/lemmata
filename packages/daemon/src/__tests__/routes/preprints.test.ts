import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Canvas, CanvasDetail, Project } from "shared";
import { expect, it } from "vitest";
import { UNFINISHED_NUDGE } from "../../chat.js";
import { authed, testApp } from "../helpers/app.js";
import {
  callTool,
  parseSse,
  ScriptedAgent,
  textOf,
  type App,
  type Step,
} from "../helpers/mcp.js";

const json = (method: string, body?: unknown) => ({
  method,
  headers: authed({ "content-type": "application/json" }),
  body: body === undefined ? undefined : JSON.stringify(body),
});

async function setup(step: Step) {
  const holder = {} as { app: App };
  const agent = new ScriptedAgent(() => holder.app, step);
  holder.app = await testApp(
    undefined,
    await mkdtemp(join(tmpdir(), "lemmata-ws-")),
    () => agent,
  );
  const { app } = holder;
  const project = (await (
    await app.request(
      "/api/projects",
      json("POST", { title: "Orchard", statement: "Few rich lines." }),
    )
  ).json()) as Project;
  const [canvas] = (await (
    await app.request(`/api/canvases?projectId=${project.id}`, json("GET"))
  ).json()) as Canvas[];
  const base = `/api/canvases/${canvas!.id}`;
  const chat = async (text: string) =>
    parseSse(
      await (await app.request(`${base}/chat`, json("POST", { text }))).text(),
    );
  const detail = async () =>
    (await (await app.request(base, json("GET"))).json()) as CanvasDetail;

  return { app, agent, base, chat, detail };
}

const tex = (ids: string[]) => `\\documentclass{article}
\\title{Rich lines}
\\begin{document}
\\begin{abstract}We bound $f_k$.\\end{abstract}
% cards: ${ids.join(", ")}
\\section{Main}\\label{sec:main}
See \\cite{gt}.
\\begin{thebibliography}{1}\\bibitem{gt} Green, Tao.\\end{thebibliography}
\\end{document}`;

const html = `<h1>Rich lines \\(f_k\\)</h1>
<h2 id="sec:main">Main</h2><p>\\(a &lt; b\\), <a href="#gt">[1]</a></p>
<p id="gt">Green, Tao.</p>`;

it("exports an uncapped preprint only once every card is read and both files agree", async () => {
  const results: string[] = [];
  let tools: string[] = [];
  const { app, agent, base, chat, detail } = await setup(
    async (client, options) => {
      if (options.prompt === "start") {
        tools = (await client.listTools()).tools.map((t) => t.name);
        await callTool(client, "create_cards", {
          cards: [{ kind: "hypothesis", title: "Quadratic many rich lines" }],
        });
        return [{ type: "text", text: "ok" }];
      }

      const ids = (await detail()).nodes.map((n) => n.id);
      const finish = async () =>
        results.push(textOf(await callTool(client, "finish_preprint", {})));

      if (options.prompt !== UNFINISHED_NUDGE) {
        tools = (await client.listTools()).tools.map((t) => t.name);
        await callTool(client, "write_preprint", {
          format: "tex",
          content: tex([ids[0]!]).replace("\\cite{gt}", "\\cite{nope}"),
        });
        await callTool(client, "write_preprint", {
          format: "html",
          content: "<h1>Rich lines</h1><p>\\(\\frac{1\\)</p>",
        });
        await finish();
        return [
          {
            type: "usage",
            messageId: "m",
            usage: { input: 5e6, output: 0, cacheRead: 0, cacheWrite: 0 },
          },
          { type: "text", text: "Half done." },
        ];
      }

      for (const id of ids) {
        await callTool(client, "get_card", { id });
      }
      await callTool(client, "write_preprint", {
        format: "tex",
        content: tex(ids),
      });
      await callTool(client, "write_preprint", {
        format: "html",
        content: html,
      });
      await finish();
      return [{ type: "text", text: "Done." }];
    },
  );

  await chat("start");
  expect(tools).not.toContain("write_preprint");

  const events = await chat("/export for a short note");
  const [first, second] = agent.starts.slice(-2);

  expect(events[0]).toMatchObject({
    type: "user",
    run: { runKey: "export", role: "export" },
  });
  expect(events.at(-1)).toMatchObject({ type: "done", status: "done" });
  expect(events.some((e) => e.type === "warning")).toBe(false);
  expect(first!.maxTurns).toBeUndefined();
  expect(first!.prompt).toContain("User instructions: for a short note");
  expect(second!.prompt).toBe(UNFINISHED_NUDGE);
  expect(tools).toContain("finish_preprint");
  expect(tools).not.toContain("create_cards");
  expect(results[0]).toContain("Cards you have not read");
  expect(results[0]).toContain("does not account for");
  expect(results[0]).toContain("\\cite{nope} has no \\bibitem");
  expect(results[0]).toContain('math "\\frac{1"');
  expect(results[0]).toContain("sec:main");
  expect(results[1]).toContain("Finished");

  const [id] = (await (
    await app.request(`${base}/preprints`, json("GET"))
  ).json()) as string[];
  expect(id).toBe(
    events[0]!.type === "user" ? events[0]!.message.id : undefined,
  );
  const file = async (format: string) =>
    (
      await app.request(`${base}/preprints/${id}/${format}`, json("GET"))
    ).text();
  expect(await file("tex")).toContain("\\bibitem{gt}");
  expect(await file("html")).toContain("<math");
  expect(
    (await app.request(`${base}/preprints/nope/tex`, json("GET"))).status,
  ).toBe(404);
});
