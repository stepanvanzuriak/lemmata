import { addEdge, addNode, updateNode, type Db } from "core";
import {
  citePaperId,
  detectSource,
  paperIdOf,
  type CanvasDetail,
  type CanvasNode,
  type NodeKind,
  type PaperPayload,
} from "shared";
import type { ArxivClient } from "../arxiv/arxiv.js";
import { loadPaper, type CachedPaper } from "../arxiv/papers.js";
import type { GitHubClient } from "../sources/github.js";
import type { HexagonClient } from "../sources/hexagon.js";
import {
  loadExternalPaper,
  sourceUrlOf,
  type ExternalPaper,
  type WebClient,
} from "../sources/papers.js";
import { findCard } from "./find.js";
import { loadDetail, toCanvasNode } from "./load.js";
import { freeSpot } from "./place.js";
import { isArchived, ToolRefusal, type RunContext } from "./types.js";

export type SourceClients = {
  arxiv: ArxivClient;
  hexagon: HexagonClient;
  github: GitHubClient;
  web: WebClient;
};

export type NewPaper = {
  id: string;
  title?: string;
  connectFrom?: string;
  by?: "user" | "ai";
};

const paperOf = (node: CanvasNode) => node.payload as Partial<PaperPayload>;

export const providerOf = (p: Partial<PaperPayload>) => p.provider ?? "arxiv";

export const isHexagon = (card: CanvasNode) =>
  providerOf(paperOf(card)) === "hexagon";

export function citationOf(p: Partial<PaperPayload>) {
  const id = paperIdOf(p);

  return id ? citePaperId(id) : (p.url ?? p.sourceUrl ?? "");
}

/** One paper, whatever revision: GitHub files match across commits. */
function keyOf(p: Partial<PaperPayload>): string | undefined {
  const provider = providerOf(p);

  if (provider === "arxiv") {
    return p.arxivId && `arxiv:${p.arxivId}`;
  }
  if (provider === "hexagon") {
    return paperIdOf(p);
  }
  if (provider === "github" && p.sourceUrl) {
    const found = detectSource(p.sourceUrl);

    if (found?.type === "paper" && found.provider === "github") {
      const { owner, repo, rest } = found.github;
      return `github:${owner.toLowerCase()}/${repo.toLowerCase()}:${rest.slice(1).join("/")}`;
    }
  }
  return p.sourceUrl && `web:${p.sourceUrl}`;
}

function externalOf(card: CanvasNode): ExternalPaper {
  const p = paperOf(card);

  if (!p.sourceUrl) {
    throw new ToolRefusal(`[${card.id}] has no source link.`);
  }
  if (providerOf(p) === "github") {
    const found = detectSource(p.sourceUrl);

    if (found?.type !== "paper" || found.provider !== "github") {
      throw new ToolRefusal(`[${card.id}] has a broken GitHub link.`);
    }
    const [commit, ...path] = found.github.rest;

    return {
      provider: "github",
      owner: found.github.owner,
      repo: found.github.repo,
      commit: commit!,
      path: path.join("/"),
      format: found.format,
    };
  }
  return { provider: "web", url: p.sourceUrl, format: p.format };
}

/** Place a new card beside its parent and link it, stamped with its author. */
export async function placeCard(
  db: Db,
  run: RunContext,
  detail: CanvasDetail,
  parent: CanvasNode,
  kind: NodeKind,
  payload: Record<string, unknown>,
  by: "user" | "ai",
): Promise<CanvasNode> {
  const row = await addNode(db, {
    canvasId: run.canvasId,
    kind,
    ...(await freeSpot(
      detail.nodes.filter((n) => !isArchived(n)),
      parent,
      kind,
    )),
    payload:
      by === "user"
        ? payload
        : {
            ...payload,
            author:
              run.author.role[0]!.toUpperCase() + run.author.role.slice(1),
            agentId: run.author.agentId,
          },
    createdBy: by,
  });

  await addEdge(db, {
    canvasId: run.canvasId,
    fromNode: parent.id,
    toNode: row.id,
    kind: "used-by",
  });

  return toCanvasNode(row);
}

export function parentFor(
  detail: CanvasDetail,
  run: RunContext,
  connectFrom: string | undefined,
) {
  const parentRef = connectFrom ?? run.target ?? "goal";
  const parent = findCard(detail, parentRef);

  if (!parent) {
    throw new ToolRefusal(
      `No card matches connectFrom "${parentRef}". Use an id, "goal", a label like H2, or an exact title.`,
    );
  }
  return parent;
}

const existingPaper = (detail: CanvasDetail, key: string) =>
  detail.nodes.find(
    (n) => n.kind === "arxiv" && !isArchived(n) && keyOf(paperOf(n)) === key,
  );

const sourceSummary = (paper: CachedPaper): PaperPayload["source"] => ({
  fetchedAt: paper.meta.fetchedAt,
  file: paper.meta.file,
  bytes: paper.meta.bytes,
  format: paper.meta.format,
  ...(paper.meta.pages ? { pages: paper.meta.pages } : {}),
  sections: paper.sections.map(({ index, title }) => ({ index, title })),
});

export async function addPaper(
  db: Db,
  clients: SourceClients,
  workspaceDir: string,
  run: RunContext,
  { id, title, connectFrom, by = "ai" }: NewPaper,
): Promise<CanvasNode> {
  const found = detectSource(id);

  if (!found) {
    throw new ToolRefusal(
      `"${id}" is neither an arXiv or Hexagon id nor a link. Use an id such as 1107.0327 or hexagon:2612.10975, or a link to a PDF, a LaTeX file or a .tex/.pdf file on GitHub.`,
    );
  }
  if (found.type === "repository") {
    throw new ToolRefusal(
      `github.com/${found.owner}/${found.repo} is a repository, not a paper file. Use add_repository for code, or link the paper's .tex or .pdf file inside it.`,
    );
  }

  const detail = await loadDetail(db, run.canvasId);

  if (found.provider === "arxiv") {
    const existing = existingPaper(detail, `arxiv:${found.arxivId}`);

    if (existing) {
      return existing;
    }

    const parent = parentFor(detail, run, connectFrom);
    const [paper] = await clients.arxiv.byIds([found.arxivId]);

    if (!paper) {
      throw new ToolRefusal(`arXiv has no paper ${found.arxivId}.`);
    }

    const payload: PaperPayload = {
      kind: "arxiv",
      provider: "arxiv",
      title: title?.trim() || paper.title,
      arxivId: paper.id,
      authors: paper.authors,
      published: paper.published,
      abstract: paper.abstract,
      url: paper.url,
    };

    return placeCard(db, run, detail, parent, "arxiv", payload, by);
  }

  if (found.provider === "hexagon") {
    const existing = existingPaper(detail, found.hexagonId);

    if (existing) {
      return existing;
    }

    const parent = parentFor(detail, run, connectFrom);
    const paper = await clients.hexagon.byId(found.hexagonId);

    if (!paper) {
      throw new ToolRefusal(`Hexagon has no paper ${found.hexagonId}.`);
    }

    const text = await clients.hexagon.textOf(paper.id);
    const payload: PaperPayload = {
      kind: "arxiv",
      provider: "hexagon",
      title: title?.trim() || paper.title,
      sourceUrl: text.url,
      format: text.format,
      authors: paper.authors,
      published: paper.published,
      abstract: paper.abstract,
      url: paper.url,
    };

    return placeCard(db, run, detail, parent, "arxiv", payload, by);
  }

  let external: ExternalPaper;
  let url: string;

  if (found.provider === "github") {
    const { owner, repo } = found.github;
    const resolved = await clients.github.resolvePath(found.github);

    external = {
      provider: "github",
      owner,
      repo,
      commit: resolved.commit,
      path: resolved.path,
      format: found.format,
    };
    url = `https://github.com/${owner}/${repo}/blob/${resolved.ref}/${resolved.path}`;
  } else {
    external = { provider: "web", url: found.url, format: found.format };
    url = found.url;
  }

  const sourceUrl = sourceUrlOf(external);
  const draft: Partial<PaperPayload> = {
    provider: external.provider,
    sourceUrl,
  };
  const existing = existingPaper(detail, keyOf(draft)!);

  if (existing) {
    return existing;
  }

  const parent = parentFor(detail, run, connectFrom);
  const paper = await loadExternalPaper(clients, workspaceDir, external);
  const fallbackTitle = decodeURIComponent(
    sourceUrl.split("/").at(-1) ?? "Paper",
  );
  const payload: PaperPayload = {
    kind: "arxiv",
    provider: external.provider,
    title: title?.trim() || paper.meta.title || fallbackTitle,
    sourceUrl,
    format: paper.meta.format,
    ...(external.provider === "github" ? { commit: external.commit } : {}),
    ...(paper.meta.authors?.length ? { authors: paper.meta.authors } : {}),
    ...(paper.meta.abstract ? { abstract: paper.meta.abstract } : {}),
    url,
    source: sourceSummary(paper),
  };

  return placeCard(db, run, detail, parent, "arxiv", payload, by);
}

export async function fetchPaperSource(
  db: Db,
  clients: SourceClients,
  workspaceDir: string,
  run: RunContext,
  ref: string,
  { refresh = false } = {},
): Promise<{ card: CanvasNode; paper: CachedPaper }> {
  const card = findCard(await loadDetail(db, run.canvasId), ref);

  if (!card) {
    throw new ToolRefusal(
      `No card matches "${ref}". Call read_canvas to see the cards.`,
    );
  }
  if (card.kind !== "arxiv") {
    throw new ToolRefusal(
      `[${card.id}] is a ${card.kind} card, not a paper.${card.kind === "repository" ? " Use read_repository or search_repository." : ""}`,
    );
  }

  const p = paperOf(card);
  let paper: CachedPaper;

  if (providerOf(p) === "arxiv") {
    if (!p.arxivId) {
      throw new ToolRefusal(`[${card.id}] has no arXiv id.`);
    }
    paper = await loadPaper(clients.arxiv, workspaceDir, p.arxivId, {
      refresh,
    });
  } else {
    paper = await loadExternalPaper(clients, workspaceDir, externalOf(card), {
      refresh,
    });
  }

  if (refresh || !p.source) {
    const row = await updateNode(db, card.id, { source: sourceSummary(paper) });

    return { card: row ? toCanvasNode(row) : card, paper };
  }

  return { card, paper };
}
