import type { CardRun, LeanDiagnostic } from "shared";

export const OUTPUT_CHARS = 20_000;
const ERROR_CHARS = 4_000;
const MESSAGE_CHARS = 1_500;
const LINE_LIST = 12;

export function clipMiddle(text: string, max: number, more = "") {
  if (text.length <= max) {
    return text;
  }
  const head = Math.floor((max * 2) / 3);
  const tail = max - head;
  return `${text.slice(0, head)}\n... [${text.length - max} chars omitted${more}] ...\n${text.slice(-tail)}`;
}

const LINTER = /set_option (linter\.[\w.]+) false/;

const where = (d: LeanDiagnostic) => `${d.line}:${d.column}`;

const lineList = (lines: number[]) =>
  lines.length > LINE_LIST
    ? `${lines.slice(0, LINE_LIST).join(", ")}, …`
    : lines.join(", ");

export function condenseDiagnostics(diagnostics: LeanDiagnostic[]): string {
  const kept: string[] = [];
  const linters = new Map<string, number[]>();
  let modules = 0;

  for (const d of diagnostics) {
    const linter = d.severity === "warning" && d.message.match(LINTER)?.[1];

    if (linter) {
      linters.set(linter, [...(linters.get(linter) ?? []), d.line]);
    } else if (d.severity === "warning" && d.message.startsWith("[module ")) {
      modules++;
    } else if (d.severity === "warning" && /deprecated/.test(d.message)) {
      kept.push(`${where(d)} warning: ${d.message.split("\n")[0]}`);
    } else {
      const max = d.severity === "error" ? ERROR_CHARS : MESSAGE_CHARS;
      kept.push(`${where(d)} ${d.severity}: ${clipMiddle(d.message, max)}`);
    }
  }

  if (linters.size > 0) {
    kept.push(
      `style linter warnings (do not affect correctness): ${[...linters]
        .map(
          ([name, lines]) =>
            `${name.replace(/^linter\./, "")} ×${lines.length} (line ${lineList(lines)})`,
        )
        .join("; ")}`,
    );
  }
  if (modules > 0) {
    kept.push(
      `${modules} warning${modules > 1 ? "s" : ""} from building imported modules omitted (deprecations and style).`,
    );
  }
  return kept.join("\n");
}

const isLean = (run: CardRun) => run.diagnostics !== undefined;

export function runSections(
  run: CardRun,
  max = OUTPUT_CHARS,
  more = "",
): [string, string][] {
  const sections: [string, string][] = [];
  const diagnostics = run.diagnostics ?? [];
  const stdout = run.output.stdout.trim();
  const stderr = run.output.stderr.trim();

  if (stdout && (!isLean(run) || diagnostics.length === 0)) {
    sections.push(["stdout", stdout]);
  }
  if (stderr) {
    sections.push(["stderr", stderr]);
  }
  if (diagnostics.length > 0) {
    sections.push(["diagnostics", condenseDiagnostics(diagnostics)]);
  }

  const each = Math.floor(max / Math.max(sections.length, 1));
  return sections.map(([heading, body]) => [
    heading,
    clipMiddle(body, each, more),
  ]);
}

export const rawOutput = (run: CardRun) =>
  [run.output.stdout, run.output.stderr].filter((s) => s.trim()).join("\n");

const short = (hash: string) => hash.slice(0, 12);

export function runDetails(run: CardRun): string[] {
  const lines: string[] = [];
  const { stats, artifacts, checkpoint, batch } = run;

  if (stats?.peakMemoryMb !== undefined || stats?.cpuSeconds !== undefined) {
    lines.push(
      `resources: ${[
        stats.peakMemoryMb !== undefined &&
          `peak memory ${stats.peakMemoryMb} MB`,
        stats.cpuSeconds !== undefined && `CPU ${stats.cpuSeconds} s`,
      ]
        .filter(Boolean)
        .join(" · ")}${batch ? " (peak of the batch, total CPU)" : ""}`,
    );
  }
  if (batch?.length) {
    const failed = batch
      .map((b, i) => ({ ...b, i }))
      .filter((b) => !b.ok)
      .map((b) => `${b.i + 1} ${JSON.stringify(b.params)} (${b.badge})`);
    lines.push(
      `batch: ${batch.filter((b) => b.ok).length}/${batch.length} passed${failed.length ? `; failed: ${failed.slice(0, 10).join(", ")}${failed.length > 10 ? ", …" : ""}` : ""}`,
    );
  }
  if (checkpoint) {
    lines.push(
      `checkpoint: ${checkpoint.resumed ? "resumed from a checkpoint" : "started fresh"}, saved ${checkpoint.saved} time${checkpoint.saved === 1 ? "" : "s"}`,
    );
  }
  if (artifacts) {
    const list = (refs: { name: string; hash: string }[]) =>
      refs.map((r) => `${r.name} (${short(r.hash)})`).join(", ");
    const parts = [
      artifacts.saved.length && `saved ${list(artifacts.saved)}`,
      artifacts.loaded.length && `loaded ${list(artifacts.loaded)}`,
      artifacts.verified.length && `verified ${list(artifacts.verified)}`,
    ].filter(Boolean);
    if (parts.length) {
      lines.push(`artifacts: ${parts.join("; ")}`);
    }
    for (const note of artifacts.notes ?? []) {
      lines.push(`artifacts: ${note}`);
    }
  }
  return lines;
}
