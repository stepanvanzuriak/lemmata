import { isIP } from "node:net";
import { VERSION } from "shared/version";

export type FetchFn = typeof fetch;

export const TIMEOUT_MS = 30_000;
export const USER_AGENT = `Lemmata/${VERSION}`;

export class SourceError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SourceError";
  }
}

const PRIVATE_V4 = [
  /^0\./,
  /^10\./,
  /^127\./,
  /^169\.254\./,
  /^172\.(1[6-9]|2\d|3[01])\./,
  /^192\.168\./,
  /^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./,
];

/**
 * Refuse URLs an agent could use to reach the user's own machine or network.
 * Literal addresses and local names only: this is a guard against mistakes and
 * casual misuse, not a defence against DNS rebinding.
 */
export function assertPublicUrl(raw: string): URL {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new SourceError(`"${raw}" is not a URL.`);
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") {
    throw new SourceError(
      `Only http(s) links can be fetched, not ${url.protocol}`,
    );
  }
  if (url.username || url.password) {
    throw new SourceError("Links with credentials in them are refused.");
  }

  const host = url.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  const local =
    host === "localhost" ||
    host.endsWith(".localhost") ||
    host.endsWith(".local") ||
    host.endsWith(".internal") ||
    !host.includes(".") ||
    (isIP(host) === 4 && PRIVATE_V4.some((re) => re.test(host))) ||
    (isIP(host) === 6 &&
      (host === "::1" ||
        host === "::" ||
        /^f[cd]/.test(host) ||
        /^fe[89ab]/.test(host) ||
        host.startsWith("::ffff:")));

  if (local) {
    throw new SourceError(
      `${url.hostname} is a local or private address; only public sources can be fetched.`,
    );
  }
  return url;
}

export type Fetched = {
  url: string;
  contentType: string;
  bytes: Uint8Array;
};

export type HttpOptions = {
  maxBytes: number;
  headers?: Record<string, string>;
  /** What to call the source in errors, e.g. "GitHub". */
  what?: string;
  timeoutMs?: number;
};

/** GET a public URL, following redirects only to public hosts, within a byte limit. */
export async function fetchPublic(
  fetchFn: FetchFn,
  raw: string,
  { maxBytes, headers = {}, what, timeoutMs = TIMEOUT_MS }: HttpOptions,
): Promise<Fetched> {
  let url = assertPublicUrl(raw);
  const name = what ?? url.hostname;
  const signal = AbortSignal.timeout(timeoutMs);

  for (let hop = 0; hop < 5; hop++) {
    let res: Response;
    try {
      res = await fetchFn(url, {
        headers: { "User-Agent": USER_AGENT, ...headers },
        redirect: "manual",
        signal,
      });
    } catch (error) {
      throw new SourceError(
        `${name} is unreachable (${error instanceof Error ? error.message : String(error)}).`,
      );
    }

    const location = res.headers.get("location");

    if (res.status >= 300 && res.status < 400 && location) {
      url = assertPublicUrl(new URL(location, url).toString());
      continue;
    }
    if (!res.ok) {
      throw new HttpStatusError(name, res.status);
    }

    const declared = Number(res.headers.get("content-length") ?? 0);

    if (declared > maxBytes) {
      throw new SourceError(
        `${url} is too large to fetch (${Math.ceil(declared / 1024 / 1024)} MB; the limit is ${Math.floor(maxBytes / 1024 / 1024)} MB).`,
      );
    }

    return {
      url: url.toString(),
      contentType: (res.headers.get("content-type") ?? "").toLowerCase(),
      bytes: await readLimited(res, maxBytes, url.toString()),
    };
  }
  throw new SourceError(`${raw} redirects too many times.`);
}

export class HttpStatusError extends SourceError {
  constructor(
    readonly source: string,
    readonly status: number,
  ) {
    super(`${source} answered ${status}.`);
  }
}

async function readLimited(res: Response, maxBytes: number, url: string) {
  if (!res.body) {
    return new Uint8Array(await res.arrayBuffer());
  }

  const chunks: Uint8Array[] = [];
  let total = 0;

  for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
    total += chunk.length;
    if (total > maxBytes) {
      throw new SourceError(
        `${url} is too large to fetch (the limit is ${Math.floor(maxBytes / 1024 / 1024)} MB).`,
      );
    }
    chunks.push(chunk);
  }

  const out = new Uint8Array(total);
  let at = 0;
  for (const chunk of chunks) {
    out.set(chunk, at);
    at += chunk.length;
  }
  return out;
}
