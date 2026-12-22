import {
  answerNotes,
  isHumanRoute,
  cardStatus,
  isCodeKind,
  type CardRun,
  type CanvasDetail,
  type CanvasNode,
  type LiteraturePayload,
  type PaperPayload,
  type RepositoryPayload,
} from "shared";
import { editRight } from "./rights.js";
import { describeProgress } from "./progress.js";
import { rawOutput, runDetails, runSections } from "./runOutput.js";
import { indexModule, type ModuleLanguage } from "./moduleIndex.js";
import { fieldsOf, isArchived, isResolved, type Author } from "./types.js";

const FULL_CHARS = 8_000;
export const PAGE_CHARS = 20_000;
const PREAMBLE_CHARS = 4_000;
const DETAIL_CHARS = 1_500;
const BRIEF_CHARS = 200;

type Level = "complete" | "full" | "detail" | "brief" | "title";

export const clip = (text: string, max: number) =>
  text.length > max
    ? `${text.slice(0, max)}... [${text.length - max} more chars]`
    : text;

export const PAGED_FIELDS = [
  "text",
  "markdown",
  "source",
  "criteria",
  "review",
  "output",
] as const;
export type PagedField = (typeof PAGED_FIELDS)[number];

const pageHint = (card: CanvasNode, field: PagedField, offset: number) =>
  `get_card ${card.id} with field "${field}" and offset ${offset} reads on`;

const clipPage = (card: CanvasNode, field: PagedField, text: string) =>
  text.length > PAGE_CHARS
    ? `${text.slice(0, PAGE_CHARS)}... [${text.length - PAGE_CHARS} more chars; ${pageHint(card, field, PAGE_CHARS)}]`
    : text;

export function fieldValue(card: CanvasNode, field: PagedField) {
  if (field === "output") {
    const run = (card.payload as { run?: CardRun }).run;
    return run ? rawOutput(run) : undefined;
  }
  const value = fieldsOf(card)[field];
  return typeof value === "string" ? value : undefined;
}

export function describePage(
  card: CanvasNode,
  field: PagedField,
  offset: number,
) {
  const value = fieldValue(card, field);

  if (!value) {
    return `[${card.id}] has no ${field}.`;
  }
  const end = Math.min(offset + PAGE_CHARS, value.length);
  return [
    `[${card.id}] ${field}, chars ${offset}-${end} of ${value.length}:`,
    value.slice(offset, end),
    end < value.length ? `[${pageHint(card, field, end)}]` : "[end]",
  ].join("\n");
}

const nameOf = (card: CanvasNode) =>
  fieldsOf(card).label ?? `"${fieldsOf(card).title ?? card.id}"`;

function moduleOutline(card: CanvasNode, source: string): string[] {
  const language = card.kind as ModuleLanguage;
  const entries = indexModule(source, language);
  const all = source.split("\n");
  const first = Math.min(...entries.map((e) => e.startLine), all.length + 1);
  const preamble = all
    .slice(0, first - 1)
    .join("\n")
    .trim();

  return [
    `  source: ${all.length} lines, ${entries.length} declarations, too long to show whole. get_module_index lists them and get_module_declaration reads one; ${pageHint(card, "source", 0)} through the whole source.`,
    ...(preamble
      ? [
          `  preamble (before the first declaration):\n${clip(preamble, PREAMBLE_CHARS)}`,
        ]
      : []),
  ];
}

function runLines(card: CanvasNode, level: Level): string[] {
  const run = (
    card.payload as {
      run?: CardRun;
    }
  ).run;

  if (!run) {
    return isCodeKind(card.kind) ? ["  run: not run yet"] : [];
  }

  const count = run.figures?.length ?? 0;
  const figures =
    count > 0 && !run.badge.includes("figure")
      ? ` · ${count} figure${count > 1 ? "s" : ""}`
      : "";
  const lines = [`  run: ${run.badge}${figures}`];

  if (level !== "full" && level !== "complete") {
    return lines;
  }
  lines.push(...runDetails(run as CardRun).map((line) => `  ${line}`));
  const more =
    level === "complete" ? `; ${pageHint(card, "output", 0)} raw` : "";
  const sections = runSections(
    run as CardRun,
    level === "complete" ? PAGE_CHARS : FULL_CHARS,
    more,
  );

  if (sections.length > 0) {
    lines.push(
      `  output:\n${sections.map(([heading, body]) => (sections.length > 1 ? `${heading}:\n${body}` : body)).join("\n")}`,
    );
  }
  return lines;
}

function literatureLines(card: CanvasNode, level: Level): string[] {
  if (card.kind !== "literature") {
    return [];
  }

  const p = card.payload as Partial<LiteraturePayload>;
  const papers = (p.papers ?? []).filter((paper) => !paper.dismissed);

  if (!p.checkedAt) {
    return ["  literature: not checked yet"];
  }

  const lines = [
    `  checked: ${p.checkedAt.slice(0, 10)} · ${papers.length} papers`,
  ];

  if (level === "brief") {
    return lines;
  }
  for (const paper of papers) {
    lines.push(
      `  - arXiv:${paper.id} "${paper.title}" (${paper.authors.slice(0, 3).join(", ")}${paper.authors.length > 3 ? " et al." : ""}, ${paper.published.slice(0, 4)}): ${paper.relevance ?? ""}`,
    );
  }
  if (p.suggestions?.length) {
    lines.push("  suggestions:", ...p.suggestions.map((s) => `  - ${s}`));
  }
  return lines;
}

function humanRouteLines(
  card: CanvasNode,
  detail: CanvasDetail,
  level: Level,
  cut: (field: PagedField, text: string) => string,
): string[] {
  if (!isHumanRoute(card)) {
    return [];
  }

  const p = fieldsOf(card);
  const answers = answerNotes(card, detail);

  return [
    `  assigned to: the user${p.taskType ? ` (${p.taskType})` : ""}`,
    p.criteria &&
      level !== "brief" &&
      `  criteria: ${cut("criteria", p.criteria)}`,
    p.resources?.length &&
      level !== "brief" &&
      `  resources: ${p.resources.join("; ")}`,
    `  answer notes: ${answers.map((n) => `[${n.id}]`).join(", ") || "none yet"}`,
    p.review && level !== "brief" && `  review: ${cut("review", p.review)}`,
  ].filter((line): line is string => Boolean(line));
}

function sourceCardLines(card: CanvasNode): string[] {
  if (card.kind === "arxiv") {
    const p = card.payload as Partial<PaperPayload>;
    const provider = p.provider ?? "arxiv";

    return [
      `  paper: ${provider === "arxiv" && p.arxivId ? `arXiv:${p.arxivId}` : (p.url ?? p.sourceUrl ?? "")}${provider === "github" && p.commit ? ` @ ${p.commit.slice(0, 12)}` : ""}${p.format === "pdf" ? " (PDF)" : ""}`,
      p.authors?.length && `  authors: ${p.authors.slice(0, 6).join(", ")}`,
      p.source &&
        `  full text: ${p.source.sections.length} sections, read with read_paper`,
    ].filter((line): line is string => Boolean(line));
  }
  if (card.kind === "repository") {
    const r = card.payload as Partial<RepositoryPayload>;

    return [
      `  repository: ${r.url ?? ""} @ ${r.commit?.slice(0, 12) ?? "?"} (${r.ref ?? ""})${r.license ? ` · ${r.license}` : ""}`,
      r.index &&
        `  files: ${r.index.files} · ${r.index.languages
          .map((l) => l.name)
          .slice(0, 4)
          .join(
            ", ",
          )}${r.index.lean?.toolchain ? ` · ${r.index.lean.toolchain}` : ""}`,
      `  verification: ${r.verification?.status ?? "not-run"}${r.verification?.note ? ` — ${r.verification.note}` : ""}. Read with read_repository and search_repository; importing never runs the code.`,
    ].filter((line): line is string => Boolean(line));
  }
  return [];
}

function describeCard(
  card: CanvasNode,
  detail: CanvasDetail,
  author: Author,
  level: Level,
): string {
  const p = fieldsOf(card);
  const status = cardStatus(card, detail);
  const head = [
    `- [${card.id}] ${card.kind}`,
    p.label,
    `"${p.title ?? ""}"`,
    status && `status: ${status.label}`,
    p.module && `module: ${p.module} (import ${p.module})`,
    p.packages?.length &&
      `${card.kind === "cpp" ? "libraries" : "packages"}: ${p.packages.join(", ")}`,
    typeof p.timeoutMinutes === "number" && `timeout: ${p.timeoutMinutes} min`,
    Array.isArray(p.params) &&
      p.params.length > 0 &&
      `batch: ${p.params.length} parameter sets`,
    p.tags?.length && `topics: ${p.tags.join(", ")}`,
    isResolved(card) && "resolved",
    `you may change: ${editRight(card, author)}`,
  ]
    .filter(Boolean)
    .join(" · ");

  if (level === "title") {
    return head;
  }

  const max = {
    complete: PAGE_CHARS,
    full: FULL_CHARS,
    detail: DETAIL_CHARS,
    brief: BRIEF_CHARS,
  }[level];
  const lines = [head];
  const cut = (field: PagedField, text: string) =>
    level === "complete" ? clipPage(card, field, text) : clip(text, max);
  const bulky = level === "full" || level === "complete";

  if (p.text) {
    lines.push(`  text: ${cut("text", p.text)}`);
  }
  if (p.progress) {
    lines.push(...describeProgress(p.progress, detail, level === "brief"));
  }
  if (p.markdown && level !== "brief") {
    lines.push(`  markdown: ${cut("markdown", p.markdown)}`);
  }
  if (typeof p.source === "string" && p.source && bulky) {
    lines.push(
      ...(p.module && p.source.length > max
        ? moduleOutline(card, p.source)
        : [`  source:\n${cut("source", p.source)}`]),
    );
  }
  lines.push(...runLines(card, level));
  lines.push(...literatureLines(card, level));
  lines.push(...sourceCardLines(card));
  lines.push(...humanRouteLines(card, detail, level, cut));

  return lines.join("\n");
}

function describeLinks(detail: CanvasDetail): string[] {
  const byId = new Map(detail.nodes.map((n) => [n.id, n]));

  return detail.edges.map((e) => {
    const from = byId.get(e.fromNode);
    const to = byId.get(e.toNode);
    return `- ${from ? nameOf(from) : e.fromNode} ${e.kind} ${to ? nameOf(to) : e.toNode}`;
  });
}

export function visibleDetail(detail: CanvasDetail): CanvasDetail {
  const nodes = detail.nodes.filter((n) => !isArchived(n));
  const ids = new Set(nodes.map((n) => n.id));

  return {
    ...detail,
    nodes,
    edges: detail.edges.filter((e) => ids.has(e.fromNode) && ids.has(e.toNode)),
  };
}

export function describeCanvas(
  full: CanvasDetail,
  author: Author,
  focus: string[] = [],
  budget = 60_000,
): string {
  const detail = visibleDetail(full);
  const hidden = full.nodes.length - detail.nodes.length;
  const focusIds = new Set(focus);
  const neighbours = new Set(
    detail.edges.flatMap((e) => {
      if (focusIds.has(e.fromNode)) {
        return [e.toNode];
      }
      if (focusIds.has(e.toNode)) {
        return [e.fromNode];
      }
      return [];
    }),
  );
  const levelOf = (card: CanvasNode): Level => {
    if (isResolved(card)) {
      return "title";
    }
    if (focusIds.has(card.id)) {
      return "full";
    }
    if (focusIds.size === 0 || neighbours.has(card.id)) {
      return "detail";
    }
    return "brief";
  };

  const links = describeLinks(detail);
  const header = [
    `Canvas "${detail.canvas.title}": ${detail.nodes.length} cards, ${links.length} links.`,
    hidden > 0 &&
      `${hidden} archived card${hidden > 1 ? "s are" : " is"} hidden; get_card still reads them by id, and updating or linking one restores it.`,
    `Name cards by id, "goal", label (H2) or exact title.`,
  ]
    .filter(Boolean)
    .join(" ");
  let used = header.length + links.join("\n").length;
  const cards = detail.nodes.map((card) => {
    const text = describeCard(
      card,
      detail,
      author,
      used > budget ? "title" : levelOf(card),
    );
    used += text.length;
    return text;
  });

  return [
    header,
    "",
    "Cards:",
    ...cards,
    "",
    "Links:",
    ...(links.length ? links : ["- none"]),
  ].join("\n");
}

export function describeOne(
  card: CanvasNode,
  detail: CanvasDetail,
  author: Author,
): string {
  const links = describeLinks({
    ...detail,
    edges: detail.edges.filter(
      (e) => e.fromNode === card.id || e.toNode === card.id,
    ),
  });

  const archived = fieldsOf(card).archived;

  return [
    describeCard(card, detail, author, "complete"),
    archived &&
      `  archived${archived.reason ? `: ${archived.reason}` : ""} (hidden from the canvas; updating it, linking it or adding cards under it restores it)`,
    "Links:",
    ...(links.length ? links : ["- none"]),
  ]
    .filter(Boolean)
    .join("\n");
}
