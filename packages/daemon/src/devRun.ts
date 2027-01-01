import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const run = promisify(execFile);

export const REPO_ROOT = resolve(
  fileURLToPath(new URL("../../..", import.meta.url)),
);

export const DEV_MAX_TURNS = 150;

export const DEV_TOOLS = ["Read", "Glob", "Grep", "Edit", "Write", "Bash"];

/**
 * No commits, installs or network: only checks and looking around. Edits are
 * allowed by path, see `appSource`.
 */
export const DEV_ALLOWED = [
  "Read",
  "Glob",
  "Grep",
  "Bash(yarn check)",
  "Bash(yarn lint:*)",
  "Bash(yarn typecheck)",
  "Bash(yarn test:*)",
  "Bash(yarn prettier --write:*)",
  ...["status", "diff", "log"].flatMap((command) => [
    `Bash(git ${command}:*)`,
    `Bash(git -C ${REPO_ROOT} ${command}:*)`,
  ]),
];

/** The app's source without its Git data and the workspace of live projects. */
export const appSource = (workspaceDir: string) => ({
  dir: REPO_ROOT,
  except: [join(REPO_ROOT, ".git"), resolve(workspaceDir)],
});

/** Tools that can change files. The shell writes files too. */
export const WRITING_TOOLS = new Set([
  "Edit",
  "Write",
  "Bash",
  "command_execution",
  "file_change",
]);

const MAX_LISTED = 6;

export function appChangeLine(files: string[]) {
  const more = files.length - MAX_LISTED;
  return `App files changed during this run: ${files
    .slice(0, MAX_LISTED)
    .map((file) => `\`${file}\``)
    .join(", ")}${more > 0 ? ` and ${more} more` : ""}`;
}

type Files = Map<string, string>;

/** Every file that differs from HEAD, with a hash of its content. */
export async function dirtyFiles(root = REPO_ROOT): Promise<Files> {
  const { stdout } = await run(
    "git",
    ["status", "--porcelain", "-z", "--no-renames", "--untracked-files=all"],
    { cwd: root, maxBuffer: 64 * 1024 * 1024 },
  );
  const files: Files = new Map();

  for (const entry of stdout.split("\0").filter(Boolean)) {
    const path = entry.slice(3);
    const content = await readFile(join(root, path)).catch(() => null);
    files.set(
      path,
      content ? createHash("sha256").update(content).digest("hex") : "deleted",
    );
  }
  return files;
}

export function changedFiles(before: Files, after: Files): string[] {
  return [...new Set([...before.keys(), ...after.keys()])]
    .filter((path) => before.get(path) !== after.get(path))
    .sort();
}
