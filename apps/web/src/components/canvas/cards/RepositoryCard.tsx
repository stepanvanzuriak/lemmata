import { KIND_LABELS, repositoryOf } from "../kinds";
import { Card, Header, StatusChip, type CardProps } from "./Card";

export function RepositoryCard({ node, status }: CardProps) {
  const r = repositoryOf(node);
  const languages = r.index?.languages.slice(0, 3).map((l) => l.name);

  return (
    <Card status={status} className="w-80 gap-1.5 border-lm-line px-3.5 py-3">
      <Header className="text-lm-teal-ink" meta={r.license}>
        {KIND_LABELS.repository}
      </Header>
      <div className="truncate font-mono text-[13px] leading-[1.4] font-medium">
        {r.owner}/{r.repo}
      </div>
      {r.description && (
        <span className="line-clamp-2 text-xs text-lm-muted">
          {r.description}
        </span>
      )}
      <div className="flex items-center gap-2 text-[11px] text-lm-muted">
        {r.url && r.commit && (
          <a
            href={`${r.url}/tree/${r.commit}`}
            target="_blank"
            rel="noreferrer"
            className="nodrag nopan font-mono text-lm-accent-ink no-underline hover:underline"
            title={`Pinned to ${r.commit} (${r.ref ?? ""})`}
          >
            @{r.commit.slice(0, 7)}
          </a>
        )}
        {languages && languages.length > 0 && (
          <span className="ml-auto truncate">{languages.join(" · ")}</span>
        )}
      </div>
      <StatusChip status={status} />
    </Card>
  );
}
