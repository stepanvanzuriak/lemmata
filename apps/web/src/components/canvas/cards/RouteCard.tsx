import clsx from "clsx";
import { Markdown } from "../../common/Markdown";
import { ProgressSummary } from "../CardProgress";
import { isHumanRoute } from "shared";
import { routeOf } from "../kinds";
import { Card, Header, Secondary, StatusChip, type CardProps } from "./Card";

export function RouteCard({ node, status }: CardProps) {
  const p = routeOf(node);
  const human = isHumanRoute(node);
  const kind = human && p.taskType ? `route · ${p.taskType}` : "route";

  return (
    <Card status={status} className="w-85 border-lm-line px-4 py-3.5">
      <div className="flex items-center justify-between gap-2">
        <Header className="text-lm-accent-ink">
          {p.label ? `${p.label} · ${kind}` : kind}
        </Header>
        <span
          title={
            human ? "You carry this route out" : "Agents work on this route"
          }
          className={clsx(
            "rounded-full px-2 py-0.5 text-[11px] font-semibold",
            human
              ? "bg-lm-tint-warn text-lm-warn-ink"
              : "bg-lm-chip text-lm-muted",
          )}
        >
          {human ? "You" : "AI"}
        </span>
      </div>
      <div className="text-sm leading-normal">
        <Markdown inline>{p.title || "Untitled"}</Markdown>
      </div>
      <Secondary>{p.text}</Secondary>
      <ProgressSummary progress={p.progress} />
      <StatusChip status={status} />
    </Card>
  );
}
