import type { RepositoryPayload } from "shared";
import { z } from "zod";
import { addRepository, openRepository } from "../../cards/repository.js";
import {
  MAX_HITS,
  overviewOf,
  readPathOf,
  searchOf,
} from "../../sources/repos.js";
import { cardRef, guard, type RegisterTool } from "./shared.js";

export const registerAddRepository: RegisterTool = (
  server,
  { db, run, github, workspaceDir },
) => {
  server.registerTool(
    "add_repository",
    {
      description: [
        "Put a public GitHub repository (formal proofs, verification code, implementations) on the canvas as a card, pinned to one commit, and index its text files for read_repository and search_repository. Returns the card id; the same repository at the same commit returns the existing card.",
        "url: https://github.com/owner/repo, a tree/blob/commit link in it, or owner/repo. ref: a branch, tag or commit to pin (default: the one in the link, else the default branch). connectFrom: the card it supports (default: the run's target or the goal).",
        "Importing never runs the code. Its verification status stays not-run until a person runs it in a separate, explicit step.",
      ].join(" "),
      inputSchema: {
        url: z.string().min(1),
        ref: z.string().min(1).max(200).optional(),
        connectFrom: z.string().optional(),
      },
    },
    (input) =>
      guard(async () => {
        const { card, existed } = await addRepository(
          db,
          github,
          workspaceDir,
          run,
          input,
        );
        const r = card.payload as RepositoryPayload;

        return `${existed ? "Already on the canvas: r" : "R"}epository [${card.id}] ${r.owner}/${r.repo} pinned at ${r.commit.slice(0, 12)} (${r.ref}), ${r.index?.files ?? 0} text files. Call read_repository with it for an overview, or search_repository to find a definition or theorem.`;
      }),
  );
};

export const registerReadRepository: RegisterTool = (
  server,
  { db, run, github, workspaceDir },
) => {
  server.registerTool(
    "read_repository",
    {
      description: [
        "Read a repository card's files at its pinned commit.",
        "Without path: the overview (languages, Lean toolchain, top-level folders and the README). path: a folder lists what it holds; a file returns numbered lines, about 8000 characters at a time; startLine and endLine pick a range.",
        "Cite code as owner/repo@<commit>:<path>:<line>.",
      ].join(" "),
      inputSchema: {
        card: cardRef,
        path: z.string().optional(),
        startLine: z.number().int().min(1).optional(),
        endLine: z.number().int().min(1).optional(),
      },
    },
    ({ card, path, startLine, endLine }) =>
      guard(async () => {
        const {
          card: repoCard,
          index,
          dir,
        } = await openRepository(db, github, workspaceDir, run, card);

        if (path === undefined || path.trim() === "") {
          return overviewOf(
            index,
            dir,
            (repoCard.payload as Partial<RepositoryPayload>).description,
          );
        }
        return readPathOf(index, dir, path, { startLine, endLine });
      }),
  );
};

export const registerSearchRepository: RegisterTool = (
  server,
  { db, run, github, workspaceDir },
) => {
  server.registerTool(
    "search_repository",
    {
      description: [
        "Search a repository card's files at its pinned commit for literal text (case-insensitive), such as a theorem, lemma or function name.",
        "Declarations of that name (theorem, lemma, def, structure, function...) are listed first, marked (definition). path: limit the search to a folder or file. max: how many matches to show (default 10, most 30).",
      ].join(" "),
      inputSchema: {
        card: cardRef,
        query: z.string().min(1).max(200),
        path: z.string().optional(),
        max: z.number().int().min(1).max(MAX_HITS).optional(),
      },
    },
    ({ card, query, path, max }) =>
      guard(async () => {
        const { index, dir } = await openRepository(
          db,
          github,
          workspaceDir,
          run,
          card,
        );

        return searchOf(index, dir, query, { path, max: max ?? 10 });
      }),
  );
};
