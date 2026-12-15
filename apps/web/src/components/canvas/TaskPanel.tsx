import { useState } from "react";
import { Button, Label, TextArea, TextField } from "@heroui/react";
import { ArrowRotateLeft, Bulb, PaperPlane } from "@gravity-ui/icons";
import type { CanvasNode, UpdateNodeRequest } from "shared";
import { useUpdateNode } from "../../api/canvases";
import { useChatStore } from "../../stores/chat";
import { Markdown } from "../common/Markdown";
import { taskOf } from "./kinds";

const iconProps = { width: 14, height: 14, "aria-hidden": true } as const;

function Section({ title, children }: { title: string; children: string }) {
  return (
    <section className="flex flex-col gap-1">
      <h3 className="m-0 font-mono text-[11px] tracking-wide text-lm-muted uppercase">
        {title}
      </h3>
      <Markdown className="text-sm text-lm-ink2">{children}</Markdown>
    </section>
  );
}

/**
 * The learner's side of a task: what a complete answer shows, where to look,
 * the answer itself and the Reviewer's verdict. Submitting asks the Reviewer.
 */
export function TaskPanel({
  canvasId,
  node,
}: {
  canvasId: string;
  node: CanvasNode;
}) {
  const p = taskOf(node);
  const status = p.status ?? "todo";
  const ref = p.label ?? node.id;
  const [answer, setAnswer] = useState(p.answer ?? "");
  const update = useUpdateNode(canvasId);
  const send = useChatStore((state) => state.send);
  const editable = status === "todo" || status === "needs-work";
  const changed = answer !== (p.answer ?? "");

  const save = (patch: Record<string, unknown>, then?: VoidFunction) =>
    update.mutate(
      { id: node.id, patch: patch as UpdateNodeRequest },
      { onSuccess: then },
    );

  return (
    <div className="flex min-w-0 flex-col gap-3">
      {p.criteria && <Section title="Done when">{p.criteria}</Section>}
      {p.resources && p.resources.length > 0 && (
        <Section title="Where to look">
          {p.resources.map((resource) => `- ${resource}`).join("\n")}
        </Section>
      )}
      {p.review && (
        <Section title={status === "accepted" ? "Accepted" : "Review"}>
          {p.review}
        </Section>
      )}

      {editable ? (
        <TextField value={answer} onChange={setAnswer}>
          <Label>Your answer</Label>
          <TextArea
            rows={8}
            placeholder="Write what you found, derived or proved. Markdown and math are supported."
          />
        </TextField>
      ) : (
        p.answer && <Section title="Your answer">{p.answer}</Section>
      )}

      <div
        className="flex flex-wrap items-center gap-1.5"
        role="group"
        aria-label="Task"
      >
        {editable && (
          <>
            <Button
              size="sm"
              variant="primary"
              isDisabled={!answer.trim()}
              isPending={update.isPending}
              onPress={() =>
                save(
                  {
                    answer,
                    status: "submitted",
                    submittedAt: new Date().toISOString(),
                  },
                  () => send?.(`/review ${ref}`),
                )
              }
            >
              <PaperPlane {...iconProps} />
              Submit for review
            </Button>
            <Button
              size="sm"
              variant="secondary"
              isDisabled={!changed}
              isPending={update.isPending}
              onPress={() => save({ answer })}
            >
              Save draft
            </Button>
            {send && (
              <Button
                size="sm"
                variant="ghost"
                onPress={() =>
                  send(
                    `/mentor ${ref} I am stuck on this task. Give me one hint toward the next step, not the answer.`,
                  )
                }
              >
                <Bulb {...iconProps} />
                Hint
              </Button>
            )}
          </>
        )}
        {status === "submitted" && (
          <Button
            size="sm"
            variant="ghost"
            isPending={update.isPending}
            onPress={() => save({ status: "todo" })}
          >
            <ArrowRotateLeft {...iconProps} />
            Withdraw
          </Button>
        )}
      </div>
    </div>
  );
}
