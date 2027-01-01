import { parseArxivId } from "./arxiv.js";
import type { PaperFormat } from "./cards.js";
import { parseHexagonId } from "./hexagon.js";

export type GithubPath = {
  owner: string;
  repo: string;
  /** Ref and path, not yet split: a ref can itself contain slashes. */
  rest: string[];
};

export type DetectedSource =
  | { type: "paper"; provider: "arxiv"; arxivId: string }
  | { type: "paper"; provider: "hexagon"; hexagonId: string }
  | {
      type: "paper";
      provider: "github";
      github: GithubPath;
      format: PaperFormat;
    }
  | { type: "paper"; provider: "web"; url: string; format?: PaperFormat }
  | { type: "repository"; owner: string; repo: string; ref?: string };

const NAME = /^[A-Za-z0-9_.-]+$/;

export function formatOfPath(path: string): PaperFormat | undefined {
  const lower = path.toLowerCase().replace(/[?#].*$/, "");

  if (lower.endsWith(".pdf")) {
    return "pdf";
  }
  if (lower.endsWith(".tex") || lower.endsWith(".ltx")) {
    return "tex";
  }
  return undefined;
}

function addScheme(text: string) {
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(text)) {
    return text;
  }
  return /^[\w-]+(\.[\w-]+)+\//.test(text) ? `https://${text}` : undefined;
}

function parseUrl(raw: string) {
  const withScheme = addScheme(raw.trim());

  if (!withScheme) {
    return undefined;
  }
  try {
    return new URL(withScheme);
  } catch {
    return undefined;
  }
}

const segmentsOf = (url: URL) =>
  url.pathname
    .split("/")
    .filter(Boolean)
    .map((s) => decodeURIComponent(s));

export function detectSource(raw: string): DetectedSource | undefined {
  const arxivId = parseArxivId(raw);

  if (arxivId) {
    return { type: "paper", provider: "arxiv", arxivId };
  }

  const hexagonId = parseHexagonId(raw);

  if (hexagonId) {
    return { type: "paper", provider: "hexagon", hexagonId };
  }

  const url = parseUrl(raw);

  if (!url || (url.protocol !== "https:" && url.protocol !== "http:")) {
    return undefined;
  }

  const host = url.hostname.toLowerCase().replace(/^www\./, "");
  const parts = segmentsOf(url);

  if (host === "github.com" && parts.length >= 2) {
    const [owner, rawRepo, mode, ...rest] = parts;
    const repo = rawRepo!.replace(/\.git$/, "");

    if (!NAME.test(owner!) || !NAME.test(repo)) {
      return undefined;
    }
    if ((mode === "blob" || mode === "raw") && rest.length >= 2) {
      const format = formatOfPath(rest.at(-1)!);

      return format
        ? {
            type: "paper",
            provider: "github",
            github: { owner: owner!, repo, rest },
            format,
          }
        : { type: "repository", owner: owner!, repo, ref: rest.join("/") };
    }
    if (mode === "tree" && rest.length >= 1) {
      return { type: "repository", owner: owner!, repo, ref: rest.join("/") };
    }
    if (mode === "commit" && rest.length === 1) {
      return { type: "repository", owner: owner!, repo, ref: rest[0] };
    }
    return { type: "repository", owner: owner!, repo };
  }

  if (host === "raw.githubusercontent.com" && parts.length >= 4) {
    const [owner, repo, ...rest] = parts;
    const format = formatOfPath(rest.at(-1)!);

    if (format && NAME.test(owner!) && NAME.test(repo!)) {
      return {
        type: "paper",
        provider: "github",
        github: { owner: owner!, repo: repo!, rest },
        format,
      };
    }
  }

  return {
    type: "paper",
    provider: "web",
    url: url.toString(),
    format: formatOfPath(url.pathname),
  };
}
