import type { GithubPath } from "shared";
import {
  fetchPublic,
  HttpStatusError,
  SourceError,
  type FetchFn,
} from "./http.js";

export const MAX_TARBALL_BYTES = 50 * 1024 * 1024;
const MAX_API_BYTES = 1024 * 1024;
const MAX_REF_SEGMENTS = 4;

export type RepoInfo = {
  owner: string;
  repo: string;
  url: string;
  defaultBranch: string;
  description?: string;
  license?: string;
  language?: string;
};

export type ResolvedPath = { ref: string; commit: string; path: string };

export type GitHubClient = {
  repo: (owner: string, repo: string) => Promise<RepoInfo>;
  /** The full commit sha a branch, tag or sha prefix points at. */
  commit: (owner: string, repo: string, ref: string) => Promise<string>;
  /** Split blob/<ref>/<path> where the ref itself may contain slashes. */
  resolvePath: (path: GithubPath) => Promise<ResolvedPath>;
  file: (
    owner: string,
    repo: string,
    commit: string,
    path: string,
    maxBytes: number,
  ) => Promise<Uint8Array>;
  tarball: (owner: string, repo: string, commit: string) => Promise<Uint8Array>;
};

const API = "https://api.github.com";

class MissingRefError extends SourceError {}

export class HttpGitHubClient implements GitHubClient {
  constructor(
    private readonly fetchFn: FetchFn = fetch,
    private readonly token = process.env.GITHUB_TOKEN,
  ) {}

  private api(path: string, accept = "application/vnd.github+json") {
    return fetchPublic(this.fetchFn, `${API}${path}`, {
      maxBytes: MAX_API_BYTES,
      what: "GitHub",
      headers: {
        Accept: accept,
        "X-GitHub-Api-Version": "2022-11-28",
        ...(this.token ? { Authorization: `Bearer ${this.token}` } : {}),
      },
    }).catch((error: unknown) => {
      if (error instanceof HttpStatusError && error.status === 403) {
        throw new SourceError(
          "GitHub refused the request, probably its rate limit for anonymous use. Wait an hour, or start the daemon with GITHUB_TOKEN set.",
        );
      }
      throw error;
    });
  }

  async repo(owner: string, repo: string): Promise<RepoInfo> {
    let body: {
      name: string;
      owner: { login: string };
      html_url: string;
      default_branch: string;
      description?: string | null;
      license?: { spdx_id?: string | null } | null;
      language?: string | null;
      private?: boolean;
    };
    try {
      const res = await this.api(`/repos/${owner}/${repo}`);
      body = JSON.parse(new TextDecoder().decode(res.bytes)) as typeof body;
    } catch (error) {
      if (error instanceof HttpStatusError && error.status === 404) {
        throw new SourceError(
          `GitHub has no public repository ${owner}/${repo}.`,
        );
      }
      throw error;
    }

    const license = body.license?.spdx_id;

    return {
      owner: body.owner.login,
      repo: body.name,
      url: body.html_url,
      defaultBranch: body.default_branch,
      description: body.description ?? undefined,
      license: license && license !== "NOASSERTION" ? license : undefined,
      language: body.language ?? undefined,
    };
  }

  async commit(owner: string, repo: string, ref: string) {
    try {
      const res = await this.api(
        `/repos/${owner}/${repo}/commits/${encodeURIComponent(ref)}`,
        "application/vnd.github.sha",
      );
      const sha = new TextDecoder().decode(res.bytes).trim();

      if (!/^[0-9a-f]{40}$/.test(sha)) {
        throw new SourceError(`GitHub gave no commit for ${ref}.`);
      }
      return sha;
    } catch (error) {
      if (
        error instanceof HttpStatusError &&
        (error.status === 404 || error.status === 422)
      ) {
        throw new MissingRefError(
          `${owner}/${repo} has no branch, tag or commit "${ref}".`,
        );
      }
      throw error;
    }
  }

  async resolvePath({ owner, repo, rest }: GithubPath) {
    const most = Math.min(rest.length - 1, MAX_REF_SEGMENTS);

    for (let n = 1; n <= most; n++) {
      const ref = rest.slice(0, n).join("/");
      try {
        const commit = await this.commit(owner, repo, ref);
        return { ref, commit, path: rest.slice(n).join("/") };
      } catch (error) {
        if (!(error instanceof MissingRefError)) {
          throw error;
        }
      }
    }
    throw new SourceError(
      `Could not find the branch or tag in github.com/${owner}/${repo}/blob/${rest.join("/")}.`,
    );
  }

  async file(
    owner: string,
    repo: string,
    commit: string,
    path: string,
    maxBytes: number,
  ) {
    const encoded = path.split("/").map(encodeURIComponent).join("/");
    try {
      const res = await fetchPublic(
        this.fetchFn,
        `https://raw.githubusercontent.com/${owner}/${repo}/${commit}/${encoded}`,
        { maxBytes, what: "GitHub" },
      );
      return res.bytes;
    } catch (error) {
      if (error instanceof HttpStatusError && error.status === 404) {
        throw new SourceError(
          `${owner}/${repo} has no file ${path} at ${commit.slice(0, 7)}.`,
        );
      }
      throw error;
    }
  }

  async tarball(owner: string, repo: string, commit: string) {
    const res = await fetchPublic(
      this.fetchFn,
      `https://codeload.github.com/${owner}/${repo}/tar.gz/${commit}`,
      { maxBytes: MAX_TARBALL_BYTES, what: "GitHub", timeoutMs: 120_000 },
    );
    return res.bytes;
  }
}
