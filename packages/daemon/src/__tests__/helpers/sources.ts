import type { ArxivClient } from "../../arxiv/arxiv.js";
import type { SourceClients } from "../../cards/paper.js";
import type { GitHubClient } from "../../sources/github.js";
import { SourceError } from "../../sources/http.js";
import type { WebClient } from "../../sources/papers.js";

const offline = () => Promise.reject(new SourceError("offline"));

export const offlineGithub: GitHubClient = {
  repo: offline,
  commit: offline,
  resolvePath: offline,
  file: offline,
  tarball: offline,
};

export const offlineWeb: WebClient = { get: offline };

export const sourcesWith = (
  arxiv: ArxivClient,
  more: Partial<Omit<SourceClients, "arxiv">> = {},
): SourceClients => ({
  arxiv,
  github: offlineGithub,
  web: offlineWeb,
  ...more,
});
