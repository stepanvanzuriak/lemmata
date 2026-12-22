import clsx from "clsx";
import { Markdown } from "../../common/Markdown";
import { Figure } from "../Figure";
import { fieldsOf, moduleImport } from "../kinds";
import { Card, Header, StatusChip, type CardProps } from "./Card";

export function CodeCard({ node, status }: CardProps) {
  const p = fieldsOf(node);
  const isPython = node.kind === "python";
  const isLean = node.kind === "lean";
  const figures = p.run?.figures ?? [];

  return (
    <Card
      status={status}
      className="w-72.5 gap-0 overflow-hidden border-lm-line"
    >
      <div
        className={clsx(
          "flex min-w-0 flex-col gap-1 border-b border-lm-hair px-3.5 py-2.5",
          isLean ? "text-lm-muted" : "text-lm-teal-ink",
        )}
      >
        <div className="flex min-w-0 items-center gap-2">
          <Header className="whitespace-nowrap">
            {isPython
              ? "Python"
              : !isLean
                ? "C++"
                : p.module
                  ? "Lean"
                  : "Lean check"}
          </Header>
          {Boolean(p.params?.length) && (
            <span
              title="Runs once per parameter set, in parallel"
              className="rounded bg-lm-hair px-1.5 py-0.5 font-mono text-[10.5px] text-lm-ink2"
            >
              batch ×{p.params!.length}
            </span>
          )}
          {p.module && (
            <span
              title={`Other cards import it with: ${moduleImport(node.kind, p.module)}`}
              className="min-w-0 truncate rounded bg-lm-hair px-1.5 py-0.5 font-mono text-[10.5px] text-lm-ink2"
            >
              module {p.module}
            </span>
          )}
        </div>
        {p.title && (
          <Markdown
            inline
            className="line-clamp-2 font-mono text-xs text-lm-muted"
          >
            {p.title}
          </Markdown>
        )}
      </div>
      {figures.length === 0 && (
        <pre className="m-0 max-h-40 overflow-hidden bg-lm-code px-3.5 py-2.5 font-mono text-[11.5px] leading-[1.6] whitespace-pre-wrap text-lm-code-fg">
          {p.source || " "}
        </pre>
      )}
      {figures.length > 0 && (
        <div className="flex flex-col">
          <Figure
            nodeId={node.id}
            name={figures[0]!.name}
            runAt={p.run!.runAt}
            alt={figures[0]!.title ?? "Figure"}
            className="max-h-40 w-full"
          />
          {figures.length > 1 && (
            <span className="px-3.5 py-1 text-[11px] text-lm-muted">
              +{figures.length - 1} more
            </span>
          )}
        </div>
      )}
      <div className="flex min-w-0 items-center gap-2 px-3.5 py-2">
        <StatusChip status={status} />
      </div>
    </Card>
  );
}
