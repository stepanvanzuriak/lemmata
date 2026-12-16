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
  learning?: boolean;
};

export type RunContext = {
  canvasId: string;
  author: Author;
  target?: string;
  focus?: string[];
  attemptId?: string;
  requestId?: string;
  memorySaved?: number;
  papers?: Map<string, Paper>;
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
  packages?: string[];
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

export const isModule = (node: CanvasNode) =>
  (node.kind === "python" || node.kind === "lean") &&
  Boolean(fieldsOf(node).module);

export const isResolved = (node: CanvasNode) =>
  node.kind === "note" && Boolean(fieldsOf(node).resolved);
