import { createReadStream } from "node:fs";
import { lstat, mkdir, readdir, writeFile, readFile } from "node:fs/promises";
import { join, dirname } from "node:path";
import { strFromU8, strToU8 } from "fflate";

const artifact =
  /^artifacts\/([A-Za-z0-9][A-Za-z0-9_.-]{0,79})(\.json|\/[a-f0-9]{16}\.(?:json|pkl|bin))$/;
const checkpoint =
  /^\.lemmata\/checkpoints\/([A-Za-z0-9_-]+)\/((?:cpp-)?[a-f0-9]{16}\.(?:json|pkl|bin))$/;
const log = /^\.lemmata\/runs\/([A-Za-z0-9_-]+)\.log$/;

export async function* persistentFiles(root: string, ids: Set<string>) {
  async function* walk(name: string, depth: number): AsyncGenerator<string> {
    const dir = join(root, name);
    const info = await lstat(dir).catch((error) => {
      if (error.code !== "ENOENT") {
        throw error;
      }
    });
    if (!info?.isDirectory()) {
      return;
    }
    for (const item of await readdir(dir, { withFileTypes: true })) {
      const path = name + "/" + item.name;
      if (item.isDirectory() && depth > 0) {
        yield* walk(path, depth - 1);
      }
      if (item.isFile()) {
        yield path;
      }
    }
  }
  for await (const name of walk("artifacts", 0)) {
    const match = artifact.exec(name);
    if (!match || match[2] !== ".json") {
      continue;
    }
    const bytes = await readFile(join(root, name));
    let meta;
    try {
      meta = JSON.parse(bytes.toString("utf8"));
    } catch {
      continue;
    }
    if (
      meta?.name !== match[1] ||
      typeof meta.hash !== "string" ||
      typeof meta.file !== "string"
    ) {
      continue;
    }
    const data = "artifacts/" + meta.file.replaceAll("\\", "/");
    if (
      !artifact.test(data) ||
      !data.startsWith("artifacts/" + meta.name + "/")
    ) {
      continue;
    }
    if (
      !(await lstat(dirname(join(root, data)))).isDirectory() ||
      !(await lstat(join(root, data))).isFile()
    ) {
      throw new Error("Expected artifact data in " + data);
    }
    yield { name, chunks: [bytes] };
    yield { name: data, chunks: createReadStream(join(root, data)) };
  }
  for (const folder of [".lemmata/runs", ".lemmata/checkpoints"]) {
    for await (const name of walk(folder, 1)) {
      const key = (log.exec(name) ?? checkpoint.exec(name))?.[1];
      if (key && ids.has(key)) {
        yield { name, chunks: createReadStream(join(root, name)) };
      }
    }
  }
}

export async function restoreFile(
  root: string,
  name: string,
  data: Uint8Array,
  nodes: Map<string, string>,
  created: string[],
) {
  const entry = artifact.exec(name);
  const run = log.exec(name);
  const state = checkpoint.exec(name);
  if (entry) {
    if (entry[2] === ".json") {
      const meta = JSON.parse(strFromU8(data));
      meta.file = meta.file.replaceAll("\\", "/");
      if (
        meta.name !== entry[1] ||
        !artifact.test("artifacts/" + meta.file) ||
        !meta.file.startsWith(meta.name + "/")
      ) {
        throw new Error("Invalid artifact manifest " + name);
      }
      meta.producer = nodes.get(meta.producer) ?? meta.producer;
      if (meta.verified) {
        meta.verified.by = nodes.get(meta.verified.by) ?? meta.verified.by;
      }
      data = strToU8(JSON.stringify(meta, null, 2));
    }
  } else if (run || state) {
    const key = nodes.get((run ?? state)![1]!);
    if (!key) {
      return;
    }
    name = run
      ? ".lemmata/runs/" + key + ".log"
      : ".lemmata/checkpoints/" + key + "/" + state![2];
  } else {
    return;
  }
  const file = join(root, name);
  await mkdir(dirname(file), { recursive: true });
  await writeFile(file, data, { flag: "wx" });
  created.push(file);
}
