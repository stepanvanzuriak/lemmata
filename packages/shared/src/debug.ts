import type { AttemptStatus } from "core/schema";
import type { CodeKind } from "./cards.js";

export type DebugAttempt = {
  id: string;
  title: string;
  status: AttemptStatus;
  model: string | null;
  sessionId: string | null;
  startedAt: string;
  finishedAt: string | null;
};

/** Whether changed daemon code is waiting for running agents to finish. */
export type DevRestart = {
  state: "none" | "checking" | "pending" | "failed";
  detail?: string;
  runs: number;
};

export type DebugEvent = {
  id: number;
  attemptId: string;
  kind: string;
  data: unknown;
  createdAt: string;
};

export type DebugEventPage = {
  events: DebugEvent[];
  nextCursor: number | null;
};

export type DebugJob = {
  id: string;
  canvasId: string;
  kind: CodeKind;
  cardId: string | null;
  title: string;
  startedAt: number;
};
