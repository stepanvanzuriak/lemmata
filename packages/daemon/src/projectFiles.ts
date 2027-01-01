import { createHash } from "node:crypto";
import { mkdir, rename, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join, parse, resolve } from "node:path";

export const projectPaths = (root: string) => ({
  root,
  cards: join(root, "cards"),
  modules: join(root, "modules"),
  figures: join(root, "figures"),
  artifacts: join(root, "artifacts"),
  checkpoints: join(root, ".lemmata", "checkpoints"),
  runs: join(root, ".lemmata", "runs"),
  build: join(root, ".lemmata", "build"),
});

export type ProjectPaths = ReturnType<typeof projectPaths>;

export function unsafeProjectDir(dir: string): string | null {
  const full = resolve(dir);

  if (full === parse(full).root) {
    return "the root of the file system";
  }
  if (full === resolve(homedir())) {
    return "your home folder";
  }
  return null;
}

export const unsafeDirMessage = (dir: string, what: string) =>
  `${dir} is ${what}: a project writes cards, figures and artifacts into its folder, so pick or create a folder for this project.`;

export const sourceHash = (source: string) =>
  createHash("sha1").update(source).digest("hex");

export async function writeAtomic(path: string, data: string | Uint8Array) {
  const tmp = `${path}.${process.pid}.${Math.random().toString(36).slice(2)}.tmp`;

  await writeFile(tmp, data);
  await rename(tmp, path);
}

export async function runLogPath(
  paths: ProjectPaths,
  card: { id: string; title: string },
) {
  const name = `${card.id}.log`;

  await mkdir(paths.runs, { recursive: true });

  return join(paths.runs, name);
}

export async function writeRunLog(
  paths: ProjectPaths,
  card: { id: string; title: string },
  text: string,
) {
  await writeAtomic(await runLogPath(paths, card), text);
}
