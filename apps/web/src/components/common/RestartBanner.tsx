import { Button } from "@heroui/react";
import { useDevRestart, useRestartNow } from "../../api/debug";

/** Under yarn dev: new daemon code is waiting for running agents. */
export function RestartBanner() {
  const { data, isError } = useDevRestart();
  const restart = useRestartNow();

  if (!data || isError || data.state === "none" || data.state === "checking") {
    return null;
  }
  if (data.state === "failed") {
    return (
      <details
        role="status"
        className="w-full bg-lm-tint-warn px-4 py-2 text-xs text-lm-ink"
      >
        <summary className="cursor-pointer">
          The changed app code does not typecheck. The daemon keeps running the
          previous version.
        </summary>
        <pre className="m-0 mt-2 max-h-40 overflow-auto whitespace-pre-wrap">
          {data.detail}
        </pre>
      </details>
    );
  }
  return (
    <div
      role="status"
      className="flex w-full items-center gap-3 bg-lm-tint-work px-4 py-2 text-xs text-lm-ink"
    >
      <span>
        New app code is ready. The daemon restarts when{" "}
        {data.runs === 1 ? "1 run finishes" : `${data.runs} runs finish`}.
      </span>
      <Button
        size="sm"
        variant="secondary"
        isPending={restart.isPending}
        onPress={() => restart.mutate()}
      >
        Restart now
      </Button>
      <span className="text-lm-muted">
        Running agents are interrupted and then resumed.
      </span>
    </div>
  );
}
