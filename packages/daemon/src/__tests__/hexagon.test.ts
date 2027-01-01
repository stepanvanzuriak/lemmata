import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client, InMemoryTransport } from "@modelcontextprotocol/client";
import { McpServer } from "@modelcontextprotocol/server";
import {
  citePaperId,
  detectSource,
  parseHexagonId,
  type PaperPayload,
} from "shared";
import { expect, it, vi } from "vitest";
import { describeCanvas } from "../cards/describe.js";
import { literatureCardFor, recordLiterature } from "../cards/literature.js";
import { loadDetail } from "../cards/load.js";
import { addPaper, citationOf, fetchPaperSource } from "../cards/paper.js";
import type { RunContext } from "../cards/types.js";
import { registerSearchLiterature } from "../mcp/tools/searchLiterature.js";
import type { ToolContext } from "../mcp/tools/shared.js";
import { HttpHexagonClient, type HexagonClient } from "../sources/hexagon.js";
import type { WebClient } from "../sources/papers.js";
import { canvasSetup } from "./cards/helpers.js";
import { feedArxiv } from "./helpers/arxiv.js";
import { textOf } from "./helpers/mcp.js";
import { offlineHexagon, sourcesWith } from "./helpers/sources.js";

const work = (identifier: string, title: string, abstract = "") => ({
  identifier,
  title,
  abstract,
  publishedAt: "2026-12-29T06:23:20.345Z",
  authors: [{ name: "Ada Erdős" }],
});

const TEX_URL =
  "https://hexagonmath.org/api/v1/works/2612.10967v1/source?path=main.tex";

const clientWith = (answer: (url: URL) => unknown) => {
  const fetchFn = vi.fn(async (url: URL | string) => {
    const body = answer(new URL(url));
    return body === undefined
      ? new Response("", { status: 404 })
      : Response.json(body);
  });
  return {
    fetchFn,
    client: new HttpHexagonClient(fetchFn as unknown as typeof fetch, 0),
  };
};

const paper = {
  id: "hexagon:2612.10967",
  title: "Transversals for pairs",
  authors: ["Ada Erdős"],
  published: "2026-12-29",
  abstract: "Eight vertices suffice.",
  url: "https://hexagonmath.org/abs/2612.10967",
};

const hexagon: HexagonClient = {
  search: async () => [paper],
  byId: async (id) => (id === paper.id ? paper : undefined),
  textOf: async () => ({ url: TEX_URL, format: "tex" }),
};

it("keeps Hexagon ids apart from arXiv ids", () => {
  for (const raw of [
    "hexagon:2612.10967v1",
    "https://hexagonmath.org/abs/2612.10967",
    "hexagonmath.org/pdf/2612.10967v2",
    TEX_URL,
  ]) {
    expect(parseHexagonId(raw)).toBe("hexagon:2612.10967");
    expect(detectSource(raw)).toMatchObject({ provider: "hexagon" });
  }
  expect(parseHexagonId("2612.10967")).toBeUndefined();
  expect(parseHexagonId("https://evil.org/abs/2612.10967")).toBeUndefined();
  expect(detectSource("2612.10967")).toMatchObject({ provider: "arxiv" });
  expect(citePaperId("2612.10967")).toBe("arXiv:2612.10967");
  expect(citePaperId("hexagon:2612.10967")).toBe("hexagon:2612.10967");
});

it("asks for the longest terms and matches the rest itself", async () => {
  const { client, fetchFn } = clientWith(() => ({
    works: [
      work("2612.00001", "Transversal numbers", "No such word."),
      work("2612.00002", "On pairs", "A transversal problem of Erdos."),
      work("2612.00003", "Transversal pairs", "By Erdős."),
    ],
  }));

  const found = await client.search("Erdős transversal pairs");
  await client.search("Erdős transversal pairs");

  expect(found.map((p) => p.id)).toEqual([
    "hexagon:2612.00003",
    "hexagon:2612.00002",
  ]);
  expect(fetchFn).toHaveBeenCalledTimes(1);

  const url = new URL(fetchFn.mock.calls[0]![0]);
  expect(url.pathname).toBe("/api/v1/works");
  expect(url.searchParams.get("q")).toBe("transversal");
  expect(url.searchParams.get("abstract")).toBe("pairs");
});

it("drops the abstract filter when it finds nothing", async () => {
  const { client } = clientWith((url) => ({
    works: url.searchParams.has("abstract")
      ? []
      : [work("2612.00001", "Transversal pairs")],
  }));

  expect(await client.search("transversal pairs")).toHaveLength(1);
  await expect(client.search("ti:pairs")).rejects.toThrow(/plain words/);
});

it("finds the LaTeX source, or falls back to the PDF", async () => {
  const tree = (path: string, content = TEX_URL) => ({
    source: {
      entryPoint: path,
      files: [{ path, textual: true, links: { content } }],
    },
  });
  const pdf = {
    url: "https://hexagonmath.org/pdf/2612.10967",
    format: "pdf",
  };
  const id = paper.id;

  expect(await clientWith(() => tree("main.tex")).client.textOf(id)).toEqual({
    url: TEX_URL,
    format: "tex",
  });
  expect(await clientWith(() => tree("main.typ")).client.textOf(id)).toEqual(
    pdf,
  );
  expect(
    await clientWith(() =>
      tree("main.tex", "https://evil.org/main.tex"),
    ).client.textOf(id),
  ).toEqual(pdf);
  expect(await clientWith(() => undefined).client.textOf(id)).toEqual(pdf);
  expect(await clientWith(() => undefined).client.byId(id)).toBeUndefined();
});

it("adds, reads and records a Hexagon paper, marked as not reviewed", async () => {
  const dir = await mkdtemp(join(tmpdir(), "hexagon-"));
  const { db, run } = await canvasSetup();
  const get = vi.fn<WebClient["get"]>(async (url) => ({
    url,
    contentType: "text/plain",
    bytes: new TextEncoder().encode(
      "\\documentclass{article}\\begin{document}\\section{Proof}Eight.\\end{document}",
    ),
  }));
  const clients = sourcesWith(feedArxiv, { hexagon, web: { get } });

  const card = await addPaper(db, clients, dir, run, { id: paper.id });
  const again = await addPaper(db, clients, dir, run, { id: paper.url });
  const { paper: text } = await fetchPaperSource(
    db,
    clients,
    dir,
    run,
    card.id,
  );

  expect(again.id).toBe(card.id);
  expect(card.payload).not.toHaveProperty("arxivId");
  expect(citationOf(card.payload as Partial<PaperPayload>)).toBe(paper.id);
  expect(get.mock.calls[0]![0]).toBe(TEX_URL);
  expect(text.sections.map((s) => s.title)).toContain("Proof");

  const detail = await loadDetail(db, run.canvasId);
  expect(describeCanvas(detail, run.author)).toMatch(
    /paper: hexagon:2612\.10967[\s\S]*not peer reviewed/,
  );

  const goal = detail.nodes.find((n) => n.kind === "goal")!;
  const literature = await literatureCardFor(db, detail, goal);
  const recorded = await recordLiterature(db, clients, run, {
    card: literature.card.id,
    verdict: "related",
    summary: "Unchecked.",
    papers: [{ id: "hexagon:2612.10967v1", relevance: "Same bound." }],
  });
  expect(recorded.payload).toMatchObject({ papers: [{ id: paper.id }] });
});

it("searches both sources, says to recheck, and survives one failing", async () => {
  const search = async (
    deps: Partial<ToolContext>,
    args: Record<string, unknown>,
  ) => {
    const server = new McpServer({ name: "test", version: "0" });
    const run = {} as RunContext;
    registerSearchLiterature(server, {
      run,
      arxiv: feedArxiv,
      hexagon,
      ...deps,
    } as ToolContext);
    const client = new Client({ name: "test", version: "0" });
    const [a, b] = InMemoryTransport.createLinkedPair();
    await Promise.all([server.connect(a), client.connect(b)]);
    const result = await client.callTool({
      name: "search_literature",
      arguments: args,
    });
    return { text: textOf(result), isError: result.isError, run };
  };

  const both = await search({}, { query: "pairs" });
  expect(both.text).toContain("arXiv:1208.0053");
  expect(both.text).toContain("hexagon:2612.10967");
  expect(both.text).toMatch(/recheck the steps/);
  expect(both.run.papers?.has(paper.id)).toBe(true);

  const partial = await search({ hexagon: offlineHexagon }, { query: "pairs" });
  expect(partial.isError).toBeFalsy();
  expect(partial.text).toMatch(/arXiv:1208\.0053[\s\S]*Hexagon could not be/);

  const raw = await search({}, { query: "ti:pairs" });
  expect(raw.text).not.toContain("hexagon:");

  const failed = await search(
    { hexagon: offlineHexagon },
    { query: "pairs", source: "hexagon" },
  );
  expect(failed.isError).toBe(true);
});
