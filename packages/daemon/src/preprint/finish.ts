import { readFile } from "node:fs/promises";
import { join } from "node:path";
import type { CanvasDetail, CanvasNode } from "shared";
import { fieldsOf, ToolRefusal, type RunContext } from "../cards/types.js";
import { figuresDir } from "../runCard.js";
import { coveredIds, preprintCards } from "./coverage.js";
import { htmlIds, htmlIssues, renderHtml } from "./html.js";
import { finalFile, readDraft, saveFile } from "./store.js";
import { texCitations, texIssues, texLabels } from "./tex.js";

const FIGURE = /^figures\/([0-9A-Za-z_-]+)\/(fig-\d+(?:-views)?\.png)$/;
const MAX_LISTED = 40;

const nameOf = (card: CanvasNode) =>
  `[${card.id}] ${card.kind}${fieldsOf(card).label ? ` ${fieldsOf(card).label}` : ""} "${fieldsOf(card).title ?? ""}"`;

const list = (heading: string, items: string[]) =>
  items.length === 0
    ? []
    : [
        `${heading} (${items.length}):`,
        ...items.slice(0, MAX_LISTED).map((item) => `- ${item}`),
        ...(items.length > MAX_LISTED
          ? [`- and ${items.length - MAX_LISTED} more`]
          : []),
      ];

async function loadFigures(
  paths: Set<string>,
  detail: CanvasDetail,
  workspaceDir: string,
) {
  const cards = new Set(detail.nodes.map((node) => node.id));
  const files = new Map<string, Uint8Array>();
  const issues: string[] = [];

  for (const path of paths) {
    const [, cardId, name] = path.match(FIGURE) ?? [];
    const bytes =
      cardId && name && cards.has(cardId)
        ? await readFile(join(figuresDir(workspaceDir, cardId), name)).catch(
            () => null,
          )
        : null;

    if (bytes) {
      files.set(path, bytes);
    } else {
      issues.push(
        `figure ${path} does not exist; use figures/<card id>/fig-1.png of a python card on this canvas`,
      );
    }
  }
  return { files, issues };
}

/** Checks both drafts against the canvas and each other, then writes the files the user downloads. */
export async function finishPreprint({
  dir,
  detail,
  run,
  workspaceDir,
}: {
  dir: string;
  detail: CanvasDetail;
  run: RunContext;
  workspaceDir: string;
}): Promise<string> {
  const [tex, body] = await Promise.all([
    readDraft(dir, "tex"),
    readDraft(dir, "html"),
  ]);

  if (!tex || !body) {
    throw new ToolRefusal(
      `Write both files first with write_preprint; ${!tex ? "tex" : "html"} is empty.`,
    );
  }

  const cards = preprintCards(detail);
  const read = new Set(
    [...(run.reads?.keys() ?? [])].map((key) => key.split("|")[0]),
  );
  const covered = coveredIds(tex);
  const texFigures = [
    ...tex.matchAll(/\\includegraphics(?:\[[^\]]*\])?\{([^}]+)\}/g),
  ].map((m) => m[1]!);
  const htmlFigures = [...body.matchAll(/<img\b[^>]*\ssrc="([^"]+)"/gi)].map(
    (m) => m[1]!,
  );
  const figures = await loadFigures(
    new Set([...texFigures, ...htmlFigures]),
    detail,
    workspaceDir,
  );
  const images = new Map(
    [...figures.files].map(([path, bytes]) => [
      path,
      `data:image/png;base64,${Buffer.from(bytes).toString("base64")}`,
    ]),
  );
  const { html, issues: mathIssues } = renderHtml(body, images);
  const ids = htmlIds(body);
  const problems = [
    ...list(
      "Cards you have not read; read each with get_card",
      cards.filter((card) => !read.has(card.id)).map(nameOf),
    ),
    ...list(
      "Cards the preprint does not account for; use each one and name it in a `% cards: <id>` comment beside the passage",
      cards.filter((card) => !covered.has(card.id)).map(nameOf),
    ),
    ...list("Problems in the tex", texIssues(tex)),
    ...list("Problems in the html", [...htmlIssues(body), ...mathIssues]),
    ...list(
      "In the tex but not in the html; give the matching html element the same id",
      [...texLabels(tex), ...texCitations(tex)].filter((key) => !ids.has(key)),
    ),
    ...list("Problems with figures", figures.issues),
  ];

  if (problems.length > 0) {
    throw new ToolRefusal(
      [
        "Not finished. Fix these and call finish_preprint again.",
        ...problems,
      ].join("\n"),
    );
  }

  for (const [path, bytes] of figures.files) {
    await saveFile(join(dir, path), bytes);
  }
  await saveFile(finalFile(dir, "tex"), tex);
  // Last: its presence is what marks the export as finished.
  await saveFile(finalFile(dir, "html"), html);

  return `Finished: the tex (${tex.length} chars) and the html (${html.length} chars) are ready to download, covering ${cards.length} cards.`;
}
