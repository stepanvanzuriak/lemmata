import { Markdown } from "../../common/Markdown";
import { taskOf } from "../kinds";
import { Card, Header, Secondary, StatusChip, type CardProps } from "./Card";

/** Work for the learner: what to do, and where it stands. */
export function TaskCard({ node, status }: CardProps) {
  const p = taskOf(node);
  const kind = p.taskType ? `${p.taskType} task` : "task";

  return (
    <Card status={status} className="w-80 border-lm-line px-4 py-3.5">
      <Header className="text-lm-accent-ink">
        {p.label ? `${p.label} · ${kind}` : kind}
      </Header>
      <div className="text-sm leading-normal">
        <Markdown inline>{p.title || "Untitled"}</Markdown>
      </div>
      <Secondary>{p.text}</Secondary>
      <StatusChip status={status} />
    </Card>
  );
}
