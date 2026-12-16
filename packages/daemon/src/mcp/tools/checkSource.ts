import { randomUUID } from "node:crypto";
import { rm } from "node:fs/promises";
import { z } from "zod";
import { figuresDir, runSource, type RunnableKind } from "../../runCard.js";
import { runResult } from "./runCard.js";
import { guardResult, packageList, type RegisterTool } from "./shared.js";

const DESCRIPTIONS: Record<RunnableKind, string> = {
  python:
    "Run draft Python without creating or changing a card: a scratchpad for trying code before it goes on the canvas. Runs exactly like a python card (same interpreter, stripped environment, project dir, the project's module cards importable by name, PyPI packages from the packages argument) and returns stdout, stderr and figures. Nothing is saved or shown to the user, so it is not evidence: put a check the argument relies on in a python card and run it with run_card. Stops after 10 minutes; cancel the tool call to stop it early.",
  lean: "Compile draft Lean 4 without creating or changing a card: a scratchpad for iterating on proofs before they go on the canvas. Runs exactly like a lean card (same toolchain and Mathlib, the project's module cards importable by name) and returns diagnostics, sorry and axioms of the first theorem. Use it instead of running lean or lake in a shell. Nothing is saved or shown to the user, so it is not evidence: put the finished proof in a lean card and run it with run_card. Stops after 20 minutes; cancel the tool call to stop it early.",
};

const pythonOnly = <T extends object>(kind: RunnableKind, shape: T) =>
  (kind === "python" ? shape : {}) as T;

const registerCheck =
  (kind: RunnableKind): RegisterTool =>
  (server, { db, run, workspaceDir, toolchain }) => {
    server.registerTool(
      `check_${kind}`,
      {
        description: DESCRIPTIONS[kind],
        inputSchema: {
          source: z.string().min(1),
          ...pythonOnly(kind, {
            packages: packageList
              .optional()
              .describe(
                'PyPI packages to install for this run, as in a python card, e.g. ["scipy"].',
              ),
          }),
          modules: z
            .array(
              z.object({
                name: z.string().trim().min(1),
                source: z.string(),
                ...pythonOnly(kind, {
                  packages: packageList
                    .optional()
                    .describe(
                      "PyPI packages the module needs; default: those of the saved card",
                    ),
                }),
              }),
            )
            .max(20)
            .optional()
            .describe(
              `Draft ${kind} modules, importable by name in place of the saved module cards of the same name (or as new ones), to try a module change before saving it with update_card.`,
            ),
        },
      },
      ({ source, modules, packages }, extra) =>
        guardResult(async () => {
          const key = `check-${randomUUID()}`;
          const dir = figuresDir(workspaceDir, key);

          try {
            const result = await runSource(
              db,
              {
                canvasId: run.canvasId,
                kind,
                source,
                figuresKey: key,
                packages,
                drafts: modules,
              },
              { workspaceDir, toolchain, isolated: true, signal: extra.signal },
            );
            return await runResult(result, dir, [
              "Scratch check: not saved to any card.",
            ]);
          } finally {
            await rm(dir, { recursive: true, force: true });
          }
        }),
    );
  };

export const registerCheckPython = registerCheck("python");
export const registerCheckLean = registerCheck("lean");
