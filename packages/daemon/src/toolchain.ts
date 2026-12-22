import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import type { MathlibStatus, Toolchain } from "shared";
import type { CppCompiler } from "./cpp.js";
import type { RunCommand } from "./exec.js";

function version(
  command: string,
  { cwd, timeout = 5000 }: { cwd?: string; timeout?: number } = {},
) {
  return new Promise<string | null>((done) => {
    execFile(
      command,
      ["--version"],
      { cwd, timeout },
      (error, stdout, stderr) => {
        const line = `${stdout}${stderr}`.trim().split("\n")[0];

        done(error || !line ? null : line);
      },
    );
  });
}

let compiler: CppCompiler | null = null;

async function detectCompiler(): Promise<CppCompiler | null> {
  const candidates = [process.env.CXX, "c++", "g++", "clang++"].filter(
    (cmd): cmd is string => Boolean(cmd),
  );

  for (const cmd of candidates) {
    const found = await version(cmd);
    if (found) {
      return { cmd, version: found };
    }
  }
  return null;
}

export const cppCompiler = (): CppCompiler =>
  compiler ?? { cmd: process.env.CXX || "c++", version: null };

export async function detectToolchain(): Promise<Toolchain> {
  const [claude, uv, python, lean, cxx] = await Promise.all([
    version("claude"),
    version("uv"),
    version("python3"),
    version("lean", {
      cwd: mathlibInstalled() ? mathlibDir() : undefined,
      timeout: 30_000,
    }),
    detectCompiler(),
  ]);

  compiler = cxx;
  return { claude, uv, python, lean, cxx: cxx?.version ?? null };
}

export const BASE_PACKAGES = ["numpy", "sympy", "matplotlib", "manim"];

export function pythonCommand(toolchain: Toolchain, packages: string[] = []) {
  if (toolchain.uv) {
    return {
      cmd: "uv",
      args: [
        "run",
        "--no-project",
        "--quiet",
        ...[...new Set([...BASE_PACKAGES, ...packages])].flatMap((name) => [
          "--with",
          name,
        ]),
        "python",
      ],
    };
  }

  return { cmd: "python3", args: [] };
}

export function warmPython(toolchain: Toolchain) {
  const { cmd, args } = pythonCommand(toolchain);

  execFile(cmd, [...args, "-c", "import numpy, sympy, matplotlib, manim"], {
    timeout: 10 * 60_000,
  });
}

const cacheRoot = () =>
  join(process.env.XDG_CACHE_HOME ?? join(homedir(), ".cache"), "lemmata");

export const mathlibDir = () => join(cacheRoot(), "checks");
const mathlibReady = () => join(mathlibDir(), ".lemmata-ready");

export const mathlibInstalled = () => existsSync(mathlibReady());

export function leanCommand(): RunCommand {
  if (mathlibInstalled()) {
    return { cmd: "lake", args: ["env", "lean"], cwd: mathlibDir() };
  }

  return { cmd: "lean", args: [] };
}

function run(cmd: string, args: string[], cwd: string) {
  return new Promise<void>((done, fail) => {
    execFile(
      cmd,
      args,
      { cwd, timeout: 30 * 60_000, maxBuffer: 64 * 1024 * 1024 },
      (error, _stdout, stderr) => {
        if (!error) {
          return done();
        }
        const detail = `${stderr}`.trim().split("\n").slice(-5).join("\n");

        fail(
          new Error(
            `${cmd} ${args.join(" ")} failed${detail ? `:\n${detail}` : ""}`,
          ),
        );
      },
    );
  });
}

let installing: Promise<void> | null = null;
let lastError: string | null = null;

export function mathlibStatus(): MathlibStatus {
  if (mathlibInstalled()) {
    return { state: "ready", error: null };
  }
  if (installing) {
    return { state: "installing", error: null };
  }

  return lastError
    ? { state: "failed", error: lastError }
    : { state: "missing", error: null };
}

async function installMathlib() {
  await mkdir(cacheRoot(), { recursive: true });
  if (!existsSync(join(mathlibDir(), "lakefile.toml"))) {
    await run(
      "lake",
      [
        "+leanprover-community/mathlib4:lean-toolchain",
        "new",
        "checks",
        "math",
      ],
      cacheRoot(),
    );
  }
  await run("lake", ["exe", "cache", "get"], mathlibDir());
  await writeFile(mathlibReady(), "");
}

export function warmLean(toolchain: Toolchain) {
  if (!toolchain.lean || mathlibInstalled()) {
    return Promise.resolve();
  }

  installing ??= installMathlib()
    .then(() => {
      lastError = null;
    })
    .catch((error: unknown) => {
      lastError = error instanceof Error ? error.message : String(error);
    })
    .finally(() => {
      installing = null;
    });

  return installing;
}
