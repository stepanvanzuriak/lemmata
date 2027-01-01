import { Button } from "@heroui/react";
import type { CanvasNode } from "shared";
import { useFetchPaperSource } from "../../api/canvases";
import { ErrorNote } from "../common/State";
import { repositoryOf } from "./kinds";

const VERIFICATION = {
  "not-run":
    "Not verified. Importing never runs the code; running it is a separate, explicit step.",
  passed: "Verified",
  failed: "Verification failed",
} as const;

export function RepositoryPanel({
  canvasId,
  node,
}: {
  canvasId: string;
  node: CanvasNode;
}) {
  const repin = useFetchPaperSource(canvasId);
  const r = repositoryOf(node);
  const index = r.index;
  const verification = r.verification ?? { status: "not-run" as const };

  return (
    <div className="flex flex-col gap-3">
      {r.description && (
        <span className="text-sm text-lm-ink2">{r.description}</span>
      )}
      <dl className="m-0 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-xs">
        <dt className="text-lm-muted">Source</dt>
        <dd className="m-0">
          {r.url && (
            <a
              href={r.url}
              target="_blank"
              rel="noreferrer"
              className="font-mono text-lm-accent-ink no-underline hover:underline"
            >
              GitHub · {r.owner}/{r.repo}
            </a>
          )}
        </dd>
        <dt className="text-lm-muted">Pinned commit</dt>
        <dd className="m-0 font-mono">
          {r.url && r.commit ? (
            <a
              href={`${r.url}/tree/${r.commit}`}
              target="_blank"
              rel="noreferrer"
              className="text-lm-accent-ink no-underline hover:underline"
            >
              {r.commit.slice(0, 12)}
            </a>
          ) : (
            "?"
          )}{" "}
          <span className="text-lm-muted">
            ({r.ref}
            {r.pinnedAt && `, ${r.pinnedAt.slice(0, 10)}`})
          </span>
        </dd>
        {r.license && (
          <>
            <dt className="text-lm-muted">License</dt>
            <dd className="m-0">{r.license}</dd>
          </>
        )}
        {index && (
          <>
            <dt className="text-lm-muted">Indexed</dt>
            <dd className="m-0">
              {index.files} text files · {Math.ceil(index.bytes / 1024)} KB
              {index.skipped > 0 && ` · ${index.skipped} skipped`}
            </dd>
            {index.languages.length > 0 && (
              <>
                <dt className="text-lm-muted">Languages</dt>
                <dd className="m-0">
                  {index.languages
                    .slice(0, 5)
                    .map((l) => `${l.name} (${l.files})`)
                    .join(", ")}
                </dd>
              </>
            )}
            {index.lean && (
              <>
                <dt className="text-lm-muted">Lean</dt>
                <dd className="m-0 font-mono">
                  {index.lean.toolchain ?? "Lake project"}
                </dd>
              </>
            )}
          </>
        )}
        <dt className="text-lm-muted">Verification</dt>
        <dd className="m-0">
          {VERIFICATION[verification.status]}
          {verification.note && ` — ${verification.note}`}
        </dd>
      </dl>
      <div className="flex items-center gap-2">
        <span className="text-[11px] text-lm-muted">
          Agents read it with read_repository and search_repository.
        </span>
        <Button
          size="sm"
          variant="secondary"
          className="ml-auto"
          isPending={repin.isPending}
          onPress={() => repin.mutate(node.id)}
        >
          Update pin
        </Button>
      </div>
      {repin.isError && <ErrorNote error={repin.error} />}
    </div>
  );
}
