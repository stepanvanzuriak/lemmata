import { useState } from "react";
import { ChevronRight } from "@gravity-ui/icons";
import { Link, useParams, useSearchParams } from "react-router";
import { Button } from "@heroui/react";
import clsx from "clsx";
import type { DebugAttempt } from "shared";
import { useDebugAttempts, useDebugEvents, useDebugJobs } from "../api/debug";
import { CodeBlock } from "../components/common/CodeBlock";
import {
  failed,
  preview,
  transcriptRows,
  type TranscriptRow,
} from "../lib/debugTranscript";
import { Elapsed } from "../components/common/Elapsed";
import { Empty, ErrorNote, Loading } from "../components/common/State";
import { formatClock, formatElapsed } from "../lib/time";

const ROW = "flex min-w-0 items-baseline gap-2 px-3 py-2 text-xs";
const PANEL =
  "divide-y divide-lm-hair rounded-lg border border-lm-line bg-lm-surface";

const labels: Record<string, string> = {
  "run.start": "Request",
  "agent.text": "Message",
  "agent.tool_use": "Tool",
  "agent.tool_result": "Result",
  "agent.error": "Error",
  "agent.provider": "Stderr",
  "agent.usage": "Usage",
  "agent.done": "Outcome",
  "run.finish": "Outcome",
  "mcp.error": "MCP error",
  "mcp.response": "MCP error",
};

function attemptsNotice(attempts: ReturnType<typeof useDebugAttempts>) {
  if (attempts.error) {
    return (
      <ErrorNote error={attempts.error} onRetry={() => attempts.refetch()} />
    );
  }
  if (attempts.isPending) {
    return <Loading label="Loading runs..." />;
  }
  return attempts.data.length === 0 ? (
    <Empty title="No agent runs yet" />
  ) : null;
}

function transcriptNotice(
  transcript: ReturnType<typeof useDebugEvents>,
  events: number,
  rows: number,
) {
  if (transcript.error) {
    return (
      <ErrorNote
        error={transcript.error}
        onRetry={() => transcript.refetch()}
      />
    );
  }
  if (transcript.isPending) {
    return <Loading label="Loading transcript..." />;
  }
  if (events === 0) {
    return <Empty title="No recorded events" />;
  }
  return rows === 0 ? (
    <Empty title="No highlights in the loaded events" />
  ) : null;
}

function TranscriptEvent({ row, all }: { row: TranscriptRow; all: boolean }) {
  const [open, setOpen] = useState(false);
  const { event, result, count } = row;
  const error = failed(result ?? event);
  const label = all ? event.kind : (labels[event.kind] ?? event.kind);
  const output = result && preview(result);
  return (
    <div className="min-w-0">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        className={clsx(
          "flex w-full cursor-pointer items-center gap-2 px-3 py-2.5 text-left text-xs hover:bg-lm-field",
          error && "bg-lm-tint-bad",
        )}
      >
        <ChevronRight
          aria-hidden
          className={clsx("shrink-0 text-lm-muted", open && "rotate-90")}
        />
        <time
          className="hidden shrink-0 font-mono text-lm-muted sm:block"
          title={`#${event.id} · ${event.createdAt}`}
        >
          {formatClock(event.createdAt)}
        </time>
        <span
          className={clsx(
            "shrink-0 rounded px-1.5 py-0.5 font-semibold",
            error && "text-lm-danger",
            !error && result && "bg-lm-ok-soft text-lm-ok-ink",
            !error && !result && "bg-lm-chip text-lm-ink2",
          )}
        >
          {label}
          {error && !label.toLowerCase().includes("error") ? " failed" : ""}
        </span>
        <span className="min-w-0 flex-1 truncate">
          {preview(event)}
          {output && (
            <span className={error ? "text-lm-danger" : "text-lm-muted"}>
              {" "}
              → {output}
            </span>
          )}
        </span>
        {count > 1 && (
          <span className="rounded-full bg-lm-chip px-2 font-semibold">
            ×{count}
          </span>
        )}
      </button>
      {open && (
        <div className="px-3 pb-3 [&_pre]:max-h-120 [&_code.hljs]:whitespace-pre-wrap [&_code.hljs]:wrap-anywhere">
          <CodeBlock
            language="json"
            source={JSON.stringify(
              result ? { call: event.data, result: result.data } : event.data,
              null,
              2,
            )}
          />
        </div>
      )}
    </div>
  );
}

function RunTime({ attempt }: { attempt: DebugAttempt }) {
  const started = Date.parse(attempt.startedAt);

  if (attempt.status === "running") {
    return <Elapsed since={started} />;
  }
  return attempt.finishedAt ? (
    <span className="tabular-nums">
      {formatElapsed(Date.parse(attempt.finishedAt) - started)}
    </span>
  ) : null;
}

function RunningJobs({ canvasId }: { canvasId: string }) {
  const jobs = useDebugJobs(canvasId);

  if (!jobs.error && !jobs.data?.length) {
    return null;
  }

  return (
    <section aria-label="Running jobs" className="flex flex-col gap-1">
      <h2 className="m-0 text-xs font-semibold text-lm-muted">
        Running jobs{jobs.data ? ` (${jobs.data.length})` : ""}
      </h2>
      {jobs.error ? (
        <ErrorNote error={jobs.error} onRetry={() => jobs.refetch()} />
      ) : (
        jobs.data &&
        jobs.data.length > 0 && (
          <ul className={clsx("m-0 list-none p-0", PANEL)}>
            {jobs.data.map((job) => (
              <li key={job.id} className={ROW}>
                <span className="shrink-0 font-semibold">
                  {job.kind === "python" ? "Python" : "Lean"}{" "}
                  {job.cardId ? "card" : "check"}
                </span>
                <span
                  className="min-w-0 flex-1 truncate font-mono text-lm-muted"
                  title={job.cardId ?? job.title}
                >
                  {job.title || job.cardId}
                </span>
                <Elapsed since={job.startedAt} />
              </li>
            ))}
          </ul>
        )
      )}
    </section>
  );
}

export function DebugPage() {
  const { id = "" } = useParams();
  const [params, setParams] = useSearchParams();
  const attempts = useDebugAttempts(id);
  const attemptId = params.get("attempt") ?? attempts.data?.[0]?.id;
  const selected = attempts.data?.find((attempt) => attempt.id === attemptId);
  const transcript = useDebugEvents(id, selected?.id);
  const [all, setAll] = useState(false);
  const events = transcript.data?.pages.flatMap((page) => page.events) ?? [];
  const rows = transcriptRows(events, all);

  return (
    <div className="flex min-w-0 flex-col gap-3">
      <div className="flex items-baseline gap-3">
        <h1 className="m-0 text-base font-semibold">Debug</h1>
        <Link to={`/canvas/${id}`} className="text-xs text-lm-accent-ink">
          ← Canvas
        </Link>
      </div>
      <RunningJobs canvasId={id} />
      {attemptsNotice(attempts) ?? (
        <div className="grid min-w-0 items-start gap-3 lg:grid-cols-[15rem_minmax(0,1fr)]">
          <nav
            aria-label="Agent runs"
            className={clsx("max-h-44 overflow-y-auto lg:max-h-160", PANEL)}
          >
            {attempts.data?.map((attempt) => (
              <button
                key={attempt.id}
                type="button"
                onClick={() => setParams({ attempt: attempt.id })}
                aria-current={attempt.id === selected?.id ? "true" : undefined}
                title={`${attempt.title}\n${attempt.startedAt}`}
                className={clsx(
                  "block w-full min-w-0 cursor-pointer px-3 py-2.5 text-left text-xs hover:bg-lm-field",
                  attempt.id === selected?.id &&
                    "bg-lm-accent-soft text-lm-accent-ink",
                )}
              >
                <span className="block truncate font-semibold">
                  {attempt.title}
                </span>
                <span className="flex gap-2 text-lm-muted">
                  <span className="min-w-0 flex-1 truncate">
                    {attempt.status} · {formatClock(attempt.startedAt)}
                  </span>
                  <RunTime attempt={attempt} />
                </span>
              </button>
            ))}
          </nav>
          <section
            aria-label="Run transcript"
            className="flex min-w-0 flex-col gap-1"
          >
            {selected ? (
              <>
                <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                  <div className="min-w-0" title={selected.id}>
                    <h2 className="m-0 truncate text-sm font-semibold">
                      {selected.title}
                    </h2>
                    <div className="truncate text-xs text-lm-muted">
                      {selected.model ?? "default model"} ·{" "}
                      {!all && `${rows.length} highlights · `}
                      {events.length}
                      {transcript.hasNextPage ? "+" : ""} events
                    </div>
                  </div>
                  <div
                    role="group"
                    aria-label="Transcript view"
                    className="flex rounded-lg bg-lm-chip p-1 text-xs"
                  >
                    {[
                      { name: "Highlights", showAll: false },
                      { name: "All events", showAll: true },
                    ].map(({ name, showAll }) => (
                      <button
                        key={name}
                        type="button"
                        aria-pressed={all === showAll}
                        onClick={() => setAll(showAll)}
                        className="cursor-pointer rounded-md px-3 py-1 font-semibold text-lm-muted aria-pressed:bg-lm-surface aria-pressed:text-lm-ink aria-pressed:shadow-sm"
                      >
                        {name}
                      </button>
                    ))}
                  </div>
                </div>
                {transcriptNotice(transcript, events.length, rows.length) ?? (
                  <div className={PANEL}>
                    {rows.map((row) => (
                      <TranscriptEvent key={row.event.id} row={row} all={all} />
                    ))}
                  </div>
                )}
                {transcript.hasNextPage && (
                  <Button
                    size="sm"
                    variant="secondary"
                    isPending={transcript.isFetchingNextPage}
                    onPress={() => {
                      transcript.fetchNextPage();
                    }}
                  >
                    Load more events
                  </Button>
                )}
              </>
            ) : (
              <Empty title="Select a run" />
            )}
          </section>
        </div>
      )}
    </div>
  );
}
