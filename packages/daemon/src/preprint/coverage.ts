import type { CanvasDetail, CanvasNode } from "shared";
import { fieldsOf, isArchived } from "../cards/types.js";

/** Cards with no research content of their own. */
const SKIPPED = new Set<CanvasNode["kind"]>(["canvas", "memory"]);
const CARD_ID = /\b[0-9A-HJKMNP-TV-Z]{26}\b/g;
const CARDS_COMMENT = /^\s*%\s*cards?:(.*)$/gim;

const idsIn = (text: string) => text.match(CARD_ID) ?? [];

/**
 * The cards a preprint must account for: every card shown on the canvas, the
 * ones linked to the goal first, and each archived card a shown card cites by id.
 */
export function preprintCards(detail: CanvasDetail): CanvasNode[] {
  const byId = new Map(detail.nodes.map((node) => [node.id, node]));
  const shown = detail.nodes.filter(
    (node) => !isArchived(node) && !SKIPPED.has(node.kind),
  );
  const shownIds = new Set(shown.map((node) => node.id));
  const links = new Map<string, string[]>();

  for (const { fromNode, toNode } of detail.edges) {
    links.set(fromNode, [...(links.get(fromNode) ?? []), toNode]);
    links.set(toNode, [...(links.get(toNode) ?? []), fromNode]);
  }

  // A Set keeps insertion order, so walking it while adding is a breadth-first search.
  const ordered = new Set(
    shown.filter((node) => node.kind === "goal").map((node) => node.id),
  );
  for (const id of ordered) {
    for (const next of links.get(id) ?? []) {
      if (shownIds.has(next)) {
        ordered.add(next);
      }
    }
  }
  for (const node of shown) {
    ordered.add(node.id);
  }
  for (const node of shown) {
    const { text, markdown, progress } = fieldsOf(node);

    for (const id of idsIn(JSON.stringify([text, markdown, progress]))) {
      if (byId.has(id)) {
        ordered.add(id);
      }
    }
  }
  return [...ordered].map((id) => byId.get(id)!);
}

/** Card ids named in `% cards: <id>, <id>` comments of the .tex. */
export const coveredIds = (tex: string) =>
  new Set([...tex.matchAll(CARDS_COMMENT)].flatMap((m) => idsIn(m[1]!)));
