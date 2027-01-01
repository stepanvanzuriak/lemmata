import { setTimeout as sleep } from "node:timers/promises";
import { parseHexagonId, type Paper, type PaperFormat } from "shared";
import { isRawQuery, searchTerms } from "../arxiv/query.js";
import {
  fetchPublic,
  HttpStatusError,
  SourceError,
  type FetchFn,
} from "./http.js";

export const HEXAGON = "https://hexagonmath.org";
const WORKS = `${HEXAGON}/api/v1/works`;
const SPACING_MS = 3_000;
const CACHE_MS = 10 * 60_000;
const PAGE = 100;
const MAX_BYTES = 4 * 1024 * 1024;
const MAX_TERM_CHARS = 48;

export const HEXAGON_NOTE =
  "Hexagon papers are not peer reviewed and many are AI-generated. Before relying on one, recheck the steps you use if possible: read the argument with read_paper, then verify it with a proof, a Lean or Python check, or an independent source. If you cannot, say it is unchecked.";

export type HexagonClient = {
  search: (query: string, max?: number) => Promise<Paper[]>;
  byId: (id: string) => Promise<Paper | undefined>;
  textOf: (id: string) => Promise<{ url: string; format: PaperFormat }>;
};

type Work = {
  identifier: string;
  title: string;
  abstract?: string | null;
  publishedAt?: string | null;
  createdAt?: string | null;
  authors?: { name: string }[];
};

type SourceTree = {
  entryPoint?: string | null;
  files?: { path: string; textual?: boolean; links?: { content?: string } }[];
};

const squash = (text: string) => text.replace(/\s+/g, " ").trim();

const fold = (text: string) =>
  squash(text).normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase();

const toPaper = (work: Work): Paper => ({
  id: `hexagon:${work.identifier}`,
  title: squash(work.title),
  authors: (work.authors ?? []).map(({ name }) => squash(name)),
  published: (work.publishedAt ?? work.createdAt ?? "").slice(0, 10),
  abstract: squash(work.abstract ?? ""),
  url: `${HEXAGON}/abs/${work.identifier}`,
});

function rank(papers: Paper[], terms: string[]) {
  const scored = papers.map((paper) => {
    const title = fold(paper.title);
    const all = `${title} ${fold(paper.abstract)} ${fold(paper.authors.join(" "))}`;

    return {
      paper,
      hits: terms.filter((t) => all.includes(t)).length,
      inTitle: terms.filter((t) => title.includes(t)).length,
    };
  });
  const full = scored.filter(({ hits }) => hits === terms.length);
  const loose =
    terms.length < 3
      ? []
      : scored.filter(({ hits }) => hits >= Math.ceil(terms.length / 2));

  return (full.length > 0 ? full : loose)
    .sort((a, b) => b.hits - a.hits || b.inTitle - a.inTitle)
    .map(({ paper }) => paper);
}

export class HttpHexagonClient implements HexagonClient {
  private readonly cache = new Map<
    string,
    { at: number; body: Promise<unknown> }
  >();
  private next = 0;

  constructor(
    private readonly fetchFn: FetchFn = fetch,
    private readonly spacingMs = SPACING_MS,
  ) {}

  async search(query: string, max = 10) {
    if (isRawQuery(query)) {
      throw new SourceError("Hexagon takes plain words, not arXiv syntax.");
    }

    const found = searchTerms(query).map((t) => t.replaceAll('"', ""));
    const terms = [...new Set(found.map(fold))].filter(Boolean);

    if (terms.length === 0) {
      throw new SourceError("The query has no searchable words.");
    }

    const typed = query.toLowerCase();
    const [first, second] = terms
      .toSorted(
        (a, b) =>
          Number(typed.includes(b)) - Number(typed.includes(a)) ||
          b.length - a.length,
      )
      .map((t) => t.slice(0, MAX_TERM_CHARS));
    const narrow = second
      ? rank(await this.works({ q: first!, abstract: second }), terms)
      : [];
    const papers =
      narrow.length > 0 ? narrow : rank(await this.works({ q: first! }), terms);

    return papers.slice(0, max);
  }

  async byId(id: string) {
    try {
      const { work } = await this.json<{ work?: Work }>(
        `${WORKS}/${this.numberOf(id)}`,
      );

      return work && toPaper(work);
    } catch (error) {
      if (error instanceof HttpStatusError && error.status === 404) {
        return undefined;
      }
      throw error;
    }
  }

  async textOf(id: string): Promise<{ url: string; format: PaperFormat }> {
    const number = this.numberOf(id);
    const pdf = { url: `${HEXAGON}/pdf/${number}`, format: "pdf" as const };

    try {
      const { source } = await this.json<{ source?: SourceTree }>(
        `${WORKS}/${number}/source`,
      );
      const main = source?.files?.find((f) => f.path === source.entryPoint);
      const url = main?.links?.content;

      return main?.textual &&
        /\.(tex|ltx)$/i.test(main.path) &&
        url &&
        parseHexagonId(url) === `hexagon:${number}`
        ? { url, format: "tex" }
        : pdf;
    } catch (error) {
      if (error instanceof HttpStatusError && error.status === 404) {
        return pdf;
      }
      throw error;
    }
  }

  private numberOf(id: string) {
    const parsed = parseHexagonId(id);

    if (!parsed) {
      throw new SourceError(
        `"${id}" is not a Hexagon id. Use one such as hexagon:2612.10975.`,
      );
    }
    return parsed.slice("hexagon:".length);
  }

  private async works(filters: Record<string, string>) {
    const params = new URLSearchParams({ ...filters, limit: String(PAGE) });
    const { works } = await this.json<{ works?: Work[] }>(`${WORKS}?${params}`);

    return (works ?? []).map(toPaper);
  }

  private json<T>(url: string): Promise<T> {
    const hit = this.cache.get(url);

    if (hit && Date.now() - hit.at < CACHE_MS) {
      return hit.body as Promise<T>;
    }

    const body = this.fetchJson(url);
    this.cache.set(url, { at: Date.now(), body });
    body.catch(() => this.cache.delete(url));
    return body as Promise<T>;
  }

  private async fetchJson(url: string): Promise<unknown> {
    const at = Math.max(Date.now(), this.next);
    this.next = at + this.spacingMs;
    await sleep(Math.max(0, at - Date.now()));

    const { bytes } = await fetchPublic(this.fetchFn, url, {
      maxBytes: MAX_BYTES,
      headers: { Accept: "application/json" },
      what: "Hexagon",
    });

    try {
      return JSON.parse(new TextDecoder().decode(bytes));
    } catch {
      throw new SourceError("Hexagon sent an answer that is not JSON.");
    }
  }
}
