import { useState } from "react";
import {
  Button,
  Label,
  ListBox,
  Select,
  TextArea,
  TextField,
} from "@heroui/react";
import {
  ArrowRotateLeft,
  Bulb,
  PaperPlane,
  Paperclip,
  Person,
} from "@gravity-ui/icons";
import {
  answerNotes,
  isHumanRoute,
  type CanvasDetail,
  type CanvasNode,
  type UpdateNodeRequest,
} from "shared";
import { useAddEdge, useAddNode, useUpdateNode } from "../../api/canvases";
import { useChatStore } from "../../stores/chat";
import { Markdown } from "../common/Markdown";
import { ErrorNote } from "../common/State";
import { fieldsOf, isArchived, routeOf } from "./kinds";

const iconProps = { width: 14, height: 14, "aria-hidden": true } as const;
const NOTE_OFFSET = 380;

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

function Answers({
  answers,
  others,
  editable,
  onAttach,
}: {
  answers: CanvasNode[];
  others: CanvasNode[];
  editable: boolean;
  onAttach: (id: string) => void;
}) {
  const focus = useChatStore((state) => state.focus);

  return (
    <section className="flex flex-col gap-1.5">
      <h3 className="m-0 font-mono text-[11px] tracking-wide text-lm-muted uppercase">
        Your answer
      </h3>
      {answers.length === 0 && (
        <p className="m-0 text-xs text-lm-muted">
          No note attached yet. Write one below or attach one from the canvas.
        </p>
      )}
      {answers.map((note) => (
        <button
          key={note.id}
          type="button"
          className="cursor-pointer rounded-lg border border-lm-line bg-lm-surface px-3 py-2 text-left text-sm text-lm-ink hover:border-lm-accent"
          onClick={() => focus?.(note.id)}
        >
          <Markdown inline>{fieldsOf(note).title || "Note"}</Markdown>
        </button>
      ))}
      {editable && others.length > 0 && (
        <Select
          aria-label="Attach an existing note"
          placeholder="Attach an existing note"
          value={null}
          onChange={(key) => key && onAttach(String(key))}
        >
          <Select.Trigger>
            <Select.Value className="min-w-0 truncate" />
            <Select.Indicator />
          </Select.Trigger>
          <Select.Popover>
            <ListBox>
              {others.map((note) => (
                <ListBox.Item
                  key={note.id}
                  id={note.id}
                  textValue={fieldsOf(note).title || "Note"}
                >
                  {fieldsOf(note).title || "Note"}
                </ListBox.Item>
              ))}
            </ListBox>
          </Select.Popover>
        </Select>
      )}
    </section>
  );
}

export function RoutePanel({
  canvasId,
  node,
  detail,
}: {
  canvasId: string;
  node: CanvasNode;
  detail: CanvasDetail;
}) {
  const p = routeOf(node);
  const status = p.status ?? "open";
  const ref = p.label ?? node.id;
  const [draft, setDraft] = useState("");
  const update = useUpdateNode(canvasId);
  const addNode = useAddNode(canvasId);
  const addEdge = useAddEdge(canvasId);
  const send = useChatStore((state) => state.send);
  const answers = answerNotes(node, detail);
  const attached = new Set(answers.map((note) => note.id));
  const others = detail.nodes.filter(
    (n) =>
      n.kind === "note" &&
      n.createdBy === "user" &&
      !isArchived(n) &&
      !attached.has(n.id),
  );
  const editable = status === "open" || status === "needs-work";
  const pending = update.isPending || addNode.isPending || addEdge.isPending;
  const error = update.error ?? addNode.error ?? addEdge.error;

  const patch = (fields: Record<string, unknown>) =>
    update.mutateAsync({ id: node.id, patch: fields as UpdateNodeRequest });
  const link = (id: string) =>
    addEdge.mutateAsync({ fromNode: node.id, toNode: id, kind: "answered-by" });
  const attachDraft = async () => {
    const count = answers.length;
    const note = await addNode.mutateAsync({
      kind: "note",
      x: node.x + NOTE_OFFSET,
      y: node.y + count * 180,
      createdBy: "user",
      payload: {
        title: `Answer to ${ref}${count ? ` (${count + 1})` : ""}`,
        markdown: draft.trim(),
      },
    });
    await link(note.id);
    setDraft("");
  };
  // Failures are shown from the mutations' own error state.
  const run = (work: () => Promise<unknown>) => () => {
    work().catch(() => {});
  };
  const submit = async () => {
    if (draft.trim()) {
      await attachDraft();
    }
    await patch({
      status: "submitted",
      submittedAt: new Date().toISOString(),
    });
    send?.(`/referee ${ref}`);
  };

  if (!isHumanRoute(node)) {
    return status === "open" ? (
      <div className="flex flex-col gap-2">
        <Button
          size="sm"
          variant="secondary"
          className="self-start"
          isPending={pending}
          onPress={run(() => patch({ assignee: "human" }))}
        >
          <Person {...iconProps} />
          Do this myself
        </Button>
        {error && <ErrorNote error={error} />}
      </div>
    ) : null;
  }

  return (
    <div className="flex min-w-0 flex-col gap-3">
      {p.criteria && <Section title="Done when">{p.criteria}</Section>}
      {p.resources && p.resources.length > 0 && (
        <Section title="Where to look">
          {p.resources.map((resource) => `- ${resource}`).join("\n")}
        </Section>
      )}
      {p.review && (
        <Section title={status === "worked" ? "Accepted" : "Review"}>
          {p.review}
        </Section>
      )}
      <Answers
        answers={answers}
        others={others}
        editable={editable}
        onAttach={(id) => run(() => link(id))()}
      />
      {editable && (
        <TextField value={draft} onChange={setDraft}>
          <Label>New note</Label>
          <TextArea
            rows={6}
            placeholder="Write what you found, derived or proved. Markdown and math are supported."
          />
        </TextField>
      )}
      {error && <ErrorNote error={error} />}
      <div
        className="flex flex-wrap items-center gap-1.5"
        role="group"
        aria-label="Your route"
      >
        {editable && (
          <>
            <Button
              size="sm"
              variant="primary"
              isDisabled={!draft.trim() && answers.length === 0}
              isPending={pending}
              onPress={run(submit)}
            >
              <PaperPlane {...iconProps} />
              Submit for review
            </Button>
            <Button
              size="sm"
              variant="secondary"
              isDisabled={!draft.trim()}
              isPending={pending}
              onPress={run(attachDraft)}
            >
              <Paperclip {...iconProps} />
              Attach note
            </Button>
            {send && (
              <Button
                size="sm"
                variant="ghost"
                onPress={() =>
                  send(
                    `I am stuck on my route ${ref}. Give me one hint toward the next step, not the answer.`,
                  )
                }
              >
                <Bulb {...iconProps} />
                Hint
              </Button>
            )}
            <Button
              size="sm"
              variant="ghost"
              isPending={pending}
              onPress={run(() => patch({ assignee: "ai", status: "open" }))}
            >
              Give to AI
            </Button>
          </>
        )}
        {status === "submitted" && (
          <>
            {send && (
              <Button
                size="sm"
                variant="secondary"
                onPress={() => send(`/referee ${ref}`)}
              >
                Review now
              </Button>
            )}
            <Button
              size="sm"
              variant="ghost"
              isPending={pending}
              onPress={run(() => patch({ status: "open" }))}
            >
              <ArrowRotateLeft {...iconProps} />
              Withdraw
            </Button>
          </>
        )}
      </div>
    </div>
  );
}
