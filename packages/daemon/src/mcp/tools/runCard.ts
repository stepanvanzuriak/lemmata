import { readFile, stat } from "node:fs/promises";
import { join } from "node:path";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import {
  MAX_BATCH_PARAMS,
  MAX_TIMEOUT_MINUTES,
  parsePayload,
  updateNode,
} from "core";
import type { CardFigure, CardRun } from "shared";
import { z } from "zod";
import { describeArtifacts, listArtifacts } from "../../artifacts.js";
import { toCanvasNode } from "../../cards/load.js";
import {
  OUTPUT_CHARS,
  runDetails,
  runSections,
} from "../../cards/runOutput.js";
import { fieldsOf, ToolRefusal } from "../../cards/types.js";
import { projectPaths } from "../../projectFiles.js";
import {
  cardRunsSettled,
  figuresDir,
  isCardRunning,
  liveRun,
  projectDir,
  RUNNABLE_KINDS,
  runCardNode,
} from "../../runCard.js";
import { cardRef, guard, guardResult, type RegisterTool } from "./shared.js";

const MAX_IMAGES = 4;
const MAX_IMAGE_BYTES = 1024 * 1024;
const MAX_WAIT_MINUTES = 10;

type Picture = { figure: CardFigure; file: string };

function picturesOf(figures: CardFigure[]): Picture[] {
  return figures.slice(0, MAX_IMAGES).map((figure) => ({
    figure,
    file: figure.is3d && figure.views ? figure.views : figure.name,
  }));
}

function describeRun(
  run: CardRun | undefined,
  attached: Set<string>,
  notes: string[],
  more = "",
) {
  if (!run) {
    return "No result.";
  }

  const figures = (run.figures ?? []).map(({ name, title, is3d, views }) => {
    const label = title ? `${name} "${title}"` : name;
    const strip = is3d && views && attached.has(views);

    if (strip) {
      return `${label} (3D, 4 angles attached)`;
    }
    return is3d ? `${label} (3D)` : label;
  });

  return [
    `Result: ${run.badge} (${run.ok ? "passed" : "not passed"})`,
    ...runSections(run, OUTPUT_CHARS, more).map(
      ([heading, body]) => `${heading}:\n${body}`,
    ),
    runDetails(run).join("\n"),
    run.profile && `profile (cumulative time):\n${run.profile}`,
    run.axioms?.length && `axioms: ${run.axioms.join(", ")}`,
    figures.length && `figures:\n${figures.join("\n")}`,
    run.output.stopped
      ? "The run was stopped. stdout above is what it printed before; a python card's stderr shows the stack where it stopped."
      : run.output.timedOut &&
        `The run timed out after ${Math.round(run.output.durationMs / 1000)} s. stdout above is what it printed before; a python card's stderr shows the stack where it was killed. Save progress with lemmata.checkpoint(state) (lemmata::checkpoint in C++) so the next run resumes, raise the card's timeout_minutes (up to ${MAX_TIMEOUT_MINUTES}) or make the card cheaper.`,
    notes.length && notes.join("\n"),
  ]
    .filter(Boolean)
    .join("\n\n");
}

export async function runResult(
  run: CardRun | undefined,
  dir: string,
  extraNotes: string[] = [],
  cardId?: string,
): Promise<CallToolResult> {
  const images: CallToolResult["content"] = [];
  const attached = new Set<string>();
  const notes: string[] = [...extraNotes];

  for (const { file } of picturesOf(run?.figures ?? [])) {
    const path = join(dir, file);
    const size = await stat(path)
      .then((s) => s.size)
      .catch(() => null);

    if (size === null) {
      continue;
    }
    if (size > MAX_IMAGE_BYTES) {
      notes.push(`${file} is over 1 MB and was not attached.`);
      continue;
    }

    images.push({
      type: "image",
      data: (await readFile(path)).toString("base64"),
      mimeType: "image/png",
    });
    attached.add(file);
  }

  return {
    content: [
      {
        type: "text",
        text: describeRun(
          run,
          attached,
          notes,
          cardId
            ? `; get_card ${cardId} with field "output" reads all of it`
            : "",
        ),
      },
      ...images,
    ],
  };
}

const paramSet = z.record(z.string(), z.unknown());

const RUN_DESCRIPTION = [
  "Run a python, lean or cpp card and read its output. Runs in a stripped environment with the project folder as working directory; a saved card runs from a snapshot of its source and its full output goes to .lemmata/runs/. By default python and cpp runs stop after 10 minutes and Lean after 20; stop_card ends a run early.",
  `For long computations: timeout_minutes (up to ${MAX_TIMEOUT_MINUTES}) is saved on the card; background returns at once so you can keep working, then wait_card collects the result. lemmata.checkpoint(state) and lemmata.resume(default), in C++ lemmata::checkpoint and lemmata::resume from lemmata.hpp, let a run that timed out continue where it stopped.`,
  `params runs the card once per parameter set, in parallel, and is saved on the card: read the set with lemmata.params() in python or getenv("LEMMATA_PARAM_<name>") in C++. Pass [] to go back to a single run. profile adds a cProfile summary (python) of where the time went.`,
].join(" ");

export const registerRunCard: RegisterTool = (
  server,
  { db, workspaceDir, toolchain, find, run },
) => {
  server.registerTool(
    "run_card",
    {
      description: RUN_DESCRIPTION,
      inputSchema: {
        id: cardRef,
        timeout_minutes: z
          .number()
          .positive()
          .max(MAX_TIMEOUT_MINUTES)
          .optional()
          .describe(
            "How long this card may run, in minutes; saved on the card for later runs",
          ),
        params: z
          .array(paramSet)
          .max(MAX_BATCH_PARAMS)
          .optional()
          .describe(
            'Parameter sets for a batch, e.g. [{"group": 1}, {"group": 2}]; saved on the card. [] clears them.',
          ),
        background: z
          .boolean()
          .optional()
          .describe(
            "Start the run and return at once; collect the result with wait_card",
          ),
        profile: z
          .boolean()
          .optional()
          .describe(
            "Report where the run spends its time (python: cProfile, top functions by cumulative time)",
          ),
      },
    },
    ({ id, timeout_minutes, params, background, profile }) =>
      guardResult(async () => {
        const { card } = await find(id);

        if (!RUNNABLE_KINDS.has(card.kind)) {
          throw new ToolRefusal(`A ${card.kind} card cannot be run.`);
        }
        if (params?.length && card.kind === "lean") {
          throw new ToolRefusal("A lean card cannot run as a batch.");
        }

        const settings = {
          ...(timeout_minutes !== undefined
            ? { timeoutMinutes: timeout_minutes }
            : {}),
          ...(params !== undefined ? { params } : {}),
        };
        if (Object.keys(settings).length > 0) {
          await updateNode(db, card.id, settings);
        }

        const row = await db.query.canvasNode.findFirst({
          where: { id: card.id },
        });
        const running = runCardNode(db, row!, {
          workspaceDir,
          toolchain,
          isolated: true,
          profile,
        });

        if (background) {
          running.catch(() => undefined);
          return {
            content: [
              {
                type: "text",
                text: `Started [${card.id}] in the background. Keep working; wait_card ${card.id} returns its result when it finishes (waiting up to ${MAX_WAIT_MINUTES} minutes per call) and shows what it has printed so far while it runs. stop_card stops it.`,
              },
            ],
          };
        }

        const updated = await running;

        if (!updated) {
          throw new ToolRefusal("The card was deleted while it ran.");
        }

        const root = await projectDir(db, card.canvasId, workspaceDir);
        return runResult(
          (toCanvasNode(updated).payload as { run?: CardRun }).run,
          figuresDir(root, card.id),
          [],
          card.id,
        );
      }),
  );

  server.registerTool(
    "wait_card",
    {
      description: `Wait for a card's run to finish, e.g. one started with run_card background, and read its result. Returns early when the run finishes; after minutes (at most ${MAX_WAIT_MINUTES}) it returns what the run has printed so far, and you can call it again.`,
      inputSchema: {
        id: cardRef,
        minutes: z
          .number()
          .positive()
          .max(MAX_WAIT_MINUTES)
          .optional()
          .describe(`How long to wait; default ${MAX_WAIT_MINUTES}`),
      },
    },
    ({ id, minutes }, extra) =>
      guardResult(async () => {
        const { card } = await find(id);

        if (!RUNNABLE_KINDS.has(card.kind)) {
          throw new ToolRefusal(`A ${card.kind} card does not run.`);
        }

        if (isCardRunning(card.id)) {
          let timer: NodeJS.Timeout | undefined;
          const waited = new Promise<void>((done) => {
            timer = setTimeout(done, (minutes ?? MAX_WAIT_MINUTES) * 60_000);
            extra.signal.addEventListener("abort", () => done(), {
              once: true,
            });
          });

          await Promise.race([cardRunsSettled(card.id), waited]);
          clearTimeout(timer);
        }

        if (isCardRunning(card.id)) {
          const now = liveRun(card.id);
          const elapsed = now
            ? Math.round((Date.now() - now.startedAt) / 1000)
            : null;

          return {
            content: [
              {
                type: "text",
                text: [
                  `Still running${elapsed !== null ? ` after ${elapsed} s` : ""}${now?.batch ? ` · batch ${now.batch.done}/${now.batch.total} done` : ""}. Call wait_card again, or stop_card to stop it.`,
                  now?.tail.trim()
                    ? `printed lately:\n${now.tail.trim()}`
                    : "Nothing printed yet: print progress as you go to see it here.",
                ].join("\n\n"),
              },
            ],
          };
        }

        const row = await db.query.canvasNode.findFirst({
          where: { id: card.id },
        });
        const run = row
          ? (parsePayload(row.payload).run as CardRun | undefined)
          : undefined;
        const root = await projectDir(db, card.canvasId, workspaceDir);

        return runResult(run, figuresDir(root, card.id), [], card.id);
      }),
  );

  server.registerTool(
    "list_artifacts",
    {
      description:
        "List the project's artifacts: results cards saved with lemmata.save(name, obj) for other cards to lemmata.load(name) (lemmata::save and lemmata::load in C++). Each shows its format (pickle is python only; json and raw are shared with C++), hash, the card that saved it, what it was built from, and whether it is verified (a passing run of another card called lemmata.verify(name) on this exact data), unverified, or stale (its card's source or an input changed since, or the run that saved it failed). Rerun the producing card to refresh a stale artifact.",
      inputSchema: {},
    },
    () =>
      guard(async () => {
        const root = await projectDir(db, run.canvasId, workspaceDir);
        const canvas = await db.query.canvas.findFirst({
          where: { id: run.canvasId },
        });
        const canvases = canvas
          ? await db.query.canvas.findMany({
              where: { projectId: canvas.projectId },
            })
          : [];
        const nodes = (
          await Promise.all(
            canvases.map((c) =>
              db.query.canvasNode.findMany({ where: { canvasId: c.id } }),
            ),
          )
        ).flat();
        const byId = new Map(nodes.map((n) => [n.id, toCanvasNode(n)]));
        const list = await listArtifacts(projectPaths(root), (cardId) => {
          const node = byId.get(cardId);
          if (!node) {
            return null;
          }
          const fields = fieldsOf(node);
          return {
            source: String(fields.source ?? ""),
            label: fields.title ? `"${fields.title}"` : `[${cardId}]`,
          };
        });

        return describeArtifacts(list, root);
      }),
  );
};
