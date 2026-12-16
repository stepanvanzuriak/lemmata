import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { isPackage, MAX_PACKAGES, type Db } from "core";
import { TASK_TYPES, type Toolchain } from "shared";
import { z } from "zod";
import { ArxivError, type ArxivClient } from "../../arxiv/arxiv.js";
import { findCard } from "../../cards/find.js";
import { loadDetail } from "../../cards/load.js";
import { ToolRefusal, type RunContext } from "../../cards/types.js";
import { BASE_PACKAGES } from "../../toolchain.js";

export type ToolDeps = {
  devMode?: boolean;
  db: Db;
  workspaceDir: string;
  toolchain: Promise<Toolchain>;
  arxiv: ArxivClient;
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
      'Topic tags such as "Number theory" or "Graph theory". Add relevant tags when creating cards; reuse existing topic names. Pass [] to clear.',
    ),
  title: z
    .string()
    .optional()
    .describe("Short; math in $...$ as everywhere, e.g. $f_k(n) = o(n^2)$"),
  text: z
    .string()
    .optional()
    .describe(
      "One or two sentences shown on the card; every formula, symbol or variable in $...$ (e.g. $n \\ge 3$), never plain text like n>=3",
    ),
  markdown: z
    .string()
    .optional()
    .describe("Full body; math in $...$ or $$...$$"),
  label: z
    .string()
    .optional()
    .describe("Hypothesis or task label such as H3 or T2"),
  taskType: z
    .enum(TASK_TYPES)
    .optional()
    .describe("Task cards: what the learner does"),
  criteria: z
    .string()
    .optional()
    .describe("Task cards: what a complete answer must show"),
  resources: z
    .array(z.string().trim().min(1).max(300))
    .max(8)
    .optional()
    .describe(
      "Task cards: where to look (card labels, arXiv ids the learner added, book sections, search terms). Pointers, never the answer.",
    ),
  review: z
    .string()
    .optional()
    .describe(
      "Task cards, Reviewer only: the verdict in a few sentences, set with status accepted or needs-work",
    ),
  source: z.string().optional().describe("Code for python and lean cards"),
  module: z
    .string()
    .optional()
    .describe(
      'Python and lean cards: a module name, such as Grid.Bounds (Lean) or grid_tools (Python), makes the card importable from any card in the project with `import <module>`. Unique per language in the project. Pass "" to stop it being a module.',
    ),
  packages: packageList
    .optional()
    .describe(
      `Python cards: PyPI packages the source imports beyond the standard library and ${BASE_PACKAGES.join(", ")}, which are always there, e.g. ["scipy"] or ["scipy>=1.10"]. Use the PyPI name (scikit-learn, not sklearn). Cards importing a module get its packages too. Replaces the list; pass [] to clear.`,
    ),
};
