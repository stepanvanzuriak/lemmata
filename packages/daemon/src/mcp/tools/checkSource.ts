import { syncCanvas } from "../../folders.js";
import { randomUUID } from "node:crypto";
import { rename, rm } from "node:fs/promises";
import { updateNode } from "core";
import type { CardRun } from "shared";
import { z } from "zod";
import { createCards, updateCard } from "../../cards/apply.js";
import { validateCardLatex } from "../../cards/latex.js";
import { editRight } from "../../cards/rights.js";
import { ToolRefusal } from "../../cards/types.js";
import {
  figuresDir,
  projectDir,
  runSource,
  type RunnableKind,
} from "../../runCard.js";
import { runResult } from "./runCard.js";
import {
  AGENT_EDGE_KINDS,
  cardFields,
  guardResult,
  packageList,
  type RegisterTool,
} from "./shared.js";

const draft = (what: string, returns: string, minutes: number) =>
  `${what} as a draft, exactly as a card would run it (same toolchain, project folder and module cards), and return ${returns}. Nothing is saved or shown to the user, and it is not evidence, unless you pass addCard. Stops after ${minutes} minutes.`;

const DESCRIPTIONS: Record<RunnableKind, string> = {
  python: draft("Run Python", "stdout, stderr and figures", 10),
  cpp: draft(
    "Compile and run C++ (C++20, -O2, lemmata.hpp available)",
    "compile errors or stdout, stderr, peak memory and CPU time",
    10,
  ),
  lean: `${draft(
    "Compile Lean 4",
    "diagnostics, sorry and the axioms of the first theorem",
    20,
  )} Import only the modules you need: \`import Mathlib\` is slow to load.`,
};

const ADD_WHEN = ["passed", "failed", "always"] as const;

const addCardSchema = (kind: RunnableKind) =>
  z
    .object({
      when: z
        .enum(ADD_WHEN)
        .default("always")
        .describe(
          "Add the card only if the run passed, only if it failed, or always",
        ),
      card: z
        .string()
        .optional()
        .describe(
          `An existing ${kind} card of yours to overwrite instead of adding one`,
        ),
      title: cardFields.title.describe(
        "Title of the new card (required unless card is given)",
      ),
      text: cardFields.text,
      markdown: cardFields.markdown,
      tags: cardFields.tags,
      connectFrom: z
        .string()
        .optional()
        .describe("Parent card; default: the run's target or the goal"),
      edgeKind: z
        .enum(AGENT_EDGE_KINDS)
        .optional()
        .describe(
          "Default tested-by; use refuted-by when the run is evidence against the parent",
        ),
    })
    .optional()
    .describe(
      `Save this check as a ${kind} card with this run's result, so it counts as evidence without running again. Not together with modules.`,
    );

type AddCard = z.infer<ReturnType<typeof addCardSchema>>;

const wanted = (when: (typeof ADD_WHEN)[number], ok: boolean) =>
  when === "always" || (when === "passed") === ok;

const withPackages = <T extends object>(kind: RunnableKind, shape: T) =>
  (kind === "lean" ? {} : shape) as T;

const PACKAGES_HELP: Record<RunnableKind, string> = {
  python:
    'PyPI packages to install for this run, as in a python card, e.g. ["scipy"].',
  cpp: 'Libraries to link, as in a cpp card: pkg-config names or the x of -lx, e.g. ["flint"].',
  lean: "",
};

const registerCheck =
  (kind: RunnableKind): RegisterTool =>
  (server, { db, run, workspaceDir, toolchain, find }) => {
    server.registerTool(
      `check_${kind}`,
      {
        description: DESCRIPTIONS[kind],
        inputSchema: {
          source: z.string().min(1),
          ...withPackages(kind, {
            packages: packageList.optional().describe(PACKAGES_HELP[kind]),
          }),
          modules: z
            .array(
              z.object({
                name: z.string().trim().min(1),
                source: z.string(),
                ...withPackages(kind, {
                  packages: packageList
                    .optional()
                    .describe(
                      kind === "cpp"
                        ? "Libraries the module links; default: those of the saved card"
                        : "PyPI packages the module needs; default: those of the saved card",
                    ),
                }),
              }),
            )
            .max(20)
            .optional()
            .describe(
              `Draft ${kind} modules to use instead of the saved ones of the same name, to try a module change before saving it.`,
            ),
          addCard: addCardSchema(kind),
        },
      },
      ({ source, modules, packages, addCard }, ctx) =>
        guardResult(async () => {
          const key = `check-${randomUUID()}`;
          const root = await projectDir(db, run.canvasId, workspaceDir);
          const scratch = figuresDir(root, key);

          if (addCard) {
            if (run.author.role === "export") {
              throw new ToolRefusal("This role cannot add cards.");
            }
            if (modules?.length) {
              throw new ToolRefusal(
                "addCard cannot be combined with draft modules: the card would import the saved module cards, not the drafts. Save the modules with update_card first, or check without addCard.",
              );
            }
            if (addCard.card) {
              if (addCard.connectFrom || addCard.edgeKind) {
                throw new ToolRefusal(
                  "connectFrom and edgeKind are for a new card; link an existing one with connect_cards.",
                );
              }
              const { card } = await find(addCard.card);
              if (card.kind !== kind) {
                throw new ToolRefusal(
                  `addCard.card must be a ${kind} card, not a ${card.kind} card.`,
                );
              }
              if (editRight(card, run.author) !== "all") {
                throw new ToolRefusal(
                  `You may not change the source of "${addCard.card}". Add a new card instead.`,
                );
              }
            } else if (!addCard.title?.trim()) {
              throw new ToolRefusal(
                "addCard needs a title for a new card, or card to save into an existing one.",
              );
            }
            validateCardLatex(addCard);
          }

          const saveCard = async (
            card: NonNullable<AddCard>,
            result: CardRun,
          ) => {
            const { when: _when, card: existing, ...fields } = card;
            const node = existing
              ? await updateCard(db, run, existing, {
                  title: fields.title,
                  text: fields.text,
                  markdown: fields.markdown,
                  tags: fields.tags,
                  source,
                  ...(kind !== "lean" ? { packages: packages ?? [] } : {}),
                })
              : (
                  await createCards(db, run, [
                    { kind, ...fields, title: fields.title!, source, packages },
                  ])
                )[0]!;
            const dir = figuresDir(root, node.id);

            await rm(dir, { recursive: true, force: true });
            if (result.figures?.length) {
              await rename(scratch, dir);
            }
            await syncCanvas(db, workspaceDir, run.canvasId);
            await updateNode(db, node.id, { run: result });
            return { id: node.id, dir, updated: Boolean(existing) };
          };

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
              {
                workspaceDir,
                toolchain,
                isolated: true,
                signal: ctx.mcpReq.signal,
              },
            );
            const outcome = result.ok ? "passed" : "failed";

            if (!addCard) {
              return await runResult(result, scratch, [
                "Scratch check: not saved to any card.",
              ]);
            }
            if (ctx.mcpReq.signal.aborted || !wanted(addCard.when, result.ok)) {
              return await runResult(result, scratch, [
                `The run ${ctx.mcpReq.signal.aborted ? "was stopped" : outcome}, so no card was added (when: ${addCard.when}).`,
              ]);
            }

            try {
              const saved = await saveCard(addCard, result);
              return await runResult(
                result,
                saved.dir,
                [
                  saved.updated
                    ? `The run ${outcome}: saved the source and this result on ${kind} card [${saved.id}]; it needs no run_card.`
                    : `The run ${outcome}: added ${kind} card [${saved.id}] "${addCard.title}" with this result; it needs no run_card.`,
                ],
                saved.id,
              );
            } catch (error) {
              return await runResult(result, scratch, [
                `The run ${outcome}, but the card was not added: ${error instanceof Error ? error.message : String(error)}`,
              ]);
            }
          } finally {
            await rm(scratch, { recursive: true, force: true });
          }
        }),
    );
  };

export const registerCheckPython = registerCheck("python");
export const registerCheckLean = registerCheck("lean");
export const registerCheckCpp = registerCheck("cpp");
