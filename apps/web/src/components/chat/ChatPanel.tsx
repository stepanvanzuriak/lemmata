import { useEffect, useRef, useState } from "react";
import { Link } from "react-router";
import {
  Button,
  CloseButton,
  Spinner,
  TextArea,
  TextField,
} from "@heroui/react";
import clsx from "clsx";
import { ChevronsLeft, ChevronsRight, Comments } from "@gravity-ui/icons";
import type {
  CanvasAgent,
  CanvasEdge,
  CanvasNode,
  ChatMessage,
  RunInfo,
} from "shared";
import {
  fetchMessages,
  MESSAGE_PAGE,
  useAbortRun,
  useAgents,
  useMessages,
  useRemoveAgent,
} from "../../api/chat";
import { useCanvas } from "../../api/canvases";
import { usePreprints } from "../../api/preprints";
import { useChatStore } from "../../stores/chat";
import { ResizeHandle } from "./ResizeHandle";
import { Markdown } from "../common/Markdown";
import { AgentDialog } from "./AgentDialog";
import { archivedByRun } from "../canvas/kinds";
import { CardsChanged } from "./CardsChanged";
import { CleanupNotice } from "./CleanupNotice";
import { PreprintFiles } from "./PreprintFiles";
import { stoppedRun } from "./continuable";
import { useChatRuns, type LiveRun } from "./useChatRuns";
import { roleLabel } from "../../lib/roles";

const ROLES = ["prover", "referee"] as const;
const STICK_DISTANCE = 48;

const TASK_SPEAKERS: [RegExp, string][] = [
  [/^\/literature\b/, "Literature"],
  [/^\/reset\b/, "Curator"],
  [/^\/export\b/, "Export"],
  [/^\/dev\b/, "Developer"],
];

function askedBy(messages: ChatMessage[], index: number) {
  const reply = messages[index]!;

  return messages
    .slice(0, index)
    .findLast(
      (m) =>
        m.role === "user" &&
        m.agentId === reply.agentId &&
        m.target === reply.target,
    );
}

function speaker(
  message: ChatMessage,
  agents: CanvasAgent[],
  asked: ChatMessage | undefined,
) {
  if (message.role === "user") {
    return "You";
  }
  const agent = agents.find((a) => a.id === message.agentId);
  if (agent) {
    return roleLabel(agent.role);
  }
  const task = TASK_SPEAKERS.find(([command]) =>
    command.test(asked?.text.trim() ?? ""),
  );
  return task?.[1] ?? "Assistant";
}

function MessageBubble({
  message,
  agents,
  asked,
}: {
  message: ChatMessage;
  agents: CanvasAgent[];
  asked?: ChatMessage;
}) {
  const mine = message.role === "user";

  return (
    <div className={clsx("flex flex-col gap-1", mine && "items-end")}>
      <span className="text-[11px] text-lm-muted">
        {speaker(message, agents, asked)}
      </span>
      <div
        className={clsx(
          "max-w-full rounded-xl px-3 py-2 text-sm leading-normal",
          mine
            ? "bg-lm-accent-soft text-lm-ink"
            : "bg-lm-surface border border-lm-line",
        )}
      >
        {mine ? (
          <span className="whitespace-pre-wrap">{message.text}</span>
        ) : (
          <Markdown>{message.text}</Markdown>
        )}
      </div>
    </div>
  );
}

function LiveRunBubble({
  canvasId,
  run,
  onStop,
}: {
  canvasId: string;
  run: LiveRun;
  onStop: () => void;
}) {
  return (
    <div className="flex min-w-0 max-w-full flex-col gap-1.5 rounded-xl border border-lm-accent/40 bg-lm-tint-work px-3 py-2">
      <div className="flex items-center gap-2 text-[11px] text-lm-muted">
        <Spinner size="sm" />
        <span className="font-semibold text-lm-accent-ink">
          {roleLabel(run.info.role)}
        </span>
        {run.info.model && <span className="font-mono">{run.info.model}</span>}
        <span className="font-mono">{run.tokens.toLocaleString()} tok</span>
        <Button
          size="sm"
          variant="danger-soft"
          className="ml-auto"
          onPress={onStop}
        >
          Stop
        </Button>
      </div>
      {run.tool && (
        <span
          className="line-clamp-2 min-w-0 max-w-full font-mono text-[11px] break-all whitespace-normal text-lm-muted"
          title={run.toolInput ? `${run.tool} ${run.toolInput}` : run.tool}
        >
          → {run.tool}
          {run.toolInput && <span className="ml-1">{run.toolInput}</span>}
        </span>
      )}
      {run.text && <Markdown className="text-sm">{run.text}</Markdown>}
      {run.notes.map((note, index) => (
        <span key={index} className="text-xs text-lm-danger">
          {note}
        </span>
      ))}
      {run.cards.length > 0 && (
        <CardsChanged canvasId={canvasId} ids={run.cards} />
      )}
    </div>
  );
}

function OrphanRunBubble({
  run,
  onStop,
}: {
  run: RunInfo;
  onStop: () => void;
}) {
  return (
    <div className="flex items-center gap-2 rounded-xl border border-lm-accent/40 bg-lm-tint-work px-3 py-2 text-[11px] text-lm-muted">
      <Spinner size="sm" />
      <span className="font-semibold text-lm-accent-ink">
        {roleLabel(run.role)}
      </span>
      <span>still running; its reply appears when it finishes</span>
      <Button
        size="sm"
        variant="danger-soft"
        className="ml-auto"
        onPress={onStop}
      >
        Stop
      </Button>
    </div>
  );
}

function AgentBar({
  canvasId,
  agents,
  running,
}: {
  canvasId: string;
  agents: CanvasAgent[];
  running: Set<string>;
}) {
  const removeAgent = useRemoveAgent(canvasId);
  const [dialog, setDialog] = useState<{
    role: CanvasAgent["role"];
    agent?: CanvasAgent;
  } | null>(null);
  const assistantModel = useChatStore((state) => state.assistantModel);
  const assistant = agents.find((a) => a.role === "assistant");
  // The Assistant is always there, with or without saved settings.
  const chips: {
    role: CanvasAgent["role"];
    runKey: string;
    model: string | null;
    agent?: CanvasAgent;
  }[] = [
    {
      role: "assistant",
      runKey: "assistant",
      model: assistant ? assistant.model : assistantModel,
      agent: assistant,
    },
    ...agents
      .filter((a) => a.role !== "assistant")
      .map((a) => ({ role: a.role, runKey: a.id, model: a.model, agent: a })),
  ];
  const missing = ROLES.filter((role) => !agents.some((a) => a.role === role));

  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {chips.map(({ role, runKey, model, agent }) => (
        <span
          key={role}
          className="flex items-center gap-1 rounded-full border border-lm-line bg-lm-surface py-0.5 pr-0.5 pl-1 text-xs"
        >
          <button
            type="button"
            aria-label={`${roleLabel(role)} settings`}
            className="flex cursor-pointer items-center gap-1 rounded-full border-0 bg-transparent px-1.5 py-0.5 text-xs text-lm-ink hover:bg-lm-chip"
            onClick={() => setDialog({ role, agent })}
          >
            <span
              aria-hidden="true"
              className={clsx(
                "size-1.5 rounded-full",
                running.has(runKey)
                  ? "lm-pulse bg-lm-accent"
                  : "bg-lm-muted/50",
              )}
            />
            {roleLabel(role)}
            <span className="font-mono text-lm-muted">
              {model ?? "default"}
            </span>
          </button>
          {agent && role !== "assistant" && (
            <CloseButton
              aria-label={`Remove ${roleLabel(role)}`}
              className="size-5"
              onPress={() => removeAgent.mutate(agent.id)}
            />
          )}
        </span>
      ))}
      {missing.map((role) => (
        <Button
          key={role}
          size="sm"
          variant="tertiary"
          onPress={() => setDialog({ role })}
        >
          + {roleLabel(role)}
        </Button>
      ))}
      {dialog && (
        <AgentDialog
          key={dialog.agent?.id ?? dialog.role}
          canvasId={canvasId}
          role={dialog.role}
          agent={dialog.agent}
          defaultModel={
            dialog.role === "assistant" ? assistantModel : undefined
          }
          isOpen
          onOpenChange={(open) => !open && setDialog(null)}
        />
      )}
    </div>
  );
}

export function ChatPanel({
  canvasId,
  onCards,
}: {
  canvasId: string;
  onCards: (nodes: CanvasNode[], edges: CanvasEdge[]) => void;
}) {
  const { data: recent = [] } = useMessages(canvasId);
  const [older, setOlder] = useState<ChatMessage[]>([]);
  const [exhausted, setExhausted] = useState(false);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [olderCanvas, setOlderCanvas] = useState(canvasId);

  if (olderCanvas !== canvasId) {
    setOlderCanvas(canvasId);
    setOlder([]);
    setExhausted(false);
  }
  const seen = new Set(recent.map((m) => m.id));
  const messages = [...older.filter((m) => !seen.has(m.id)), ...recent];
  const hasMore = !exhausted && messages.length >= MESSAGE_PAGE;
  const { data: detail } = useCanvas(canvasId);
  const archived = archivedByRun(detail?.nodes ?? []);
  const attempts = new Set(messages.map((m) => m.attemptId));
  const unclaimed = [...archived]
    .filter(([by]) => !by || !attempts.has(by))
    .reduce((sum, [, count]) => sum + count, 0);
  const { data: agents = [] } = useAgents(canvasId);
  const { data: preprints = [] } = usePreprints(canvasId);
  const abortRun = useAbortRun(canvasId);
  const { runs, orphans, error, send } = useChatRuns(canvasId, onCards);
  const setSend = useChatStore((state) => state.setSend);
  const collapsed = useChatStore((state) => state.collapsed);
  const assistantModel = useChatStore((state) => state.assistantModel);
  const setCollapsed = useChatStore((state) => state.setCollapsed);
  const width = useChatStore((state) => state.width);
  const [draft, setDraft] = useState("");
  const scroller = useRef<HTMLDivElement>(null);
  const stick = useRef(true);
  const running = new Set([
    ...runs.map((run) => run.info.runKey),
    ...orphans.map((run) => run.runKey),
  ]);
  const liveText = runs.map((run) => run.text.length + run.notes.length).join();

  useEffect(() => {
    setSend((text) => {
      setCollapsed(false);
      stick.current = true;
      send({ text, model: assistantModel });
    });
    return () => setSend(null);
  });

  const loadOlder = async () => {
    const el = scroller.current;
    const height = el?.scrollHeight ?? 0;

    setLoadingOlder(true);
    try {
      const page = await fetchMessages(canvasId, messages[0]?.id);

      setOlder((list) => [...page, ...list]);
      setExhausted(page.length < MESSAGE_PAGE);
      requestAnimationFrame(() => {
        if (el) {
          el.scrollTop += el.scrollHeight - height;
        }
      });
    } finally {
      setLoadingOlder(false);
    }
  };

  useEffect(() => {
    if (stick.current && scroller.current) {
      scroller.current.scrollTop = scroller.current.scrollHeight;
    }
  }, [messages.length, runs.length, liveText]);

  const submit = () => {
    const text = draft.trim();
    if (!text) {
      return;
    }
    setDraft("");
    stick.current = true;
    send({ text, model: assistantModel });
  };

  if (collapsed) {
    return (
      <aside
        aria-label="Chat"
        className="flex w-11 shrink-0 flex-col items-center gap-2 border-l border-lm-line bg-lm-aside py-3"
      >
        <Button
          isIconOnly
          size="sm"
          variant="ghost"
          aria-label="Open chat"
          onPress={() => setCollapsed(false)}
        >
          <ChevronsLeft width={16} height={16} aria-hidden="true" />
        </Button>
        <Comments
          width={16}
          height={16}
          aria-hidden="true"
          className="text-lm-muted"
        />
        {running.size > 0 && (
          <span
            title={`${running.size} running`}
            className="lm-pulse flex size-5 items-center justify-center rounded-full bg-lm-accent text-[10px] font-semibold text-white"
          >
            {running.size}
          </span>
        )}
      </aside>
    );
  }

  return (
    <aside
      aria-label="Chat"
      style={{ width }}
      className="relative flex max-w-[70vw] min-w-70 shrink-0 flex-col border-l border-lm-line bg-lm-aside"
    >
      <ResizeHandle />
      <div className="flex flex-col gap-2 border-b border-lm-line p-3">
        <div className="flex items-center">
          <span className="text-[11px] font-semibold tracking-[0.06em] text-lm-muted uppercase">
            Agents
          </span>
          {import.meta.env.DEV && (
            <Link
              to={`/canvas/${canvasId}/debug`}
              target="_blank"
              rel="noreferrer"
              className="ml-3 text-[11px] text-lm-muted hover:text-lm-ink"
            >
              Debug transcripts
            </Link>
          )}
          <Button
            isIconOnly
            size="sm"
            variant="ghost"
            aria-label="Collapse chat"
            className="ml-auto"
            onPress={() => setCollapsed(true)}
          >
            <ChevronsRight width={16} height={16} aria-hidden="true" />
          </Button>
        </div>
        <AgentBar canvasId={canvasId} agents={agents} running={running} />
      </div>

      <div
        ref={scroller}
        className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-3"
        onScroll={(event) => {
          const el = event.currentTarget;
          stick.current =
            el.scrollHeight - el.scrollTop - el.clientHeight < STICK_DISTANCE;
        }}
      >
        {messages.length === 0 && running.size === 0 && (
          <p className="m-0 text-xs text-lm-muted">
            Ask the Assistant anything, or add a Prover and send{" "}
            <code>/prover goal</code>.
          </p>
        )}
        {hasMore && (
          <Button
            size="sm"
            variant="ghost"
            className="self-center"
            isPending={loadingOlder}
            onPress={loadOlder}
          >
            Load earlier messages
          </Button>
        )}
        {unclaimed > 0 && (
          <CleanupNotice canvasId={canvasId} count={unclaimed} />
        )}
        {messages.map((message, index) => {
          const count = message.attemptId && archived.get(message.attemptId);
          const asked = askedBy(messages, index);
          const stopped = stoppedRun(messages, index, asked);

          return (
            <div key={message.id} className="flex flex-col gap-2">
              <MessageBubble message={message} agents={agents} asked={asked} />
              {stopped && !running.has(stopped.runKey) && (
                <div className="flex items-center gap-2 text-xs text-lm-muted">
                  {stopped.reason}
                  <Button
                    size="sm"
                    variant="secondary"
                    onPress={() => {
                      stick.current = true;
                      send({ continueAttemptId: stopped.attemptId });
                    }}
                  >
                    Continue
                  </Button>
                </div>
              )}
              {message.role === "assistant" &&
                asked &&
                preprints.includes(asked.id) && (
                  <PreprintFiles canvasId={canvasId} id={asked.id} />
                )}
              {message.cards && message.cards.length > 0 && (
                <CardsChanged canvasId={canvasId} ids={message.cards} />
              )}
              {count && (
                <CleanupNotice
                  canvasId={canvasId}
                  count={count}
                  by={message.attemptId!}
                />
              )}
            </div>
          );
        })}
        {orphans.map((run) => (
          <OrphanRunBubble
            key={run.runKey}
            run={run}
            onStop={() => abortRun.mutate(run.runKey)}
          />
        ))}
        {runs.map((run) => (
          <LiveRunBubble
            key={run.info.runKey}
            canvasId={canvasId}
            run={run}
            onStop={() => abortRun.mutate(run.info.runKey)}
          />
        ))}
      </div>

      <form
        className="flex flex-col gap-1.5 border-t border-lm-line p-3"
        onSubmit={(event) => {
          event.preventDefault();
          submit();
        }}
      >
        {error && (
          <p role="alert" className="m-0 text-xs text-lm-danger">
            {error}
          </p>
        )}
        <TextField aria-label="Message" value={draft} onChange={setDraft}>
          <TextArea
            rows={3}
            placeholder={
              "Message, /prover H1, /referee settled, /literature H1 or /reset" +
              (import.meta.env.DEV ? ", /dev to change the app" : "")
            }
            onKeyDown={(event) => {
              if (event.key === "Enter" && !event.shiftKey) {
                event.preventDefault();
                submit();
              }
            }}
          />
        </TextField>
        <span className="text-[11px] text-lm-muted">Shift+Enter: new line</span>
      </form>
    </aside>
  );
}
