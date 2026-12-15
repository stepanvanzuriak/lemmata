import type { CardRun, LeanDiagnostic } from "shared";

/** Run output an agent sees in one tool result; get_card field "output" pages through the rest. */
export const OUTPUT_CHARS = 20_000;
const ERROR_CHARS = 4_000;
const MESSAGE_CHARS = 1_500;
const LINE_LIST = 12;

/** Keeps the head and the tail: a run's last lines (a traceback, the final error) matter most. */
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

/**
 * Lean diagnostics without the noise: errors in full, style-linter warnings as counts per linter,
 * and warnings from building imported modules (repeated on every card that imports them) as one line.
 */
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

/** Lean prints its messages to stdout; once parsed into diagnostics they are not shown twice. */
const isLean = (run: CardRun) => run.diagnostics !== undefined;

/** The output sections of a run, condensed and capped, as `[heading, body]` pairs. */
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

  // Share the budget, so one noisy section cannot crowd out the others.
  const each = Math.floor(max / Math.max(sections.length, 1));
  return sections.map(([heading, body]) => [
    heading,
    clipMiddle(body, each, more),
  ]);
}

/** Everything the run printed, uncondensed: what get_card field "output" pages through. */
export const rawOutput = (run: CardRun) =>
  [run.output.stdout, run.output.stderr].filter((s) => s.trim()).join("\n");
