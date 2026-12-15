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

/** Kinds of card that can be moved to a new canvas, where they become its goal (checked again in core's branchCanvas). */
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
  /** ISO time the card last moved to a settled status (supported, refuted, worked, proved, disproved). */
  settledAt?: string;
};

export type GoalPayload = BasePayload & {
  kind: "goal";
  status: "open" | "proved" | "disproved";
  /** The user dismissed the "Ready to settle" suggestion. */
  settleDismissed?: boolean;
};

/** One result established toward a hypothesis or attack, backed by cards. */
export type ProgressItem = {
  text: string;
  /** Ids of the cards that establish it: passing checks, settled cards or papers. */
  evidence: string[];
};

/** Where work on a hypothesis or attack stands; agents replace it as they go. */
export type CardProgress = {
  established: ProgressItem[];
  remaining: string[];
  next?: string;
  /** Steps the user marked done. Agents' updates keep them and drop them from remaining and next. */
  done?: DoneStep[];
  updatedAt: string;
  /** When established last gained an item: the attack run budget counts from here. */
  advancedAt?: string;
};

/** A step of a card's progress that the user marked done. */
export type DoneStep = {
  text: string;
  /** ISO time the user marked it. */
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
  /** The user dismissed the "Ready to settle" suggestion. */
  settleDismissed?: boolean;
  progress?: CardProgress;
};

/** One concrete route to a hypothesis: an argument or construction to try. */
export type AttackPayload = BasePayload & {
  kind: "attack";
  label: string;
  status: "open" | "claimed" | "worked" | "failed";
  agentId?: string;
  claimedBy?: string;
  claimedByRole?: "prover" | "referee";
  progress?: CardProgress;
};

/** Where a learner's task stands: set, handed in, or reviewed. */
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

/**
 * Work for the human in a learning project: the markdown says what to do, the
 * learner writes the answer, and the Reviewer accepts it or asks for more.
 */
export type TaskPayload = BasePayload & {
  kind: "task";
  label: string;
  status: TaskStatus;
  taskType?: TaskType;
  /** What a complete answer must show. */
  criteria?: string;
  /** Where to look: paper ids, links, card labels. Pointers, not answers. */
  resources?: string[];
  /** The learner's answer, in markdown. */
  answer?: string;
  submittedAt?: string;
  /** The Reviewer's verdict in a few sentences; details go in checked-by notes. */
  review?: string;
  reviewedAt?: string;
};

export type RunOutput = {
  stdout: string;
  stderr: string;
  exitCode: number | null;
  timedOut: boolean;
  /** Stopped on request (stop_card) before it finished. */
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
  /** Set to make the card importable from any card in the project: `import <module>` in Lean or Python. Unique per language within the project. */
  module?: string;
  run?: CardRun;
  /** Epoch ms when the current run started; set only while it executes. */
  runningSince?: number;
};

/** Marks where a branch left this canvas; its status follows the branch's goal. */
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
