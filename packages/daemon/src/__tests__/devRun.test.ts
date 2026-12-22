import { execFileSync } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import {
  appChangeLine,
  appSource,
  changedFiles,
  dirtyFiles,
  REPO_ROOT,
} from "../devRun.js";
import { parseTask } from "../tasks.js";

it("lists only the files a run changed, in an already dirty tree", async () => {
  const dir = await mkdtemp(join(tmpdir(), "lemmata-git-"));
  const git = (...args: string[]) =>
    execFileSync(
      "git",
      ["-c", "user.name=t", "-c", "user.email=t@t", ...args],
      {
        cwd: dir,
      },
    );
  const write = (name: string, text: string) =>
    writeFile(join(dir, name), text);

  git("init", "-q");
  await Promise.all(["a", "b", "c", "d"].map((name) => write(name, "1")));
  git("add", ".");
  git("commit", "-qm", "x");
  await write("a", "mine");
  await write("b", "mine");
  const before = await dirtyFiles(dir);

  await write("b", "agent");
  await write("c", "agent");
  await write("new file", "agent");
  await rm(join(dir, "d"));

  expect(changedFiles(before, await dirtyFiles(dir))).toEqual([
    "b",
    "c",
    "d",
    "new file",
  ]);
});

it("parses /dev only with a request", () => {
  expect(parseTask("/dev add a dark theme")).toMatchObject({
    role: "dev",
    instructions: "add a dark theme",
  });
  expect(parseTask("/dev")).toBeNull();
});

it("shortens a long list of changed files", () => {
  expect(appChangeLine(["a", "b"])).toBe(
    "App files changed during this run: `a`, `b`",
  );
  expect(appChangeLine([..."abcdefgh"])).toContain("and 2 more");
});

it("keeps Git data and the workspace out of the editable source", () => {
  expect(appSource("/w").except).toEqual([join(REPO_ROOT, ".git"), "/w"]);
});
