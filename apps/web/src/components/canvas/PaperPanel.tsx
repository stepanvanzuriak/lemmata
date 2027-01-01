import { Button } from "@heroui/react";
import type { CanvasNode } from "shared";
import { useFetchPaperSource } from "../../api/canvases";
import { ErrorNote } from "../common/State";
import { Markdown } from "../common/Markdown";
import { paperCitation, paperOf } from "./kinds";

function sourceOrigin({
  provider = "arxiv",
  commit,
}: ReturnType<typeof paperOf>) {
  if (provider === "arxiv") {
    return "the arXiv submission, which can differ from the published version";
  }
  if (provider === "hexagon") {
    return "the Hexagon submission, which is not peer reviewed";
  }
  return provider === "github"
    ? `the file on GitHub at commit ${commit?.slice(0, 7) ?? "?"}`
    : "the linked file";
}

export function PaperPanel({
  canvasId,
  node,
}: {
  canvasId: string;
  node: CanvasNode;
}) {
  const fetchSource = useFetchPaperSource(canvasId);
  const p = paperOf(node);
  const source = p.source;
  const cite = paperCitation(node);
  const origin = sourceOrigin(p);

  return (
    <div className="flex flex-col gap-3">
      {p.authors && p.authors.length > 0 && (
        <span className="text-xs text-lm-muted">
          {p.authors.join(", ")}
          {p.published && ` · ${p.published.slice(0, 4)}`}
        </span>
      )}
      {p.abstract && (
        <Markdown className="text-sm text-lm-ink2">{p.abstract}</Markdown>
      )}
      <div className="flex flex-wrap items-center gap-2">
        {cite.href && (
          <a
            href={cite.href}
            target="_blank"
            rel="noreferrer"
            className="truncate font-mono text-xs text-lm-accent-ink no-underline hover:underline"
          >
            {cite.label}
          </a>
        )}
        <Button
          size="sm"
          variant={source ? "secondary" : "primary"}
          className="ml-auto"
          isPending={fetchSource.isPending}
          onPress={() => fetchSource.mutate(node.id)}
        >
          {source ? "Re-fetch" : "Fetch source"}
        </Button>
      </div>
      {fetchSource.isError && <ErrorNote error={fetchSource.error} />}
      {source ? (
        <div className="flex flex-col gap-1.5">
          <span className="text-[11px] text-lm-muted">
            {source.format === "pdf" ? "Text extracted" : "Source fetched"}{" "}
            {source.fetchedAt.slice(0, 10)} · {Math.ceil(source.bytes / 1024)}{" "}
            KB{source.pages ? ` · ${source.pages} pages` : ""} · {origin}
          </span>
          {source.sections.length > 0 ? (
            <ol className="m-0 flex list-none flex-col gap-0.5 p-0 text-xs">
              {source.sections.map(({ index, title }) => (
                <li key={index} className="truncate">
                  <span className="mr-1.5 font-mono text-lm-muted">
                    {index}
                  </span>
                  <Markdown inline>{title}</Markdown>
                </li>
              ))}
            </ol>
          ) : (
            <span className="text-xs text-lm-muted">
              No sections found in the source.
            </span>
          )}
        </div>
      ) : (
        <span className="text-xs text-lm-muted">
          Only the abstract is on the canvas. Fetch the source so agents can
          read the paper with read_paper.
        </span>
      )}
    </div>
  );
}
