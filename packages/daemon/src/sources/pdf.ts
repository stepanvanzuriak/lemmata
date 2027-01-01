import type { Section } from "../arxiv/source.js";
import { SourceError } from "./http.js";

export const isPdf = (bytes: Uint8Array) =>
  bytes.length > 4 &&
  new TextDecoder().decode(bytes.subarray(0, 5)) === "%PDF-";

export type PdfText = {
  text: string;
  pages: number;
  title?: string;
  authors: string[];
};

const PAGE_MARK = (n: number) => `[page ${n}]`;

/** The PDF's text, page by page, with its title and author where it records them. */
export async function pdfText(bytes: Uint8Array): Promise<PdfText> {
  const { getDocumentProxy, extractText, getMeta } = await import("unpdf");

  try {
    const doc = await getDocumentProxy(new Uint8Array(bytes));
    const [{ totalPages, text }, meta] = await Promise.all([
      extractText(doc, { mergePages: false }),
      getMeta(doc).catch(() => undefined),
    ]);
    const info = (meta?.info ?? {}) as { Title?: unknown; Author?: unknown };
    const title = typeof info.Title === "string" ? info.Title.trim() : "";
    const author = typeof info.Author === "string" ? info.Author.trim() : "";

    return {
      text: text
        .map((page, i) => `${PAGE_MARK(i + 1)}\n${tidy(page)}`)
        .join("\n\n"),
      pages: totalPages,
      title: title || undefined,
      authors: author
        ? author
            .split(/\s*(?:;|,|\band\b)\s*/)
            .filter(Boolean)
            .slice(0, 20)
        : [],
    };
  } catch (error) {
    throw new SourceError(
      `Could not read the PDF (${error instanceof Error ? error.message : String(error)}).`,
    );
  }
}

const tidy = (page: string) =>
  page
    .replace(/[ \t]+/g, " ")
    .replace(/ *\n */g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();

const HEADING =
  /^(?:(?:\d+(?:\.\d+){0,2}\.?|[IVX]+\.|Appendix [A-Z]\.?)\s+[A-Z][^\n]{2,80}|Abstract|Introduction|References|Bibliography|Acknowledg(?:e)?ments)$/;
const THEOREM =
  /^(Theorem|Lemma|Proposition|Corollary|Definition|Conjecture|Claim)\s+(\d+(?:\.\d+)*|[A-Z])\b/;

/**
 * Anchors in extracted PDF text: numbered headings and theorem-like
 * statements. With none, every page is a section.
 */
export function pdfSectionsOf(text: string): Section[] {
  const anchors: { at: number; title: string }[] = [];
  let at = 0;

  for (const line of text.split("\n")) {
    const trimmed = line.trim();
    const heading = trimmed.length <= 90 && HEADING.test(trimmed);
    const theorem = THEOREM.exec(trimmed);

    if (heading) {
      anchors.push({ at, title: trimmed });
    } else if (theorem) {
      anchors.push({ at, title: `${theorem[1]} ${theorem[2]}` });
    }
    at += line.length + 1;
  }

  if (anchors.length === 0) {
    for (const match of text.matchAll(/^\[page (\d+)\]$/gm)) {
      anchors.push({ at: match.index, title: `Page ${match[1]}` });
    }
  }

  return anchors.map((anchor, index) => ({
    index,
    title: anchor.title,
    start: anchor.at,
    end: anchors[index + 1]?.at ?? text.length,
  }));
}
