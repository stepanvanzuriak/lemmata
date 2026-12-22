import { updateNode, type Db } from "core";
import { detectSource, type CanvasNode, type RepositoryPayload } from "shared";
import type { GitHubClient } from "../sources/github.js";
import { loadRepository, type RepoIndex } from "../sources/repos.js";
import { findCard } from "./find.js";
import { loadDetail, toCanvasNode } from "./load.js";
import { parentFor, placeCard } from "./paper.js";
import { isArchived, ToolRefusal, type RunContext } from "./types.js";

export type NewRepository = {
  url: string;
  ref?: string;
  connectFrom?: string;
  by?: "user" | "ai";
};

export const repositoryOf = (node: CanvasNode) =>
  node.payload as Partial<RepositoryPayload>;

const indexSummary = (index: RepoIndex): RepositoryPayload["index"] => ({
  fetchedAt: index.fetchedAt,
  files: index.files.length,
  bytes: index.bytes,
  skipped: index.skipped,
  languages: index.languages.slice(0, 8),
  ...(index.lean ? { lean: index.lean } : {}),
});

function parseRepository(raw: string): {
  owner: string;
  repo: string;
  ref?: string;
} {
  const text = raw.trim();
  const short = /^([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)$/.exec(text);

  if (short) {
    return { owner: short[1]!, repo: short[2]!.replace(/\.git$/, "") };
  }

  const found = detectSource(text);

  if (found?.type === "repository") {
    return found;
  }
  if (found?.type === "paper" && found.provider === "github") {
    return { owner: found.github.owner, repo: found.github.repo };
  }
  throw new ToolRefusal(
    `"${raw}" is not a GitHub repository. Use a link such as https://github.com/owner/repo or owner/repo.`,
  );
}

/**
 * Put a GitHub repository on the canvas, pinned to one commit, and index its
 * text files so agents can read and search them. The code is never run here.
 */
export async function addRepository(
  db: Db,
  github: GitHubClient,
  workspaceDir: string,
  run: RunContext,
  { url, ref, connectFrom, by = "ai" }: NewRepository,
): Promise<{ card: CanvasNode; existed: boolean }> {
  const parsed = parseRepository(url);
  const info = await github.repo(parsed.owner, parsed.repo);
  const wantedRef = ref?.trim() || parsed.ref || info.defaultBranch;
  const commit = await github.commit(info.owner, info.repo, wantedRef);
  const detail = await loadDetail(db, run.canvasId);
  const existing = detail.nodes.find((n) => {
    const r = repositoryOf(n);
    return (
      n.kind === "repository" &&
      !isArchived(n) &&
      r.owner?.toLowerCase() === info.owner.toLowerCase() &&
      r.repo?.toLowerCase() === info.repo.toLowerCase() &&
      r.commit === commit
    );
  });

  if (existing) {
    return { card: existing, existed: true };
  }

  const parent = parentFor(detail, run, connectFrom);
  const { index } = await loadRepository(
    github,
    workspaceDir,
    info.owner,
    info.repo,
    commit,
  );
  const payload: RepositoryPayload = {
    kind: "repository",
    provider: "github",
    title: `${info.owner}/${info.repo}`,
    owner: info.owner,
    repo: info.repo,
    url: info.url,
    ref: wantedRef,
    commit,
    pinnedAt: new Date().toISOString(),
    ...(info.description ? { description: info.description } : {}),
    ...(info.license ? { license: info.license } : {}),
    ...(info.language ? { language: info.language } : {}),
    index: indexSummary(index),
    verification: { status: "not-run" },
  };

  return {
    card: await placeCard(db, run, detail, parent, "repository", payload, by),
    existed: false,
  };
}

/** The repository card's index, fetching it again if the cache is gone. */
export async function openRepository(
  db: Db,
  github: GitHubClient,
  workspaceDir: string,
  run: RunContext,
  ref: string,
): Promise<{ card: CanvasNode; index: RepoIndex; dir: string }> {
  const card = findCard(await loadDetail(db, run.canvasId), ref);

  if (!card) {
    throw new ToolRefusal(
      `No card matches "${ref}". Call get_canvas_index to see the cards.`,
    );
  }
  if (card.kind !== "repository") {
    throw new ToolRefusal(
      `[${card.id}] is a ${card.kind} card, not a repository.${card.kind === "arxiv" ? " Use read_paper." : ""}`,
    );
  }

  const r = repositoryOf(card);

  if (!r.owner || !r.repo || !r.commit) {
    throw new ToolRefusal(`[${card.id}] has no pinned commit.`);
  }

  const { index, dir } = await loadRepository(
    github,
    workspaceDir,
    r.owner,
    r.repo,
    r.commit,
  );

  return { card, index, dir };
}

/** Move the pin to the newest commit of the card's ref and index that. */
export async function repinRepository(
  db: Db,
  github: GitHubClient,
  workspaceDir: string,
  card: CanvasNode,
): Promise<CanvasNode> {
  const r = repositoryOf(card);

  if (!r.owner || !r.repo) {
    throw new ToolRefusal(`[${card.id}] is not a GitHub repository.`);
  }

  const commit = await github.commit(r.owner, r.repo, r.ref ?? "HEAD");
  const { index } = await loadRepository(
    github,
    workspaceDir,
    r.owner,
    r.repo,
    commit,
  );
  const changed = commit !== r.commit;
  const row = await updateNode(db, card.id, {
    commit,
    index: indexSummary(index),
    ...(changed
      ? {
          pinnedAt: new Date().toISOString(),
          verification: { status: "not-run" },
        }
      : {}),
  });

  return row ? toCanvasNode(row) : card;
}
