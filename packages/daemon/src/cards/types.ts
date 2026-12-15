import type { CanvasNode, CardProgress, Paper } from "shared";

export type AgentRole =
  | "assistant"
  | "prover"
  | "referee"
  | "literature"
  | "curator"
  | "reset"
  | "export";

export type Author = {
  agentId?: string;
  role: AgentRole;
  /** The run belongs to a learning project: the human does the work, agents guide and review. */
  learning?: boolean;
};

export type RunContext = {
  canvasId: string;
  author: Author;
  target?: string;
  focus?: string[];
  attemptId?: string;
  /** The chat message that started this run. */
  requestId?: string;
  memorySaved?: number;
  papers?: Map<string, Paper>;
  /** What get_card returned earlier in this run, by request: a repeat that would return the same text says so instead. */
  reads?: Map<string, string>;
};

export class ToolRefusal extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ToolRefusal";
  }
}

export type CardFields = {
  title?: string;
  tags?: string[];
  text?: string;
  markdown?: string;
  label?: string;
  status?: string;
  source?: string;
  module?: string;
  author?: string;
  agentId?: string;
  archived?: { at: string; by?: string; reason?: string } | null;
  resolved?: { at: string; by?: string; reason?: string } | null;
  settledAt?: string;
  progress?: CardProgress;
  taskType?: string;
  criteria?: string;
  resources?: string[];
  answer?: string;
  submittedAt?: string;
  review?: string;
  reviewedAt?: string;
};

export const fieldsOf = (node: CanvasNode) => node.payload as CardFields;

export const isArchived = (node: CanvasNode) =>
  Boolean(fieldsOf(node).archived);

/** A python or lean card other cards import by its module name. */
export const isModule = (node: CanvasNode) =>
  (node.kind === "python" || node.kind === "lean") &&
  Boolean(fieldsOf(node).module);

export const isResolved = (node: CanvasNode) =>
  node.kind === "note" && Boolean(fieldsOf(node).resolved);
