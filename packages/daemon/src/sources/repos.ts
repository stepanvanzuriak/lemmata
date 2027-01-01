import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { dirname, join, posix } from "node:path";
import { gunzipSync } from "node:zlib";
import { parseTar } from "nanotar";
import { clip } from "../cards/describe.js";
import { ToolRefusal } from "../cards/types.js";
import type { GitHubClient } from "./github.js";
import { SourceError } from "./http.js";

const MAX_UNPACKED_BYTES = 400 * 1024 * 1024;
const MAX_FILE_BYTES = 1024 * 1024;
const MAX_FILES = 20_000;
const MAX_TEXT_BYTES = 200 * 1024 * 1024;
export const READ_CHARS = 8_000;
export const MAX_HITS = 30;
const LISTED = 200;
const SKIPPED_DIRS = new Set([
  ".git",
  ".lake",
  "node_modules",
  "__pycache__",
  ".venv",
  "venv",
  "dist",
  "build",
  "target",
  ".mypy_cache",
  ".pytest_cache",
]);

const LANGUAGES: Record<string, string> = {
  lean: "Lean",
  py: "Python",
  ipynb: "Jupyter",
  tex: "LaTeX",
  bib: "BibTeX",
  c: "C",
  h: "C",
  cc: "C++",
  cpp: "C++",
  hpp: "C++",
  rs: "Rust",
  hs: "Haskell",
  agda: "Agda",
  thy: "Isabelle",
  v: "Coq",
  ml: "OCaml",
  jl: "Julia",
  sage: "Sage",
  gap: "GAP",
  g: "GAP",
  mg: "Magma",
  m: "MATLAB",
  js: "JavaScript",
  ts: "TypeScript",
  go: "Go",
  java: "Java",
  md: "Markdown",
  toml: "TOML",
  json: "JSON",
  yml: "YAML",
  yaml: "YAML",
  sh: "Shell",
};

export type RepoFile = { path: string; bytes: number; lines: number };

export type RepoIndex = {
  owner: string;
  repo: string;
  commit: string;
  fetchedAt: string;
  files: RepoFile[];
  bytes: number;
  skipped: number;
  languages: { name: string; files: number }[];
  lean?: { toolchain?: string };
};

export const repoDir = (
  workspaceDir: string,
  owner: string,
  repo: string,
  commit: string,
) =>
  join(
    workspaceDir,
    ".lemmata",
    "repos",
    `${owner.toLowerCase()}_${repo.toLowerCase()}@${commit}`,
  );

const filesDir = (dir: string) => join(dir, "files");

/** A safe relative path inside the repository, or undefined. */
export function safePath(entry: string): string | undefined {
  const [, ...rest] = entry.replace(/\\/g, "/").split("/");
  const path = posix.normalize(rest.join("/"));

  if (
    !path ||
    path === "." ||
    path.startsWith("/") ||
    path.split("/").some((part) => part === ".." || part === "")
  ) {
    return undefined;
  }
  return path;
}

const isBinary = (data: Uint8Array) => data.subarray(0, 8192).includes(0);

const lineCount = (text: string) =>
  text.length === 0 ? 0 : text.split("\n").length;

const languageOf = (path: string) =>
  LANGUAGES[path.split(".").at(-1)?.toLowerCase() ?? ""];

async function readIndex(dir: string): Promise<RepoIndex | undefined> {
  try {
    return JSON.parse(
      await readFile(join(dir, "index.json"), "utf8"),
    ) as RepoIndex;
  } catch {
    return undefined;
  }
}

/**
 * Download a repository at one commit and keep its text files for reading.
 * Nothing here runs the code: files are written as plain, non-executable data.
 */
export async function loadRepository(
  github: GitHubClient,
  workspaceDir: string,
  owner: string,
  repo: string,
  commit: string,
): Promise<{ index: RepoIndex; dir: string }> {
  const dir = repoDir(workspaceDir, owner, repo, commit);
  const cached = await readIndex(dir);

  if (cached) {
    return { index: cached, dir };
  }

  const gz = await github.tarball(owner, repo, commit);
  let tar: Uint8Array;
  try {
    tar = new Uint8Array(
      gunzipSync(gz, { maxOutputLength: MAX_UNPACKED_BYTES }),
    );
  } catch {
    throw new SourceError(
      `${owner}/${repo} is too large to import, or its archive is damaged.`,
    );
  }

  const staging = `${dir}.partial-${process.pid}-${Date.now()}`;
  const files: RepoFile[] = [];
  const counts = new Map<string, number>();
  let bytes = 0;
  let skipped = 0;
  let toolchain: string | undefined;

  await rm(staging, { recursive: true, force: true });

  try {
    for (const entry of parseTar(tar, {
      filter: (e) => e.type === "file",
    })) {
      const path = safePath(entry.name);
      const data = entry.data ?? new Uint8Array();

      if (
        !path ||
        path.split("/").some((part) => SKIPPED_DIRS.has(part)) ||
        data.length > MAX_FILE_BYTES ||
        isBinary(data) ||
        files.length >= MAX_FILES ||
        bytes + data.length > MAX_TEXT_BYTES
      ) {
        skipped++;
        continue;
      }

      const text = new TextDecoder("utf-8").decode(data);
      const target = join(filesDir(staging), path);

      await mkdir(dirname(target), { recursive: true });
      await writeFile(target, text, { mode: 0o644 });

      files.push({ path, bytes: data.length, lines: lineCount(text) });
      bytes += data.length;

      const language = languageOf(path);
      if (language) {
        counts.set(language, (counts.get(language) ?? 0) + 1);
      }
      if (path === "lean-toolchain") {
        toolchain = text.trim() || undefined;
      }
    }

    files.sort((a, b) => a.path.localeCompare(b.path));

    const hasLean =
      toolchain !== undefined ||
      files.some((f) => /^lakefile\.(lean|toml)$/.test(f.path));
    const index: RepoIndex = {
      owner,
      repo,
      commit,
      fetchedAt: new Date().toISOString(),
      files,
      bytes,
      skipped,
      languages: [...counts]
        .map(([name, n]) => ({ name, files: n }))
        .sort((a, b) => b.files - a.files),
      ...(hasLean ? { lean: toolchain ? { toolchain } : {} } : {}),
    };

    await writeFile(join(staging, "index.json"), JSON.stringify(index));
    await rm(dir, { recursive: true, force: true });
    await mkdir(dirname(dir), { recursive: true });
    await rename(staging, dir);

    return { index, dir };
  } catch (error) {
    await rm(staging, { recursive: true, force: true });
    throw error;
  }
}

const readText = (dir: string, path: string) =>
  readFile(join(filesDir(dir), path), "utf8");

function children(index: RepoIndex, prefix: string) {
  const dirs = new Map<string, number>();
  const files: RepoFile[] = [];

  for (const file of index.files) {
    if (prefix && !file.path.startsWith(`${prefix}/`)) {
      continue;
    }
    const rest = prefix ? file.path.slice(prefix.length + 1) : file.path;
    const slash = rest.indexOf("/");

    if (slash === -1) {
      files.push(file);
    } else {
      const name = rest.slice(0, slash);
      dirs.set(name, (dirs.get(name) ?? 0) + 1);
    }
  }
  return { dirs, files };
}

function listing(index: RepoIndex, prefix: string) {
  const { dirs, files } = children(index, prefix);
  const lines = [
    ...[...dirs].map(([name, n]) => `${name}/  (${n} files)`),
    ...files.map((f) => `${f.path.split("/").at(-1)}  (${f.lines} lines)`),
  ];

  return [
    ...lines.slice(0, LISTED),
    ...(lines.length > LISTED ? [`... and ${lines.length - LISTED} more`] : []),
  ].join("\n");
}

const README = /^readme(\.(md|markdown|txt|rst))?$/i;

export async function overviewOf(
  index: RepoIndex,
  dir: string,
  description?: string,
) {
  const readme = index.files.find((f) => README.test(f.path));
  const readmeText = readme ? await readText(dir, readme.path) : undefined;

  return [
    `${index.owner}/${index.repo} at commit ${index.commit}${description ? ` — ${description}` : ""}`,
    `${index.files.length} text files, ${Math.ceil(index.bytes / 1024)} KB${index.skipped ? ` (${index.skipped} binary, large or vendored files skipped)` : ""}.`,
    index.languages.length > 0 &&
      `Languages: ${index.languages
        .slice(0, 6)
        .map((l) => `${l.name} (${l.files})`)
        .join(", ")}`,
    index.lean &&
      `Lean project${index.lean.toolchain ? `, toolchain ${index.lean.toolchain}` : ""}.`,
    `Top level:\n${listing(index, "")}`,
    readmeText && `${readme!.path}:\n${clip(readmeText, 3_000)}`,
    "Call read_repository with path (a file or folder) to read on, or search_repository to find a definition or theorem.",
  ]
    .filter(Boolean)
    .join("\n\n");
}

function suggestions(index: RepoIndex, wanted: string) {
  const lower = wanted.toLowerCase();
  const name = lower.split("/").at(-1)!;

  return index.files
    .filter(
      (f) =>
        f.path.toLowerCase().endsWith(`/${name}`) ||
        f.path.toLowerCase().includes(lower),
    )
    .slice(0, 8)
    .map((f) => f.path);
}

export async function readPathOf(
  index: RepoIndex,
  dir: string,
  rawPath: string,
  { startLine, endLine }: { startLine?: number; endLine?: number } = {},
) {
  const path = rawPath.trim().replace(/^\.?\/+|\/+$/g, "");
  const file = index.files.find((f) => f.path === path);

  if (!file) {
    if (!path || index.files.some((f) => f.path.startsWith(`${path}/`))) {
      return `${path || "/"}:\n${listing(index, path)}`;
    }

    const close = suggestions(index, path);
    throw new ToolRefusal(
      `${index.owner}/${index.repo} has no file or folder "${rawPath}".${close.length > 0 ? ` Did you mean: ${close.join(", ")}?` : " Call read_repository without path for the top level."}`,
    );
  }

  const lines = (await readText(dir, file.path)).split("\n");
  const from = Math.max(1, startLine ?? 1);
  const last = Math.min(lines.length, endLine ?? lines.length);

  if (from > lines.length) {
    throw new ToolRefusal(`${file.path} has only ${lines.length} lines.`);
  }

  const width = String(last).length;
  const out: string[] = [];
  let chars = 0;
  let to = from - 1;

  for (let n = from; n <= last; n++) {
    const line = `${String(n).padStart(width)}  ${lines[n - 1]}`;

    if (chars + line.length > READ_CHARS && out.length > 0) {
      break;
    }
    out.push(line);
    chars += line.length + 1;
    to = n;
  }

  return [
    `${file.path} — lines ${from}–${to} of ${lines.length}`,
    out.join("\n"),
    to < lines.length &&
      `Call read_repository with path "${file.path}" and startLine ${to + 1} for more.`,
  ]
    .filter(Boolean)
    .join("\n\n");
}

const escapeRe = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const DECLARATION =
  "(?:theorem|lemma|def|abbrev|structure|inductive|class|instance|example|axiom|noncomputable def|Theorem|Lemma|Definition|Fixpoint|function|fn|fun|let|val|const|func)";

export async function searchOf(
  index: RepoIndex,
  dir: string,
  query: string,
  { path, max }: { path?: string; max: number },
) {
  const needle = query.trim().toLowerCase();

  if (!needle) {
    throw new ToolRefusal("Give a query to search for.");
  }

  const prefix = path?.trim().replace(/^\.?\/+|\/+$/g, "");
  const scope = index.files.filter(
    (f) => !prefix || f.path === prefix || f.path.startsWith(`${prefix}/`),
  );
  const declaration = new RegExp(
    `^\\s*(?:@\\[[^\\]]*\\]\\s*)?(?:private |protected |public |export |pub |async )*${DECLARATION}\\s+(?:[\\w.']*\\.)?${escapeRe(query.trim())}\\b`,
  );
  type Hit = { path: string; line: number; text: string; decl: boolean };
  const hits: Hit[] = [];
  let total = 0;
  const matchedFiles = new Set<string>();

  for (const file of scope) {
    if (file.path.toLowerCase().includes(needle)) {
      matchedFiles.add(file.path);
    }

    const lines = (await readText(dir, file.path)).split("\n");

    lines.forEach((text, i) => {
      if (!text.toLowerCase().includes(needle)) {
        return;
      }
      total++;
      matchedFiles.add(file.path);
      hits.push({
        path: file.path,
        line: i + 1,
        text: lines
          .slice(Math.max(0, i - 2), i + 3)
          .map((l, k) => `${Math.max(0, i - 2) + 1 + k}  ${l}`)
          .join("\n"),
        decl: declaration.test(text),
      });
    });
  }

  if (hits.length === 0) {
    const named = [...matchedFiles];
    return named.length > 0
      ? `"${query}" occurs in no file's text, but these paths contain it: ${named.slice(0, 10).join(", ")}`
      : `"${query}" does not occur in ${prefix ? `${prefix}/` : `${index.owner}/${index.repo}`}. Try a shorter or different term.`;
  }

  hits.sort((a, b) => Number(b.decl) - Number(a.decl));
  const shown = hits.slice(0, max);

  return [
    `${total} match(es) for "${query}" in ${matchedFiles.size} file(s)${total > shown.length ? `; showing ${shown.length}, definitions first` : ""}:`,
    ...shown.map(
      (h) =>
        `${h.path}:${h.line}${h.decl ? " (definition)" : ""}\n${clip(h.text, 1_200)}`,
    ),
  ].join("\n\n");
}
