import { createHash } from "node:crypto";
import { join } from "node:path";
import type { PaperFormat } from "shared";
import {
  papersDir,
  readCachedPaper,
  writeCachedPaper,
  type CachedPaper,
  type PaperMeta,
} from "../arxiv/papers.js";
import {
  cleanTex,
  isGzip,
  mainTexOf,
  texMetaOf,
  unpackSource,
} from "../arxiv/source.js";
import type { GitHubClient } from "./github.js";
import {
  fetchPublic,
  SourceError,
  type FetchFn,
  type Fetched,
} from "./http.js";
import { isPdf, pdfText } from "./pdf.js";

export const MAX_PAPER_BYTES = 30 * 1024 * 1024;
export const MAX_TEXT_BYTES = 4 * 1024 * 1024;

export type WebClient = {
  get: (url: string, maxBytes: number) => Promise<Fetched>;
};

export class HttpWebClient implements WebClient {
  constructor(private readonly fetchFn: FetchFn = fetch) {}

  get(url: string, maxBytes: number) {
    return fetchPublic(this.fetchFn, url, {
      maxBytes,
      headers: {
        Accept: "application/pdf, application/x-tex, text/*;q=0.9, */*;q=0.5",
      },
    });
  }
}

/** Where a non-arXiv paper's text comes from. */
export type ExternalPaper =
  | {
      provider: "github";
      owner: string;
      repo: string;
      commit: string;
      path: string;
      format: PaperFormat;
    }
  | { provider: "web"; url: string; format?: PaperFormat };

export const githubBlobUrl = (p: {
  owner: string;
  repo: string;
  commit: string;
  path: string;
}) =>
  `https://github.com/${p.owner}/${p.repo}/blob/${p.commit}/${p.path
    .split("/")
    .map(encodeURIComponent)
    .join("/")}`;

export const sourceUrlOf = (paper: ExternalPaper) =>
  paper.provider === "github" ? githubBlobUrl(paper) : paper.url;

const dirOf = (workspaceDir: string, paper: ExternalPaper) =>
  join(
    papersDir(workspaceDir),
    `${paper.provider}-${createHash("sha256").update(sourceUrlOf(paper)).digest("hex").slice(0, 16)}`,
  );

type Decoded = Pick<
  PaperMeta,
  "file" | "files" | "format" | "pages" | "title" | "authors" | "abstract"
> & { tex: string };

/**
 * Turn downloaded bytes into paper text: a PDF, a gzipped LaTeX tarball (as
 * arXiv and many journals ship them) or a single LaTeX file.
 */
export async function decodePaper(
  bytes: Uint8Array,
  {
    name,
    contentType = "",
    hint,
  }: { name: string; contentType?: string; hint?: PaperFormat },
): Promise<Decoded> {
  if (isPdf(bytes)) {
    const pdf = await pdfText(bytes);

    if (pdf.text.replace(/\[page \d+\]/g, "").trim().length < 200) {
      throw new SourceError(
        "The PDF has almost no extractable text (it may be scanned images). Find a LaTeX or text version.",
      );
    }
    return {
      tex: pdf.text,
      file: name,
      files: [name],
      format: "pdf",
      pages: pdf.pages,
      title: pdf.title,
      authors: pdf.authors,
    };
  }

  if (isGzip(bytes)) {
    let main;
    let files;
    try {
      files = unpackSource(bytes);
      main = mainTexOf(files);
    } catch {
      throw new SourceError("The archive could not be unpacked.");
    }
    if (!main) {
      throw new SourceError("The archive holds no .tex file.");
    }
    if (main.data.length > MAX_TEXT_BYTES) {
      throw new SourceError("The main TeX file is too large.");
    }
    const tex = cleanTex(new TextDecoder("utf-8").decode(main.data));

    return {
      tex,
      file: main.name,
      files: files.map((f) => f.name),
      format: "tex",
      ...texMetaOf(tex),
    };
  }

  if (hint === "pdf") {
    throw new SourceError("The link was meant to be a PDF but is not one.");
  }
  if (contentType.includes("text/html") && hint !== "tex") {
    throw new SourceError(
      "That link is a web page, not a paper. Give the link to the PDF or the LaTeX source instead.",
    );
  }
  if (bytes.length > MAX_TEXT_BYTES) {
    throw new SourceError("The LaTeX file is too large.");
  }

  const text = new TextDecoder("utf-8").decode(bytes);

  if (
    hint !== "tex" &&
    !/\\documentclass|\\begin\{document\}|\\section\b/.test(text)
  ) {
    throw new SourceError(
      "That link is neither a PDF nor LaTeX. Give the link to the PDF or the LaTeX source instead.",
    );
  }

  const tex = cleanTex(text);

  return { tex, file: name, files: [name], format: "tex", ...texMetaOf(tex) };
}

async function download(
  clients: { github: GitHubClient; web: WebClient },
  paper: ExternalPaper,
): Promise<Decoded> {
  if (paper.provider === "github") {
    const bytes = await clients.github.file(
      paper.owner,
      paper.repo,
      paper.commit,
      paper.path,
      MAX_PAPER_BYTES,
    );

    return decodePaper(bytes, {
      name: paper.path.split("/").at(-1)!,
      hint: paper.format,
    });
  }

  const res = await clients.web.get(paper.url, MAX_PAPER_BYTES);
  const name =
    new URL(res.url).pathname.split("/").filter(Boolean).at(-1) ?? "paper";

  return decodePaper(res.bytes, {
    name,
    contentType: res.contentType,
    hint: paper.format,
  });
}

/** Fetch (or read from the workspace cache) a paper that is not on arXiv. */
export async function loadExternalPaper(
  clients: { github: GitHubClient; web: WebClient },
  workspaceDir: string,
  paper: ExternalPaper,
  { refresh = false } = {},
): Promise<CachedPaper> {
  const dir = dirOf(workspaceDir, paper);
  const cached = refresh ? undefined : await readCachedPaper(dir);

  if (cached) {
    return cached;
  }

  const { tex, ...decoded } = await download(clients, paper);
  const url = sourceUrlOf(paper);

  return writeCachedPaper(
    dir,
    {
      id: url,
      url,
      fetchedAt: new Date().toISOString(),
      bytes: new TextEncoder().encode(tex).length,
      ...decoded,
    },
    tex,
  );
}
