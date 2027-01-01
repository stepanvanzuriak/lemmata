import type { CanvasDetail, CanvasNode } from "shared";
import { fieldsOf, isArchived } from "../cards/types.js";

const SKIPPED = new Set<CanvasNode["kind"]>(["canvas", "memory"]);
const CARD_ID = /\b[0-9A-HJKMNP-TV-Z]{26}\b/g;
const CARDS_COMMENT = /^\s*%\s*cards?:(.*)$/gim;

const idsIn = (text: string) => text.match(CARD_ID) ?? [];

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

export const coveredIds = (tex: string) =>
  new Set([...tex.matchAll(CARDS_COMMENT)].flatMap((m) => idsIn(m[1]!)));
