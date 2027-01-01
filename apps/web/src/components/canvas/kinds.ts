import type {
  BasePayload,
  CanvasNode,
  CardProgress,
  CardRun,
  LiteraturePayload,
  NodeKind,
  PaperPayload,
  RepositoryPayload,
  Resolved,
  RoutePayload,
} from "shared";
import { paperIdOf } from "shared";

export type CardFields = Partial<BasePayload> & {
  label?: string;
  status?: string;
  source?: string;
  module?: string;
  packages?: string[];
  timeoutMinutes?: number | null;
  params?: Record<string, unknown>[];
  run?: CardRun;
  runningSince?: number;
  resolved?: Resolved | null;
  progress?: CardProgress;
};

export const fieldsOf = (node: CanvasNode) => node.payload as CardFields;

export const moduleImport = (kind: string, module: string) =>
  kind === "cpp" ? `#include "${module}.hpp"` : `import ${module}`;

export const literatureOf = (node: CanvasNode) =>
  node.payload as Partial<LiteraturePayload>;

export const paperOf = (node: CanvasNode) =>
  node.payload as Partial<PaperPayload>;

export const repositoryOf = (node: CanvasNode) =>
  node.payload as Partial<RepositoryPayload>;

/** The paper's citation and where it links: arXiv:<id>, or its host. */
export function paperCitation(node: CanvasNode) {
  const p = paperOf(node);
  const provider = p.provider ?? "arxiv";

  if (provider === "arxiv") {
    return { label: `arXiv:${p.arxivId ?? ""}`, href: p.url };
  }

  if (provider === "hexagon") {
    return { label: paperIdOf(p) ?? "Hexagon", href: p.url };
  }

  const href = p.url ?? p.sourceUrl;
  let label = provider === "github" ? "GitHub" : "Link";

  try {
    const url = new URL(href ?? "");
    label =
      provider === "github"
        ? url.pathname.split("/").slice(1, 3).join("/")
        : url.hostname.replace(/^www\./, "");
  } catch {
    // keep the generic label
  }
  return {
    label: `${label}${p.format === "pdf" ? " · PDF" : ""}`,
    href,
  };
}

export const routeOf = (node: CanvasNode) =>
  node.payload as Partial<RoutePayload>;

export const isArchived = (node: CanvasNode) =>
  Boolean(fieldsOf(node).archived);

export const KIND_LABELS: Record<NodeKind, string> = {
  goal: "Goal",
  hypothesis: "Hypothesis",
  route: "Route",
  statement: "Statement",
  note: "Note",
  memory: "Memory",
  arxiv: "Paper",
  repository: "Repository",
  literature: "Literature",
  python: "Python",
  lean: "Lean",
  cpp: "C++",
  canvas: "Branch",
};

export const CREATABLE_KINDS = [
  "statement",
  "hypothesis",
  "route",
  "python",
  "lean",
  "cpp",
  "note",
] as const satisfies readonly NodeKind[];

export type CreatableKind = (typeof CREATABLE_KINDS)[number];

export function archivedByRun(nodes: CanvasNode[]) {
  const groups = new Map<string | null, number>();

  for (const node of nodes) {
    const archived = fieldsOf(node).archived;

    if (archived) {
      const by = archived.by ?? null;
      groups.set(by, (groups.get(by) ?? 0) + 1);
    }
  }
  return groups;
}
