import type { CardRun, LeanDiagnostic } from "shared";
import { expect, it } from "vitest";
import {
  clipMiddle,
  condenseDiagnostics,
  runSections,
} from "../../cards/runOutput.js";

const linter = (line: number, name: string): LeanDiagnostic => ({
  line,
  column: 2,
  severity: "warning",
  message: `This simp argument is unused:\n  foo\nHint: Omit it.\nNote: This linter can be disabled with \`set_option linter.${name} false\``,
});

const leanRun = (diagnostics: LeanDiagnostic[], stdout: string): CardRun => ({
  ok: false,
  badge: "1 error",
  runAt: "2026-01-01",
  output: { stdout, stderr: "", exitCode: 1, timedOut: false, durationMs: 1 },
  diagnostics,
});

it("keeps errors and sorry, counts linter warnings, drops module build noise", () => {
  const text = condenseDiagnostics([
    {
      line: 4,
      column: 0,
      severity: "error",
      message: "unsolved goals\n⊢ False",
    },
    linter(7, "unusedSimpArgs"),
    linter(9, "unusedSimpArgs"),
    linter(12, "unusedVariables"),
    {
      line: 1,
      column: 0,
      severity: "warning",
      message:
        "[module Shared 1:0] `push_neg` has been deprecated.\n```\nmacro ...\n```",
    },
    {
      line: 5,
      column: 0,
      severity: "warning",
      message: "`if_neg` has been deprecated: Use `ite_eq_right` instead\nmore",
    },
    {
      line: 3,
      column: 8,
      severity: "warning",
      message: "declaration uses 'sorry'",
    },
  ]);

  expect(text).toBe(
    [
      "4:0 error: unsolved goals\n⊢ False",
      "5:0 warning: `if_neg` has been deprecated: Use `ite_eq_right` instead",
      "3:8 warning: declaration uses 'sorry'",
      "style linter warnings (do not affect correctness): unusedSimpArgs ×2 (line 7, 9); unusedVariables ×1 (line 12)",
      "1 warning from building imported modules omitted (deprecations and style).",
    ].join("\n"),
  );
});

it("shows Lean messages once, not as stdout and again as diagnostics", () => {
  const error: LeanDiagnostic = {
    line: 2,
    column: 0,
    severity: "error",
    message: "boom",
  };
  const sections = runSections(leanRun([error], "<card>:2:0: error: boom"));

  expect(sections).toEqual([["diagnostics", "2:0 error: boom"]]);
  // Output Lean did not report as a diagnostic is still shown.
  expect(runSections(leanRun([], "uncaught text"))).toEqual([
    ["stdout", "uncaught text"],
  ]);
});

it("caps long output, keeping its head and its tail", () => {
  const text = `HEAD${"x".repeat(50_000)}TAIL`;
  const clipped = clipMiddle(text, 3_000, "; read more");

  expect(clipped.startsWith("HEAD")).toBe(true);
  expect(clipped.endsWith("TAIL")).toBe(true);
  expect(clipped).toContain("chars omitted; read more]");
  expect(clipped.length).toBeLessThan(3_100);
});
