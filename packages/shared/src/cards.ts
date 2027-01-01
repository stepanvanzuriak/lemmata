export type NodeKind =
  | "goal"
  | "hypothesis"
  | "route"
  | "statement"
  | "note"
  | "memory"
  | "arxiv"
  | "repository"
  | "literature"
  | "python"
  | "lean"
  | "cpp"
  | "canvas";

export const CODE_KINDS = ["python", "lean", "cpp"] as const;

export type CodeKind = (typeof CODE_KINDS)[number];

export const isCodeKind = (kind: string): kind is CodeKind =>
  (CODE_KINDS as readonly string[]).includes(kind);

export const CODE_LANGUAGE_NAMES: Record<CodeKind, string> = {
  python: "Python",
  lean: "Lean",
  cpp: "C++",
};

export const BRANCHABLE_KINDS: readonly NodeKind[] = [
  "hypothesis",
  "route",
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

export type RoutePayload = BasePayload & {
  kind: "route";
  label: string;
  status: "open" | "claimed" | "submitted" | "needs-work" | "worked" | "failed";
  /** Who carries the route out; agents never work on human ones. */
  assignee?: "ai" | "human";
  taskType?: TaskType;
  criteria?: string;
  resources?: string[];
  submittedAt?: string;
  review?: string;
  reviewedAt?: string;
  agentId?: string;
  claimedBy?: string;
  claimedByRole?: "prover" | "referee";
  progress?: CardProgress;
};

export const TASK_TYPES = [
  "read",
  "derive",
  "prove",
  "compute",
  "explain",
] as const;

export type TaskType = (typeof TASK_TYPES)[number];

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

export type RunStats = {
  peakMemoryMb?: number;
  cpuSeconds?: number;
};

export type BatchRun = {
  params: Record<string, unknown>;
  ok: boolean;
  badge: string;
  exitCode: number | null;
  timedOut: boolean;
  durationMs: number;
  tail: string;
  stats?: RunStats;
};

export type ArtifactRef = { name: string; hash: string };

export type RunArtifacts = {
  saved: ArtifactRef[];
  loaded: ArtifactRef[];
  verified: ArtifactRef[];
  notes?: string[];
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
  stats?: RunStats;
  profile?: string;
  batch?: BatchRun[];
  artifacts?: RunArtifacts;
  checkpoint?: { resumed: boolean; saved: number };
};

export type CodePayload = BasePayload & {
  kind: CodeKind;
  source: string;
  module?: string;
  packages?: string[];
  timeoutMinutes?: number | null;
  params?: Record<string, unknown>[];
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

export const PAPER_PROVIDERS = ["arxiv", "hexagon", "github", "web"] as const;

export type PaperProvider = (typeof PAPER_PROVIDERS)[number];

export type PaperFormat = "tex" | "pdf";

export type PaperPayload = BasePayload & {
  kind: "arxiv";
  provider?: PaperProvider;
  arxivId?: string;
  sourceUrl?: string;
  format?: PaperFormat;
  commit?: string;
  authors?: string[];
  published?: string;
  abstract?: string;
  url?: string;
  source?: {
    fetchedAt: string;
    file: string;
    bytes: number;
    format?: PaperFormat;
    pages?: number;
    sections: { index: number; title: string }[];
  };
};

export type RepositoryVerification = {
  status: "not-run" | "passed" | "failed";
  checkedAt?: string;
  note?: string;
};

export type RepositoryPayload = BasePayload & {
  kind: "repository";
  provider: "github";
  owner: string;
  repo: string;
  url: string;
  ref: string;
  commit: string;
  description?: string;
  license?: string;
  language?: string;
  pinnedAt: string;
  index?: {
    fetchedAt: string;
    files: number;
    bytes: number;
    skipped: number;
    languages: { name: string; files: number }[];
    lean?: { toolchain?: string };
  };
  verification: RepositoryVerification;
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
  | RoutePayload
  | CodePayload
  | CanvasLinkPayload
  | PlainPayload
  | LiteraturePayload
  | PaperPayload
  | RepositoryPayload;
