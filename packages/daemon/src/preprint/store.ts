import { access, mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";

export const PREPRINT_FORMATS = ["tex", "html"] as const;
export type PreprintFormat = (typeof PREPRINT_FORMATS)[number];

const ID = /^[0-9A-Za-z_-]+$/;

const canvasDir = (workspaceDir: string, canvasId: string) =>
  join(workspaceDir, ".lemmata", "preprints", canvasId);

/** One folder per export run, named by the chat message that asked for it, so earlier exports stay. */
export function preprintDir(
  workspaceDir: string,
  canvasId: string,
  requestId: string,
) {
  if (!ID.test(canvasId) || !ID.test(requestId)) {
    throw new Error("bad preprint id");
  }
  return join(canvasDir(workspaceDir, canvasId), requestId);
}

/** What the agent is still writing: the whole .tex, and the .html body. */
export const draftFile = (dir: string, format: PreprintFormat) =>
  join(dir, `draft.${format}`);

/** Written by finish_preprint once every check passes. */
export const finalFile = (dir: string, format: PreprintFormat) =>
  join(dir, `preprint.${format}`);

export const readDraft = (dir: string, format: PreprintFormat) =>
  readFile(draftFile(dir, format), "utf8").catch(() => "");

export async function writeDraft(
  dir: string,
  format: PreprintFormat,
  content: string,
) {
  await mkdir(dir, { recursive: true });
  await writeFile(draftFile(dir, format), content);
}

export async function saveFile(path: string, content: string | Uint8Array) {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, content);
}

export const isFinished = (dir: string) =>
  access(finalFile(dir, "html")).then(
    () => true,
    () => false,
  );

/** Ids of the finished exports of a canvas. */
export async function listPreprints(workspaceDir: string, canvasId: string) {
  if (!ID.test(canvasId)) {
    return [];
  }
  const ids = await readdir(canvasDir(workspaceDir, canvasId)).catch(
    () => [] as string[],
  );
  const finished = await Promise.all(
    ids.map((id) => isFinished(preprintDir(workspaceDir, canvasId, id))),
  );

  return ids.filter((_, index) => finished[index]);
}
