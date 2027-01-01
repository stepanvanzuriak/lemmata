import {
  addMessage,
  archiveMessages,
  attemptTitle,
  findContinuation,
  lastSessionId,
  savePartialReply,
  listAgents,
  listAttempts,
  type CanvasAgent,
  type ChatMessage,
} from "core";
import {
  createAdapter,
  INTERRUPTED,
  runAttempt,
  type AgentAdapter,
  type RunEvent,
} from "runner";
import {
  answerNotes,
  isHumanRoute,
  type CanvasDetail,
  type ChatEvent,
  type ChatRequest,
  type RunInfo,
} from "shared";
import {
  claim,
  ConflictError,
  routeParent,
  expandCommand,
  findTarget,
  parseCommand,
  release,
} from "./agents.js";
import {
  appChangeLine,
  appSource,
  changedFiles,
  DEV_ALLOWED,
  DEV_MAX_TURNS,
  DEV_TOOLS,
  dirtyFiles,
  REPO_ROOT,
  WRITING_TOOLS,
} from "./devRun.js";
import { describeRunCanvas } from "./cards/describe.js";
import { findCard } from "./cards/find.js";
import { frontierContext, stalledProverRuns } from "./cards/frontier.js";
import { loadDetail } from "./cards/load.js";
import {
  humanRouteGuide,
  isPendingHumanRoute,
  MAX_OPEN_HUMAN_ROUTES,
  pendingHumanWork,
} from "./cards/humanRoutes.js";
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
import { appSourceInstructions, ROLE_PROMPTS } from "./roles.js";
import { isFinished, preprintDir } from "./preprint/store.js";
import { projectDir } from "./runCard.js";
import { parseTask, taskPrompt } from "./tasks.js";
import { resolveModel } from "./providers.js";
import { readSettings } from "./routes/settings.js";

export const DEFAULT_MAX_TOKENS = 1_000_000;

export const MAX_TURNS = 30;

const ROLE_MAX_TURNS: Partial<Record<string, number>> = {
  referee: 12,
  dev: DEV_MAX_TURNS,
};

/** Under yarn dev these may also edit the app's source while they work. */
const APP_EDITING_ROLES = new Set<string>(["assistant", "prover"]);

const UNCAPPED_ROLES = new Set<string>(["export"]);

const CLAUDE_RESUME_WINDOW_MS = 55 * 60_000;

const FRESH_ROLES = new Set<string>(["prover", "referee"]);

export type ChatDeps = ToolDeps & {
  port: () => number;
  adapter?: () => AgentAdapter;
};

export type Emit = (event: ChatEvent) => Promise<void>;

type ActiveRun = {
  controller: AbortController;
  info: RunInfo;
  finished?: Promise<void>;
};

const active = new Map<string, Map<string, ActiveRun>>();

export function activeRuns(canvasId: string): RunInfo[] {
  return [...(active.get(canvasId)?.values() ?? [])].map(({ info }) => info);
}

const allRuns = () =>
  [...active.values()].flatMap((runs) => [...runs.values()]);

export const runCount = () => allRuns().length;

const INTERRUPT_WAIT_MS = 4000;

/** Stops every run so that it can be continued, and waits for it to be saved. */
export async function interruptRuns() {
  const runs = allRuns();

  if (runs.length === 0) {
    return;
  }
  runs.forEach(({ controller }) => controller.abort(INTERRUPTED));
  await Promise.race([
    Promise.all(runs.map((run) => run.finished)),
    new Promise((resolve) => setTimeout(resolve, INTERRUPT_WAIT_MS).unref()),
  ]);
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

export const STUCK_NUDGE =
  "You changed nothing on the canvas. Record on the target card the exact obstruction and the most promising next step. Add a card only for a concrete check or a clearly easier sub-lemma. Then reply in two sentences.";

export const UNFINISHED_NUDGE =
  "The preprint is not finished: finish_preprint has not accepted it yet. Continue from the drafts (read_preprint shows them), fix what finish_preprint reports, and stop only when it succeeds.";

const STOPPED: Record<string, string> = {
  stopped_budget: "it reached its token cap",
  stopped_turns: "it reached its turn limit",
  interrupted: "the app restarted",
};

const continuePrompt = (reason: string, prompt: string) =>
  `Your last run stopped before it finished because ${reason}. Continue from where you stopped and do not repeat finished work. If only your final reply was left, give it in full: the user has not seen it. The task, for reference:\n\n${prompt}`;

const SESSION_GONE =
  "The stopped session is no longer available, so this run starts again from what is on the canvas.";

const staleNotice = (canvas: string) =>
  `This session continues an earlier run. The canvas may have changed since; trust this current state over your memory.\n\n${canvas}`;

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

async function continuationOf(
  deps: ChatDeps,
  canvasId: string,
  attemptId: string,
) {
  const found = await findContinuation(deps.db, canvasId, attemptId);

  if (!found || !STOPPED[found.attempt.status]) {
    throw new ConflictError(
      "not_continuable",
      "Only a run that hit a limit or was interrupted can be continued.",
    );
  }
  if (!found.latest) {
    throw new ConflictError(
      "not_continuable",
      "This run has already been continued or followed by a newer one.",
    );
  }
  if (parseTask(found.request.text)?.role === "reset") {
    throw new ConflictError(
      "not_continuable",
      "A stopped reset cannot be continued, because it would archive the cards it already wrote. Send /reset again.",
    );
  }
  return found;
}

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

  const detail = await loadDetail(db, canvasId);
  const continued =
    "continueAttemptId" in request
      ? await continuationOf(deps, canvasId, request.continueAttemptId)
      : null;
  const automatic = "automatic" in request && request.automatic;
  const continueLabel = automatic
    ? ("Resumed" as const)
    : ("Continue" as const);
  const followUp = continued ? continueLabel : undefined;
  const text = "text" in request ? request.text : continued!.request.text;
  const command = parseCommand(text);
  const task = command ? null : parseTask(text);
  let agent: CanvasAgent | undefined;
  let target: CanvasDetail["nodes"][number] | undefined;

  const agents = await listAgents(db, canvasId);
  // The Assistant's settings also cover tasks such as /literature. Its runs
  // carry no agent id, so chats from before it had settings stay one thread.
  const assistant = agents.find((a) => a.role === "assistant");

  if (command) {
    agent = agents.find((a) => a.role === command.role);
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

  if (command && target && isHumanRoute(target)) {
    const { label, status } = target.payload as {
      label?: string;
      status?: string;
    };

    if (command.role === "prover") {
      throw new ConflictError(
        "human_route",
        `${label ?? "This route"} is yours, so agents do not work on it. Attach a note with your answer and submit it, or hand it to the AI.`,
      );
    }
    if (status !== "submitted") {
      throw new ConflictError(
        "human_route",
        `${label ?? "This route"} has not been submitted for review yet.`,
      );
    }
  }

  if (command?.plan && target) {
    if (
      target.kind !== "hypothesis" &&
      !(target.kind === "goal" && command.plan === "human")
    ) {
      throw new ConflictError(
        "no_target",
        command.plan === "human"
          ? "Ask for a human route on the goal or a hypothesis."
          : "Plan an AI route on a hypothesis.",
      );
    }
    const pending = detail.nodes.filter(isPendingHumanRoute).length;

    if (command.plan === "human" && pending >= MAX_OPEN_HUMAN_ROUTES) {
      throw new ConflictError(
        "human_route",
        `You already have ${pending} open human routes. Finish one or give it to the AI first.`,
      );
    }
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

  if (task?.role === "dev" && !deps.devMode) {
    throw new ConflictError(
      "no_agent",
      "/dev changes the app's source code, so it works only under yarn dev.",
    );
  }

  const settings = agent ?? assistant;
  // A session belongs to the provider and model that started it.
  const requested = "text" in request ? (request.model ?? null) : null;
  const configuredModel = settings ? settings.model : requested;
  const selectedModel = continued ? continued.attempt.model : configuredModel;
  const selection = deps.adapter
    ? null
    : resolveModel(await readSettings(deps.workspaceDir), selectedModel);
  const adapter = deps.adapter?.() ?? createAdapter(selection!.provider);
  const adapterModel = continued
    ? selectedModel?.slice(selectedModel.indexOf(":") + 1) || null
    : selectedModel;
  const modelId = selection ? selection.id : adapterModel;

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
    ? { role: agent.role, agentId: agent.id }
    : { role };
  const run: RunInfo = {
    runKey,
    role,
    model: selectedModel,
    target: target?.id ?? null,
  };
  const controller = new AbortController();
  const entry: ActiveRun = { controller, info: run };
  runs.set(runKey, entry);
  active.set(canvasId, runs);
  const project = canvas.project;

  const execute = async (emit: Emit) => {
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
      const waiting = pendingHumanWork(current);
      const replaced = current.nodes.filter(
        (n) =>
          !waiting.has(n.id) &&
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
      await archiveMessages(db, canvasId, command.id, attempt.id);
    };

    try {
      const userMessage =
        continued?.request ??
        (await addMessage(db, {
          canvasId,
          role: "user",
          text,
          agentId: agent?.id,
          target: target?.id,
        }));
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
        target?.kind === "route" ? routeParent(detail, target) : undefined;
      const focus = [
        target?.id,
        parent?.id,
        literature?.card.id,
        ...(target && isHumanRoute(target)
          ? answerNotes(target, detail).map((note) => note.id)
          : []),
      ].filter((id): id is string => Boolean(id));
      const runContext: RunContext = {
        canvasId,
        author,
        target: target?.id,
        focus,
        requestId: userMessage.id,
        humanRoutes: role === "assistant" || command?.plan === "human",
      };

      const sessionToResume = async () => {
        if (continued) {
          return continued.attempt.sessionId;
        }
        if (task || FRESH_ROLES.has(role)) {
          return null;
        }
        return lastSessionId(
          db,
          canvasId,
          agent?.id ?? null,
          target?.id ?? null,
          adapter.name,
          adapter.name === "claude" ? CLAUDE_RESUME_WINDOW_MS : undefined,
        );
      };
      let resumeSessionId = (await sessionToResume()) ?? undefined;
      const since = resumeSessionId
        ? (
            await db.query.attempt.findFirst({
              columns: { startedAt: true },
              where: { canvasId, sessionId: resumeSessionId, status: "done" },
              orderBy: { startedAt: "desc" },
            })
          )?.startedAt
        : undefined;
      const promptFor = () => {
        if (command && target) {
          return expandCommand(command, target, detail, project.familiarity);
        }
        if (task && target) {
          return taskPrompt(task, target, literature?.card);
        }
        return text;
      };
      const prompt = promptFor();
      const developing = task?.role === "dev";
      const firstPrompt = () => {
        if (!resumeSessionId) {
          return prompt;
        }
        if (developing) {
          return continuePrompt(STOPPED[continued!.attempt.status]!, prompt);
        }
        return `${staleNotice(describeRunCanvas(detail, author, focus, text, since))}\n\n${continued ? continuePrompt(STOPPED[continued.attempt.status]!, prompt) : prompt}`;
      };
      let memoryReported = 0;
      let resumed = Boolean(continued && resumeSessionId);
      secret = registerRun(runContext);

      const cwd = developing
        ? REPO_ROOT
        : await projectDir(db, canvasId, deps.workspaceDir);
      const editsApp = Boolean(
        deps.devMode && APP_EDITING_ROLES.has(role) && !command?.plan,
      );
      const turnLimit =
        editsApp && role === "assistant"
          ? DEV_MAX_TURNS
          : (ROLE_MAX_TURNS[role] ?? MAX_TURNS);
      let mayHaveEdited = developing;
      const filesBefore =
        developing || editsApp ? await dirtyFiles().catch(() => null) : null;
      // Compared with the tree before the run, so it can include changes the
      // developer made meanwhile, but never misses one of the agent's.
      const appChanges = async () =>
        filesBefore && mayHaveEdited
          ? changedFiles(filesBefore, await dirtyFiles())
          : [];
      const proving = role === "prover" && !command?.plan;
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
      const memory = await memoryPreamble(db, project.id);
      // A /dev run sees only the user's request, not the canvas.
      const systemPromptFor = async () =>
        developing
          ? ROLE_PROMPTS.dev
          : [
              `Project: ${project.title}\n${project.statement}`,
              memory,
              ROLE_PROMPTS[role],
              role === "assistant"
                ? `When the user asks for a human route: ${humanRouteGuide(project.familiarity)}`
                : null,
              frontier,
              editsApp ? appSourceInstructions(REPO_ROOT) : null,
              resumeSessionId
                ? null
                : `Canvas at the start of this run:\n${describeRunCanvas(await loadDetail(db, canvasId), author, focus, text)}`,
            ]
              .filter(Boolean)
              .join("\n\n");
      const uncapped = UNCAPPED_ROLES.has(role) || Boolean(settings?.unlimited);
      let responded = false;
      const mcpServers = developing ? {} : mcpConfigFor(secret, deps.port());
      const attemptOnce = async (nudge?: {
        prompt: string;
        sessionId: string;
      }) => {
        const systemPromptAddendum = await systemPromptFor();
        return runAttempt(
          {
            db,
            adapter,
            projectId: project.id,
            canvasId,
            title: attemptTitle(text, followUp),
            maxTokens: uncapped
              ? Infinity
              : (settings?.tokenCap ?? DEFAULT_MAX_TOKENS),
            signal: controller.signal,
            requestId: userMessage.id,
            transcript: deps.devMode
              ? {
                  request: text,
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
              prompt: nudge?.prompt ?? firstPrompt(),
              resumeSessionId: nudge?.sessionId ?? resumeSessionId,
              model: modelId
                ? { provider: adapter.name, id: modelId }
                : undefined,
              systemPromptAddendum,
              maxTurns: uncapped ? undefined : turnLimit,
              mcpServers,
              ...((developing || editsApp) && {
                tools: DEV_TOOLS,
                editable: appSource(deps.workspaceDir),
                permissions: {
                  mode: "default" as const,
                  allowedTools: DEV_ALLOWED,
                },
              }),
            },
          },
          async (event) => {
            if (event.type !== "error" && event.type !== "done") {
              responded = true;
            }
            if (event.type === "text") {
              reply += event.text;
              await savePartialReply(db, runContext.attemptId!, reply);
              await emit({ type: "text", text: event.text });
            }
            if (event.type === "tool_use") {
              mayHaveEdited ||= WRITING_TOOLS.has(event.name);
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
            if (event.type === "error" && (responded || !resumed)) {
              await emit({ type: "error", message: event.message });
            }
          },
        );
      };

      touched.clear();
      let attempt = await attemptOnce();

      if (resumed && attempt.status === "error" && !responded) {
        resumed = false;
        resumeSessionId = undefined;
        await emit({ type: "warning", message: SESSION_GONE });
        attempt = await attemptOnce();
      }

      if (
        proving &&
        attempt.status === "done" &&
        touched.size === 0 &&
        attempt.sessionId &&
        (await appChanges()).length === 0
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

      const files = await appChanges();

      if (files.length > 0) {
        const line = `\n\n${appChangeLine(files)}`;
        reply += line;
        await emit({ type: "text", text: line });
      }

      const limit = STOPPED[attempt.status];

      if (limit) {
        await emit({
          type: "warning",
          message: `Stopped: ${limit}.`,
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
      await emit({
        type: "done",
        status: attempt.status,
        message: { ...message, attemptStatus: attempt.status },
      });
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

  return (emit) => (entry.finished = execute(emit));
}
