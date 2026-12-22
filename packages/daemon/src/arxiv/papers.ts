import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { PaperFormat } from "shared";
import type { ArxivClient } from "./arxiv.js";
import { arxivId } from "./atom.js";
import { cleanTex, sectionsOf, type Section } from "./source.js";
import { pdfSectionsOf } from "../sources/pdf.js";

export type PaperMeta = {
  id: string;
  fetchedAt: string;
  file: string;
  bytes: number;
  files: string[];
  format?: PaperFormat;
  pages?: number;
  /** Where the text came from, for sources other than arXiv. */
  url?: string;
  title?: string;
  authors?: string[];
  abstract?: string;
};

/** A paper's full text: LaTeX, or the text extracted from a PDF. */
export type CachedPaper = { meta: PaperMeta; tex: string; sections: Section[] };

export const papersDir = (workspaceDir: string) =>
  join(workspaceDir, ".lemmata", "papers");

const paperDir = (workspaceDir: string, id: string) =>
  join(papersDir(workspaceDir), id.replace("/", "_"));

const textFile = (format: PaperFormat | undefined) =>
  format === "pdf" ? "source.txt" : "source.tex";

export const sectionsFor = (text: string, format?: PaperFormat) =>
  format === "pdf" ? pdfSectionsOf(text) : sectionsOf(text);

export async function readCachedPaper(
  dir: string,
): Promise<CachedPaper | undefined> {
  try {
    const meta = JSON.parse(
      await readFile(join(dir, "meta.json"), "utf8"),
    ) as PaperMeta;
    const tex = await readFile(join(dir, textFile(meta.format)), "utf8");

    return { meta, tex, sections: sectionsFor(tex, meta.format) };
  } catch {
    return undefined;
  }
}

export async function writeCachedPaper(
  dir: string,
  meta: PaperMeta,
  tex: string,
): Promise<CachedPaper> {
  await mkdir(dir, { recursive: true });
  await Promise.all([
    writeFile(join(dir, textFile(meta.format)), tex),
    writeFile(join(dir, "meta.json"), JSON.stringify(meta, null, 2)),
  ]);

  return { meta, tex, sections: sectionsFor(tex, meta.format) };
}

export async function loadPaper(
  arxiv: ArxivClient,
  workspaceDir: string,
  rawId: string,
  { refresh = false } = {},
): Promise<CachedPaper> {
  const id = arxivId(rawId);
  const dir = paperDir(workspaceDir, id);
  const cached = refresh ? undefined : await readCachedPaper(dir);

  if (cached) {
    return cached;
  }

  const { file, files } = await arxiv.fetchSource(id);
  const tex = cleanTex(new TextDecoder("utf-8").decode(file.data));

  return writeCachedPaper(
    dir,
    {
      id,
      fetchedAt: new Date().toISOString(),
      file: file.name,
      bytes: file.data.length,
      files,
      format: "tex",
    },
    tex,
  );
}
