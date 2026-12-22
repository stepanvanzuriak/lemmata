import { Link, useParams, useSearchParams } from "react-router";
import { Button } from "@heroui/react";
import clsx from "clsx";
import type { DebugAttempt, DebugEvent } from "shared";
import { useDebugAttempts, useDebugEvents, useDebugJobs } from "../api/debug";
import { Elapsed } from "../components/common/Elapsed";
import { Empty, ErrorNote, Loading } from "../components/common/State";
import { formatClock, formatElapsed } from "../lib/time";

function preview(event: DebugEvent) {
  const data = event.data as Record<string, unknown> | null;
  if (!data || typeof data !== "object") {
    return "";
  }
  for (const key of [
    "request",
    "name",
    "text",
    "message",
    "reason",
    "status",
    "sessionId",
  ]) {
    if (typeof data[key] === "string") {
      return data[key];
    }
  }
  if (event.kind === "mcp.request") {
    const params = data.params as { name?: string } | undefined;
    return `${data.method ?? ""} ${params?.name ?? ""}`;
  }
  return "";
}

const ROW = "flex min-w-0 items-baseline gap-2 px-2 py-1 text-xs";
const PANEL =
  "divide-y divide-lm-hair rounded-lg border border-lm-line bg-lm-surface";

function TranscriptEvent({ event }: { event: DebugEvent }) {
  return (
    <details className="min-w-0">
      <summary className={clsx(ROW, "cursor-pointer")}>
        <time
          className="shrink-0 font-mono text-lm-muted"
          title={`#${event.id} · ${event.createdAt}`}
        >
          {formatClock(event.createdAt)}
        </time>
        <span className="shrink-0 font-semibold">{event.kind}</span>
        <span className="min-w-0 truncate text-lm-muted">{preview(event)}</span>
      </summary>
      <pre className="m-0 max-h-120 overflow-auto bg-lm-paper p-2 font-mono text-[11px] break-all whitespace-pre-wrap">
        {JSON.stringify(event.data, null, 2)}
      </pre>
    </details>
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
  const events = transcript.data?.pages.flatMap((page) => page.events) ?? [];

  return (
    <div className="flex min-w-0 flex-col gap-3">
      <div className="flex items-baseline gap-3">
        <h1 className="m-0 text-base font-semibold">Debug</h1>
        <Link to={`/canvas/${id}`} className="text-xs text-lm-accent-ink">
          ← Canvas
        </Link>
      </div>
      <RunningJobs canvasId={id} />
      {attempts.error ? (
        <ErrorNote error={attempts.error} onRetry={() => attempts.refetch()} />
      ) : attempts.isPending ? (
        <Loading label="Loading runs..." />
      ) : attempts.data.length === 0 ? (
        <Empty title="No agent runs yet" />
      ) : (
        <div className="grid min-w-0 items-start gap-3 lg:grid-cols-[15rem_minmax(0,1fr)]">
          <nav
            aria-label="Agent runs"
            className={clsx("max-h-160 overflow-y-auto", PANEL)}
          >
            {attempts.data.map((attempt) => (
              <button
                key={attempt.id}
                type="button"
                onClick={() => setParams({ attempt: attempt.id })}
                aria-current={attempt.id === selected?.id ? "true" : undefined}
                title={`${attempt.title}\n${attempt.startedAt}`}
                className={clsx(
                  "block w-full min-w-0 cursor-pointer px-2 py-1 text-left text-xs",
                  attempt.id === selected?.id && "bg-lm-accent-soft",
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
                <div
                  className="truncate text-xs text-lm-muted"
                  title={selected.id}
                >
                  {selected.model ?? "default model"} · {events.length}
                  {transcript.hasNextPage ? "+" : ""} events
                </div>
                {transcript.error ? (
                  <ErrorNote
                    error={transcript.error}
                    onRetry={() => transcript.refetch()}
                  />
                ) : transcript.isPending ? (
                  <Loading label="Loading transcript..." />
                ) : events.length === 0 ? (
                  <Empty title="No recorded events" />
                ) : (
                  <div className={PANEL}>
                    {events.map((event) => (
                      <TranscriptEvent key={event.id} event={event} />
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
