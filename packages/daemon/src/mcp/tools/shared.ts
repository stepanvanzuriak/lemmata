import type { McpServer } from "@modelcontextprotocol/server";
import type { CallToolResult } from "@modelcontextprotocol/server";
import { EDGE_KINDS, isPackage, MAX_PACKAGES, type Db } from "core";
import type { EdgeKind, Toolchain } from "shared";
import { z } from "zod";
import { ArxivError, type ArxivClient } from "../../arxiv/arxiv.js";
import { findCard } from "../../cards/find.js";
import { loadDetail } from "../../cards/load.js";
import { ToolRefusal, type RunContext } from "../../cards/types.js";
import type { GitHubClient } from "../../sources/github.js";
import type { HexagonClient } from "../../sources/hexagon.js";
import type { WebClient } from "../../sources/papers.js";
import { BASE_PACKAGES } from "../../toolchain.js";

export type ToolDeps = {
  devMode?: boolean;
  db: Db;
  workspaceDir: string;
  toolchain: Promise<Toolchain>;
  arxiv: ArxivClient;
  hexagon: HexagonClient;
  github: GitHubClient;
  web: WebClient;
};

export type ToolContext = ToolDeps & {
  run: RunContext;
  detail: () => ReturnType<typeof loadDetail>;
  find: (ref: string) => Promise<{
    card: NonNullable<ReturnType<typeof findCard>>;
    current: Awaited<ReturnType<typeof loadDetail>>;
  }>;
};

export type RegisterTool = (server: McpServer, ctx: ToolContext) => void;

export const text = (value: string): CallToolResult => ({
  content: [{ type: "text", text: value }],
});

export async function guardResult(
  work: () => Promise<CallToolResult>,
): Promise<CallToolResult> {
  try {
    return await work();
  } catch (error) {
    const message =
      error instanceof ToolRefusal ||
      error instanceof ArxivError ||
      error instanceof Error
        ? error.message
        : String(error);
    return { ...text(message), isError: true };
  }
}

export const guard = (work: () => Promise<string>) =>
  guardResult(async () => text(await work()));

export const cardRef = z
  .string()
  .describe(
    'Card id, "goal", a hypothesis label such as H2, or an exact title',
  );

/** Links agents may make; answered-by marks the user's own answers. */
export const AGENT_EDGE_KINDS = EDGE_KINDS.filter(
  (kind): kind is Exclude<EdgeKind, "answered-by"> => kind !== "answered-by",
);

export const packageList = z
  .array(
    z
      .string()
      .trim()
      .refine(
        isPackage,
        "Use a PyPI name with optional version bounds, such as scipy or scipy>=1.10,<2; no URLs, paths or flags",
      ),
  )
  .max(MAX_PACKAGES);

export const cardFields = {
  tags: z
    .array(z.string().trim().min(1).max(60))
    .max(8)
    .optional()
    .describe(
      'Topics such as "Graph theory"; reuse existing names. [] clears them.',
    ),
  title: z
    .string()
    .optional()
    .describe("Short; math in $...$ as everywhere, e.g. $f_k(n) = o(n^2)$"),
  text: z
    .string()
    .optional()
    .describe(
      "One or two sentences shown on the card; math in $...$, code in `backticks`",
    ),
  markdown: z
    .string()
    .optional()
    .describe("Full body, with code blocks in ``` fences"),
  label: z
    .string()
    .optional()
    .describe("Hypothesis or route label such as H3 or A2"),
  source: z.string().optional().describe("Code for python, lean and cpp cards"),
  module: z
    .string()
    .optional()
    .describe(
      'Code cards: a module name such as Grid.Bounds (Lean) or grid_tools (Python, C++) makes the card importable in the whole project. Unique per language. "" stops it being a module.',
    ),
  packages: packageList
    .optional()
    .describe(
      `Python cards: PyPI names of packages beyond ${BASE_PACKAGES.join(", ")}, e.g. ["scipy>=1.10"]; those of imported modules come along. Cpp cards: libraries to link, as pkg-config names or the x of -lx, e.g. ["flint"]. Replaces the list; [] clears it.`,
    ),
};
