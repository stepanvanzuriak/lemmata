import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import {
  mkdir,
  mkdtemp,
  readdir,
  rename,
  rm,
  stat,
  utimes,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, sep } from "node:path";
import type { LeanDiagnostic, RunOutput } from "shared";
import { runProcess, type RunOptions, type SourceModule } from "./exec.js";
import { LEMMATA_HPP } from "./lemmataCppHelper.js";

export const CPP_FLAGS = ["-std=c++20", "-O2", "-pipe"];
const COMPILE_TIMEOUT_MS = 5 * 60_000;
const BUILD_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const MESSAGE_LINES = 12;

export type CppCompiler = { cmd: string; version: string | null };

export type CppBuild =
  | { ok: true; binary: string; cached: boolean; output: RunOutput }
  | {
      ok: false;
      found: boolean;
      output: RunOutput;
      diagnostics: LeanDiagnostic[];
    };

const DIAGNOSTIC =
  /^(.*?):(\d+):(?:(\d+):)? (fatal error|error|warning|note): (.*)$/;
const INCLUDED_FROM = /^(?:In file included from|\s+from) (.*?):(\d+)[,:]?$/;

const SEVERITY: Record<string, LeanDiagnostic["severity"]> = {
  "fatal error": "error",
  error: "error",
  warning: "warning",
  note: "info",
};

const headerName = (file: string) => file.split(/[\\/]/).pop() ?? file;

export function parseCompilerOutput(
  text: string,
  headers: string[] = [],
): LeanDiagnostic[] {
  const diagnostics: LeanDiagnostic[] = [];
  const known = new Set(headers);
  let current: LeanDiagnostic | null = null;
  let extra = 0;
  let includedAt: number | null = null;

  for (const line of text.split("\n")) {
    const match = line.match(DIAGNOSTIC);
    const from = line.match(INCLUDED_FROM);

    if (from) {
      if (from[1] === "<card>") {
        includedAt = Number(from[2]);
      }
      current = null;
    } else if (match) {
      const header = headerName(match[1]!);
      const inHeader = match[1] !== "<card>" && known.has(header);

      current = {
        line: inHeader ? (includedAt ?? 1) : Number(match[2]),
        column: inHeader ? 0 : Number(match[3] ?? 0),
        severity: SEVERITY[match[4]!]!,
        message: inHeader
          ? `[module ${header.replace(/\.hpp$/, "")} line ${match[2]}] ${match[5]!}`
          : match[5]!,
      };
      extra = 0;
      includedAt = null;
      diagnostics.push(current);
    } else if (current && line.trim() && extra < MESSAGE_LINES) {
      current.message += `\n${line}`;
      extra++;
    }
  }
  return diagnostics;
}

export const moduleHeader = (module: SourceModule) =>
  `#pragma once\n#line 1 "${module.name}.hpp"\n${module.source}\n`;

function pkgConfig(name: string) {
  return new Promise<string[] | null>((done) => {
    execFile(
      "pkg-config",
      ["--cflags", "--libs", name],
      { timeout: 10_000 },
      (error, stdout) =>
        done(error ? null : stdout.trim().split(/\s+/).filter(Boolean)),
    );
  });
}

export async function libraryFlags(libraries: string[]) {
  const flags = await Promise.all(
    libraries.map(async (name) => (await pkgConfig(name)) ?? [`-l${name}`]),
  );
  return flags.flat();
}

async function pruneBuilds(root: string, keep: string) {
  const cutoff = Date.now() - BUILD_TTL_MS;
  const names = await readdir(root).catch(() => [] as string[]);

  await Promise.all(
    names.map(async (name) => {
      const path = join(root, name);
      if (!/^[a-f0-9]{40}$/.test(name) || path === keep) {
        return;
      }
      const info = await stat(path).catch(() => null);
      if (info?.isDirectory() && info.mtimeMs < cutoff) {
        await rm(path, { recursive: true, force: true });
      }
    }),
  );
}

const noOutput = (): RunOutput => ({
  stdout: "",
  stderr: "",
  exitCode: 0,
  timedOut: false,
  durationMs: 0,
});

export async function buildCpp(
  source: string,
  {
    compiler,
    libraries,
    modules = [],
    buildDir,
    cwd,
    signal,
  }: {
    compiler: CppCompiler;
    libraries: string[];
    modules?: SourceModule[];
    buildDir: string;

    cwd?: string;
    signal?: AbortSignal;
  },
): Promise<CppBuild> {
  const libs = await libraryFlags(libraries);
  const hash = createHash("sha1")
    .update(
      JSON.stringify([
        source,
        modules.map((m) => [m.name, m.source]),
        LEMMATA_HPP,
        compiler.cmd,
        compiler.version,
        CPP_FLAGS,
        libs,
      ]),
    )
    .digest("hex");
  const folder = join(buildDir, hash);
  const binary = join(folder, "card");

  if (existsSync(binary)) {
    await utimes(folder, new Date(), new Date()).catch(() => undefined);
    return { ok: true, binary, cached: true, output: noOutput() };
  }

  const scratch = await mkdtemp(join(tmpdir(), "lemmata-cpp-"));
  const include = join(scratch, "include");
  const file = join(scratch, "card.cpp");
  const partial = `${binary}.${process.pid}-${Math.random().toString(36).slice(2)}.tmp`;

  try {
    await mkdir(include, { recursive: true });
    await writeFile(join(include, "lemmata.hpp"), LEMMATA_HPP);
    await Promise.all(
      modules.map((m) =>
        writeFile(join(include, `${m.name}.hpp`), moduleHeader(m)),
      ),
    );
    await writeFile(file, source);
    await mkdir(folder, { recursive: true });

    const output = await runProcess(
      compiler.cmd,
      [
        ...CPP_FLAGS,
        "-fdiagnostics-color=never",
        "-I",
        include,
        "-o",
        partial,
        file,
        ...libs,
      ],
      { timeoutMs: COMPILE_TIMEOUT_MS, cwd, signal },
    );
    const shown = (text: string) =>
      text.replaceAll(file, "<card>").replaceAll(`${include}${sep}`, "");
    const shownOutput = {
      ...output,
      stdout: shown(output.stdout),
      stderr: shown(output.stderr),
    };
    const found = !(
      output.exitCode === null && output.stderr.includes("ENOENT")
    );

    if (output.exitCode !== 0) {
      await rm(partial, { force: true });
      return {
        ok: false,
        found,
        output: found
          ? shownOutput
          : { ...shownOutput, stderr: "C++ compiler not found" },
        diagnostics: parseCompilerOutput(shownOutput.stderr, [
          "lemmata.hpp",
          ...modules.map((m) => `${m.name}.hpp`),
        ]),
      };
    }

    await rename(partial, binary);
    await pruneBuilds(buildDir, folder);
    return { ok: true, binary, cached: false, output: shownOutput };
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
}

const LAUNCHER = `
import json, resource, subprocess, sys
stats, cmd = sys.argv[1], sys.argv[2:]
try:
    code = subprocess.call(cmd)
except KeyboardInterrupt:
    code = 130
usage = resource.getrusage(resource.RUSAGE_CHILDREN)
scale = 1 if sys.platform == "darwin" else 1024
with open(stats, "w") as f:
    json.dump({"peakMemoryMb": round(usage.ru_maxrss * scale / 2**20, 1), "cpuSeconds": round(usage.ru_utime + usage.ru_stime, 2)}, f)
sys.exit(code if code >= 0 else 128 - code)
`;

export function runCppBinary(
  binary: string,
  statsFile: string,
  { python, ...options }: RunOptions & { python: string | null },
) {
  const measured = python && process.platform !== "win32";

  return runProcess(
    measured ? python : binary,
    measured ? ["-c", LAUNCHER, statsFile, binary] : [],
    { timeoutMs: 600_000, ...options },
  );
}
