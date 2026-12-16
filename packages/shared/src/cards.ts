export type NodeKind =
  | "goal"
  | "hypothesis"
  | "attack"
  | "statement"
  | "note"
  | "memory"
  | "arxiv"
  | "literature"
  | "python"
  | "lean"
  | "canvas"
  | "task";

export const BRANCHABLE_KINDS: readonly NodeKind[] = [
  "hypothesis",
  "attack",
  "statement",
  "note",
];

export type Archived = {
  at: string;
  by?: string;
  reason?: string;
};

export type Resolved = {
  at: string;
  by?: string;
  reason?: string;
};

export type BasePayload = {
  title: string;
  tags?: string[];
  text?: string;
  markdown?: string;
  author?: string;
  archived?: Archived | null;
  settledAt?: string;
};

export type GoalPayload = BasePayload & {
  kind: "goal";
  status: "open" | "proved" | "disproved";
  settleDismissed?: boolean;
};

export type ProgressItem = {
  text: string;
  evidence: string[];
};

export type CardProgress = {
  established: ProgressItem[];
  remaining: string[];
  next?: string;
  done?: DoneStep[];
  updatedAt: string;
  advancedAt?: string;
};

export type DoneStep = {
  text: string;
  at: string;
};

export type HypothesisPayload = BasePayload & {
  kind: "hypothesis";
  label: string;
  status: "open" | "claimed" | "supported" | "refuted";
  agentId?: string;
  claimedBy?: string;
  claimedByRole?: "prover" | "referee";
  settledBy?: string;
  settleDismissed?: boolean;
  progress?: CardProgress;
};

export type AttackPayload = BasePayload & {
  kind: "attack";
  label: string;
  status: "open" | "claimed" | "worked" | "failed";
  agentId?: string;
  claimedBy?: string;
  claimedByRole?: "prover" | "referee";
  progress?: CardProgress;
};

export const TASK_STATUSES = [
  "todo",
  "submitted",
  "accepted",
  "needs-work",
] as const;

export type TaskStatus = (typeof TASK_STATUSES)[number];

export const TASK_TYPES = [
  "read",
  "derive",
  "prove",
  "compute",
  "explain",
] as const;

export type TaskType = (typeof TASK_TYPES)[number];

export type TaskPayload = BasePayload & {
  kind: "task";
  label: string;
  status: TaskStatus;
  taskType?: TaskType;
  criteria?: string;
  resources?: string[];
  answer?: string;
  submittedAt?: string;
  review?: string;
  reviewedAt?: string;
};

export type RunOutput = {
  stdout: string;
  stderr: string;
  exitCode: number | null;
  timedOut: boolean;
  stopped?: boolean;
  durationMs: number;
};

export type LeanDiagnostic = {
  line: number;
  column: number;
  severity: "error" | "warning" | "info";
  message: string;
};

export type CardFigure = {
  name: string;
  title: string | null;
  is3d: boolean;
  views: string | null;
};

export type CardRun = {
  ok: boolean;
  output: RunOutput;
  badge: string;
  runAt: string;
  diagnostics?: LeanDiagnostic[];
  axioms?: string[];
  hasSorry?: boolean;
  extraAxioms?: string[];
  figures?: CardFigure[];
};

export type CodePayload = BasePayload & {
  kind: "python" | "lean";
  source: string;
  module?: string;
  packages?: string[];
  run?: CardRun;
  runningSince?: number;
};

export type CanvasLinkPayload = BasePayload & {
  kind: "canvas";
  canvasId: string;
};

export type PlainPayload = BasePayload & {
  kind: "statement" | "note" | "memory";
  resolved?: Resolved | null;
};

export type Paper = {
  id: string;
  title: string;
  authors: string[];
  published: string;
  abstract: string;
  url: string;
  relevance?: string;
  dismissed?: boolean;
};

export type PaperPayload = BasePayload & {
  kind: "arxiv";
  arxivId: string;
  authors?: string[];
  published?: string;
  abstract?: string;
  url?: string;
  source?: {
    fetchedAt: string;
    file: string;
    bytes: number;
    sections: { index: number; title: string }[];
  };
};

export const LITERATURE_VERDICTS = [
  "known",
  "refuted",
  "partial",
  "related",
  "novel",
] as const;

export type LiteratureVerdict = (typeof LITERATURE_VERDICTS)[number];

export type LiteraturePayload = BasePayload & {
  kind: "literature";
  target?: string;
  queries?: string[];
  verdict?: LiteratureVerdict;
  papers?: Paper[];
  suggestions?: string[];
  checkedAt?: string;
};

export type NodePayload =
  | GoalPayload
  | HypothesisPayload
  | AttackPayload
  | CodePayload
  | CanvasLinkPayload
  | PlainPayload
  | LiteraturePayload
  | PaperPayload
  | TaskPayload;
