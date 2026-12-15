import {
  addMessage,
  archiveMessages,
  lastSessionId,
  listAgents,
  listAttempts,
  type CanvasAgent,
  type ChatMessage,
} from "core";
import {
  createAdapter,
  runAttempt,
  type AgentAdapter,
  type RunEvent,
} from "runner";
import type { CanvasDetail, ChatEvent, ChatRequest, RunInfo } from "shared";
import {
  claim,
  ConflictError,
  attackParent,
  expandCommand,
  findTarget,
  parseCommand,
  release,
} from "./agents.js";
import { describeCanvas } from "./cards/describe.js";
import { findCard } from "./cards/find.js";
import { frontierContext, stalledProverRuns } from "./cards/frontier.js";
import { loadDetail } from "./cards/load.js";
import { archiveNodes } from "./cards/archive.js";
import { literatureCardFor } from "./cards/literature.js";
import {
  isArchived,
  isModule,
  type Author,
  type RunContext,
} from "./cards/types.js";
import { memoryPreamble } from "./memory.js";
import { mcpConfigFor, registerRun, unregisterRun } from "./mcp/registry.js";
import { instructionsFor } from "./mcp/instructions.js";
import type { ToolDeps } from "./mcp/tools/index.js";
import { LEARNING_ROLE_PROMPTS, ROLE_PROMPTS } from "./roles.js";
import { isFinished, preprintDir } from "./preprint/store.js";
import { projectDir } from "./runCard.js";
import { parseTask, taskPrompt } from "./tasks.js";
import { resolveModel } from "./providers.js";
import { readSettings } from "./routes/settings.js";

export const DEFAULT_MAX_TOKENS = 1_000_000;

/** Model turns per run; every turn re-reads the whole context, so long tool loops cost the most. */
export const MAX_TURNS = 30;

/** The referee reads and writes a few notes; longer loops only re-read context. */
const ROLE_MAX_TURNS: Partial<Record<string, number>> = { referee: 12 };

/** An export reads every card and writes two whole documents, so it runs until it is done or stopped. */
const UNCAPPED_ROLES = new Set<string>(["export"]);

/** Claude's prompt cache lives an hour; resuming an older session re-writes its whole history. */
const CLAUDE_RESUME_WINDOW_MS = 55 * 60_000;

/** These roles start fresh each run: the canvas holds their state, and a resumed session only piles up old canvas dumps. */
const FRESH_ROLES = new Set<string>(["prover", "referee"]);

export type ChatDeps = ToolDeps & {
  port: () => number;
  adapter?: () => AgentAdapter;
};

export type Emit = (event: ChatEvent) => Promise<void>;

type ActiveRun = { controller: AbortController; info: RunInfo };

const active = new Map<string, Map<string, ActiveRun>>();

export function activeRuns(canvasId: string): RunInfo[] {
  return [...(active.get(canvasId)?.values() ?? [])].map(({ info }) => info);
}

export function abortRuns(canvasId: string, runKey?: string): number {
  const runs = active.get(canvasId);
  const keys = runKey ? [runKey] : [...(runs?.keys() ?? [])];
  let count = 0;

  for (const key of keys) {
    const run = runs?.get(key);
    if (run) {
      run.controller.abort();
      count += 1;
    }
  }
  return count;
}

/** Sent once, in the same session, when a prover run ends without touching the canvas. */
export const STUCK_NUDGE =
  "You changed nothing on the canvas. Record what you learned on the target card: the exact obstruction and the most promising next step. Add a new card only if it is a concrete check or a sub-lemma that is clearly easier than the target; do not add one just to show progress. Then reply in two sentences.";

/** Sent once, in the same session, when an export run ends before finish_preprint accepted the files. */
export const UNFINISHED_NUDGE =
  "The preprint is not finished: finish_preprint has not accepted it yet. Continue from the drafts (read_preprint shows them), fix what finish_preprint reports, and stop only when it succeeds.";

const staleNotice = (canvas: string) =>
  `This session continues an earlier run, and the canvas has changed since. What you remember of it may be out of date: cards were added and hypotheses settled. This is the canvas now; trust it over your memory.\n\n${canvas}`;

export class CanvasNotFound extends Error {}

const contentOf = (node: CanvasDetail["nodes"][number]) =>
  `${node.kind}:${JSON.stringify(node.payload)}`;

function snapshot(detail: CanvasDetail) {
  return {
    nodes: new Map(detail.nodes.map((n) => [n.id, contentOf(n)])),
    edges: new Set(detail.edges.map((e) => e.id)),
  };
}

function changes(before: ReturnType<typeof snapshot>, after: CanvasDetail) {
  return {
    nodes: after.nodes.filter((n) => before.nodes.get(n.id) !== contentOf(n)),
    edges: after.edges.filter((e) => !before.edges.has(e.id)),
  };
}

const usageTokens = (event: Extract<RunEvent, { type: "usage" }>) =>
  event.usage.input +
  event.usage.output +
  event.usage.cacheRead +
  event.usage.cacheWrite;

export async function startChat(
  deps: ChatDeps,
  canvasId: string,
  request: ChatRequest,
): Promise<(emit: Emit) => Promise<void>> {
  const { db } = deps;
  const canvas = await db.query.canvas.findFirst({
    where: { id: canvasId },
    with: { project: true },
  });

  if (!canvas?.project) {
    throw new CanvasNotFound(`canvas ${canvasId} not found`);
  }

  const learning = canvas.project.mode === "learning";
  const detail = await loadDetail(db, canvasId);
  const command = parseCommand(request.text);
  const task = command ? null : parseTask(request.text);
  let agent: CanvasAgent | undefined;
  let target: CanvasDetail["nodes"][number] | undefined;

  if (command) {
    agent = (await listAgents(db, canvasId)).find(
      (a) => a.role === command.role,
    );
    target = findTarget(detail, command);

    if (!agent) {
      throw new ConflictError(
        "no_agent",
        `Add a ${command.role} to this canvas first.`,
      );
    }
    if (!target) {
      throw new ConflictError(
        "no_target",
        `No card matches "${command.ref}". Use goal, a label such as H2, or a card id.`,
      );
    }
  }

  if (task?.role === "literature" && learning) {
    throw new ConflictError(
      "no_agent",
      "In a learning project you search the literature. Ask the Mentor for a reading task instead.",
    );
  }

  if (task) {
    target = findCard(detail, task.ref);

    if (target?.kind === "literature") {
      const about = (target.payload as { target?: string }).target;
      target = detail.nodes.find((n) => n.id === about) ?? target;
    }

    if (!target) {
      throw new ConflictError(
        "no_target",
        `No card matches "${task.ref}". Use goal, a label such as H2, or a card id.`,
      );
    }
  }

  const selectedModel = agent ? agent.model : (request.model ?? null);
  const selection = deps.adapter
    ? null
    : resolveModel(await readSettings(deps.workspaceDir), selectedModel);
  const adapter = deps.adapter?.() ?? createAdapter(selection!.provider);
  const modelId = selection ? selection.id : selectedModel;

  const runKey = agent?.id ?? task?.role ?? "assistant";
  const runs = active.get(canvasId) ?? new Map<string, ActiveRun>();

  if (runs.has(runKey)) {
    throw new ConflictError(
      "busy",
      "This agent is already running. Stop it or wait.",
    );
  }

  const role = agent?.role ?? task?.role ?? "assistant";
  const author: Author = agent
    ? { role: agent.role, agentId: agent.id, learning }
    : { role, learning };
  const run: RunInfo = {
    runKey,
    role,
    model: selectedModel,
    target: target?.id ?? null,
  };
  const controller = new AbortController();
  runs.set(runKey, { controller, info: run });
  active.set(canvasId, runs);
  const project = canvas.project;

  return async (emit) => {
    let secret: string | null = null;
    let seen = snapshot(detail);
    let reply = "";
    let tokens = 0;
    const touched = new Set<string>();

    const emitChanges = async () => {
      const current = await loadDetail(db, canvasId);
      const changed = changes(seen, current);
      seen = snapshot(current);

      for (const node of changed.nodes) {
        touched.add(node.id);
      }

      if (changed.nodes.length > 0 || changed.edges.length > 0) {
        await emit({ type: "cards", ...changed });
      }
    };

    /** Archive previous cards and all modules once the run has written key points. */
    const finishReset = async (
      attempt: { id: string; status: string },
      command: ChatMessage,
    ) => {
      const before = new Set(detail.nodes.map((n) => n.id));
      const current = await loadDetail(db, canvasId);
      const hasKeyPoints = current.nodes.some(
        (n) =>
          !before.has(n.id) &&
          !isModule(n) &&
          !isArchived(n) &&
          n.kind !== "goal",
      );
      const replaced = current.nodes.filter(
        (n) =>
          (before.has(n.id) || isModule(n)) &&
          n.kind !== "goal" &&
          !isArchived(n),
      );

      if (attempt.status !== "done" || !hasKeyPoints) {
        await emit({
          type: "warning",
          message: "The reset wrote no key points, so nothing was archived.",
        });
        return;
      }

      await archiveNodes(
        db,
        replaced.map((n) => n.id),
        { by: attempt.id, reason: "reset to key points" },
      );
      // The conversation before the reset is about cards that are gone; the /reset exchange stays.
      await archiveMessages(db, canvasId, command.id, attempt.id);
    };

    try {
      const userMessage = await addMessage(db, {
        canvasId,
        role: "user",
        text: request.text,
        agentId: agent?.id,
        target: target?.id,
      });
      await emit({ type: "user", message: userMessage, run });

      if (agent && target) {
        await claim(db, target, agent);
        await emitChanges();
      }

      const literature =
        task?.role === "literature" && target
          ? await literatureCardFor(db, detail, target)
          : undefined;

      if (literature) {
        await emitChanges();
      }

      const parent =
        target?.kind === "attack" ? attackParent(detail, target) : undefined;
      const focus = [target?.id, parent?.id, literature?.card.id].filter(
        (id): id is string => Boolean(id),
      );
      const runContext: RunContext = {
        canvasId,
        author,
        target: target?.id,
        focus,
        requestId: userMessage.id,
      };

      const resumeSessionId =
        task || FRESH_ROLES.has(role)
          ? undefined
          : ((await lastSessionId(
              db,
              canvasId,
              agent?.id ?? null,
              target?.id ?? null,
              adapter.name,
              adapter.name === "claude" ? CLAUDE_RESUME_WINDOW_MS : undefined,
            )) ?? undefined);
      const promptFor = () => {
        if (command && target) {
          return expandCommand(command, target, detail, learning);
        }
        if (task && target) {
          return taskPrompt(task, target, literature?.card);
        }
        return request.text;
      };
      const prompt = promptFor();
      const firstPrompt = resumeSessionId
        ? `${staleNotice(describeCanvas(detail, author, focus))}\n\n${prompt}`
        : prompt;
      let memoryReported = 0;
      secret = registerRun(runContext);

      const cwd = await projectDir(db, canvasId, deps.workspaceDir);
      // The frontier steers a prover toward proofs; a Mentor sets tasks instead.
      const proving = role === "prover" && !learning;
      const attempts = proving ? await listAttempts(db, { canvasId }) : [];
      const frontier = proving
        ? frontierContext(
            detail,
            target,
            stalledProverRuns(detail, attempts),
            attempts,
            Boolean(command?.instructions),
          )
        : null;
      const systemPromptAddendum = [
        `${learning ? "Learning project" : "Project"}: ${project.title}\n${project.statement}`,
        await memoryPreamble(db, project.id),
        (learning ? LEARNING_ROLE_PROMPTS : ROLE_PROMPTS)[role],
        frontier,
        // A resumed run already gets the current canvas in its first prompt.
        resumeSessionId
          ? null
          : `Canvas at the start of this run:\n${describeCanvas(await loadDetail(db, canvasId), author, focus)}`,
      ]
        .filter(Boolean)
        .join("\n\n");
      const uncapped = UNCAPPED_ROLES.has(role);
      const mcpServers = mcpConfigFor(secret, deps.port());
      const attemptOnce = (nudge?: { prompt: string; sessionId: string }) =>
        runAttempt(
          {
            db,
            adapter,
            projectId: project.id,
            canvasId,
            title: request.text.slice(0, 80),
            maxTokens: uncapped
              ? Infinity
              : (agent?.tokenCap ?? DEFAULT_MAX_TOKENS),
            signal: controller.signal,
            transcript: deps.devMode
              ? {
                  request: request.text,
                  userMessageId: userMessage.id,
                  role,
                  agentId: agent?.id,
                  target: target?.id,
                  runKey,
                  mcpInstructions: instructionsFor(author),
                }
              : undefined,
            onStart: (started) => {
              runContext.attemptId = started.id;
            },
            options: {
              cwd,
              prompt: nudge?.prompt ?? firstPrompt,
              resumeSessionId: nudge?.sessionId ?? resumeSessionId,
              model: modelId
                ? { provider: adapter.name, id: modelId }
                : undefined,
              systemPromptAddendum,
              maxTurns: uncapped
                ? undefined
                : (ROLE_MAX_TURNS[role] ?? MAX_TURNS),
              mcpServers,
            },
          },
          async (event) => {
            if (event.type === "text") {
              reply += event.text;
              await emit({ type: "text", text: event.text });
            }
            if (event.type === "tool_use") {
              await emit({
                type: "tool_use",
                name: event.name,
                input:
                  event.name === "command_execution" &&
                  typeof event.input === "string"
                    ? event.input
                    : undefined,
              });
            }
            if (event.type === "tool_result") {
              await emitChanges();

              const saved = (runContext.memorySaved ?? 0) - memoryReported;
              if (saved > 0) {
                memoryReported += saved;
                await emit({ type: "memory", saved });
              }
            }
            if (event.type === "usage") {
              tokens += usageTokens(event);
              await emit({ type: "usage", tokens });
            }
            if (event.type === "error") {
              await emit({ type: "error", message: event.message });
            }
          },
        );

      touched.clear();
      let attempt = await attemptOnce();

      // A prover that gave up without leaving anything gets one more turn to make the target smaller.
      if (
        proving &&
        attempt.status === "done" &&
        touched.size === 0 &&
        attempt.sessionId
      ) {
        reply += "\n\n";
        await emit({ type: "text", text: "\n\n" });
        attempt = await attemptOnce({
          prompt: STUCK_NUDGE,
          sessionId: attempt.sessionId,
        });
      }

      if (task?.role === "export") {
        const dir = preprintDir(deps.workspaceDir, canvasId, userMessage.id);

        if (
          attempt.status === "done" &&
          attempt.sessionId &&
          !(await isFinished(dir))
        ) {
          reply += "\n\n";
          await emit({ type: "text", text: "\n\n" });
          attempt = await attemptOnce({
            prompt: UNFINISHED_NUDGE,
            sessionId: attempt.sessionId,
          });
        }
        if (!(await isFinished(dir))) {
          await emit({
            type: "warning",
            message: "The export ended before the preprint was finished.",
          });
        }
      }

      if (task?.role === "reset") {
        await finishReset(attempt, userMessage);
      }

      if (attempt.status === "stopped_budget") {
        await emit({
          type: "warning",
          message: "Stopped: the run passed its token or turn cap.",
        });
      }

      await emitChanges();

      const message: ChatMessage = await addMessage(db, {
        canvasId,
        role: "assistant",
        text: reply.trim() || `(${attempt.status})`,
        attemptId: attempt.id,
        agentId: agent?.id,
        target: target?.id,
        cards: [...touched],
      });

      if (agent && target) {
        await release(db, target.id, agent);
      }
      await emitChanges();
      await emit({ type: "done", status: attempt.status, message });
    } catch (error) {
      if (agent && target) {
        await release(db, target.id, agent).catch(() => {});
      }
      await emit({
        type: "error",
        message: error instanceof Error ? error.message : String(error),
      });
      await emit({ type: "done", status: "error", message: null });
    } finally {
      if (secret) {
        unregisterRun(secret);
      }
      runs.delete(runKey);
    }
  };
}
