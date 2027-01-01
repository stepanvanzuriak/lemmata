import type { PaperPayload } from "./cards.js";

const HEXAGON_REF =
  /^(?:hexagon:|(?:https?:\/\/)?(?:www\.)?hexagonmath\.org\/(?:abs|pdf|src|api\/v1\/works)\/)(\d{4}\.\d{5})(?:v\d+)?(?:\.pdf)?(?:[/?#].*)?$/i;

export function parseHexagonId(raw: string): string | undefined {
  const id = HEXAGON_REF.exec(raw.trim())?.[1];

  return id && `hexagon:${id}`;
}

export const citePaperId = (id: string) => parseHexagonId(id) ?? `arXiv:${id}`;

export const paperIdOf = (p: Partial<PaperPayload>): string | undefined =>
  p.provider === "hexagon" ? parseHexagonId(p.sourceUrl ?? "") : p.arxivId;
