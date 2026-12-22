import type { CanvasAgent, CardExchange, ChatMessage } from "core/schema";
import type { CanvasEdge, CanvasNode } from "./canvas.js";

export type { CanvasAgent, CardExchange, ChatMessage };

/** `model` applies until the canvas has saved settings for its Assistant. */
export type ChatRequest =
  | { text: string; model?: string | null }
  | {
      continueAttemptId: string;
      /** Set when the daemon resumes a run itself after a restart. */
      automatic?: boolean;
    };

export type ModelOption = { id: string; label: string };

export type AddAgentRequest = {
  role: CanvasAgent["role"];
  model?: string | null;
  tokenCap?: number | null;
  unlimited?: boolean;
};

export type RunRole =
  "assistant" | "literature" | "reset" | "export" | "dev" | CanvasAgent["role"];

export type RunInfo = {
  runKey: string;
  role: RunRole;
  model: string | null;
  target: string | null;
};

export type ChatEvent =
  | { type: "user"; message: ChatMessage; run: RunInfo }
  | { type: "text"; text: string }
  | { type: "tool_use"; name: string; input?: string }
  | { type: "usage"; tokens: number }
  | { type: "cards"; nodes: CanvasNode[]; edges: CanvasEdge[] }
  | { type: "memory"; saved: number }
  | { type: "warning"; message: string }
  | { type: "error"; message: string }
  | { type: "done"; status: string; message: ChatMessage | null };

export type ChatConflict = {
  error: string;
  code:
    | "busy"
    | "no_agent"
    | "no_target"
    | "no_provider"
    | "not_continuable"
    | "human_route";
};
