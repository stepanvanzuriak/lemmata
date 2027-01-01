import {
  copyFile,
  lstat,
  mkdir,
  readdir,
  readFile,
  unlink,
} from "node:fs/promises";
import { constants } from "node:fs";
import { dirname, join } from "node:path";

async function files(dir: string) {
  const info = await lstat(dir).catch((error) => {
    if (error.code !== "ENOENT") {
      throw error;
    }
  });
  if (!info?.isDirectory()) {
    return [];
  }
  return (await readdir(dir, { withFileTypes: true }))
    .filter((entry) => entry.isFile())
    .map((entry) => entry.name);
}
async function move(from: string, to: string) {
  await mkdir(dirname(to), { recursive: true });
  try {
    await copyFile(from, to, constants.COPYFILE_EXCL);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "EEXIST") {
      return;
    }
    throw error;
  }
  await unlink(from);
}

export async function migrateGeneratedFiles(
  root: string,
  sources: Record<string, string>,
) {
  const oldCards = await files(join(root, "cards"));
  const logs = await files(join(root, "runs"));
  const checkpoints = join(root, "checkpoints");
  const hasStates = await lstat(checkpoints).then(
    (s) => s.isDirectory(),
    () => false,
  );
  for (const [id, name] of Object.entries(sources)) {
    if (!/^[0-9A-HJKMNP-TV-Z]{26}$/.test(id)) {
      continue;
    }
    const suffix = "-" + id.slice(-6).toLowerCase();
    const old = oldCards.filter((file) =>
      file.endsWith(suffix + "." + name.split(".").at(-1)),
    );
    if (old.length === 1) {
      const copy = join(root, "cards", old[0]!);
      const source = join(root, name);
      if (
        copy !== source &&
        (await readFile(copy)).equals(await readFile(source))
      ) {
        await unlink(copy);
      }
    }
    const log = logs.filter((file) => file.endsWith(suffix + ".log"));
    if (log.length === 1) {
      await move(
        join(root, "runs", log[0]!),
        join(root, ".lemmata", "runs", id + ".log"),
      );
    }
    if (hasStates) {
      for (const file of await files(join(checkpoints, id))) {
        if (/^(?:cpp-)?[a-f0-9]{16}\.(pkl|bin|json)$/.test(file)) {
          await move(
            join(checkpoints, id, file),
            join(root, ".lemmata", "checkpoints", id, file),
          );
        }
      }
    }
  }
}
