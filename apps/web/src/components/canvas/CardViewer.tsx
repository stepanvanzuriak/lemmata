import { useState, type ReactNode } from "react";
import { useNavigate } from "react-router";
import {
  Button,
  CloseButton,
  Dropdown,
  Form,
  Input,
  Label,
  TextArea,
  TextField,
} from "@heroui/react";
import { Archive, Check, ChevronDown, Copy, TrashBin } from "@gravity-ui/icons";
import { BRANCHABLE_KINDS, isCodeKind, paperIdOf } from "shared";
import type { CanvasNode, UpdateNodeRequest } from "shared";
import {
  useArchiveNode,
  useBranchNode,
  useCanvas,
  useDeleteNode,
  useMarkStepDone,
  useNode,
  useRestoreNodes,
  useUpdateNode,
} from "../../api/canvases";
import { parsePackages } from "../../lib/packages";
import { paths } from "../../lib/paths";
import { CardTags } from "./CardTags";
import { CodeBlock } from "../common/CodeBlock";
import { Markdown } from "../common/Markdown";
import { ErrorNote, Loading } from "../common/State";
import {
  fieldsOf,
  isArchived,
  KIND_LABELS,
  moduleImport,
  paperOf,
} from "./kinds";
import { RunPanel } from "./RunPanel";
import { AgentActions } from "./AgentActions";
import { CardHistory } from "./CardHistory";
import { ProgressSection } from "./CardProgress";
import { workOnStep } from "../../lib/progress";
import { useChatStore } from "../../stores/chat";
import { LiteraturePanel } from "./LiteraturePanel";
import { PaperPanel } from "./PaperPanel";
import { RepositoryPanel } from "./RepositoryPanel";
import { RoutePanel } from "./RoutePanel";

const STATUSES: Partial<Record<CanvasNode["kind"], string[]>> = {
  goal: ["open", "proved", "disproved"],
  hypothesis: ["open", "supported", "refuted"],
  route: ["open", "worked", "failed"],
};

const READ_ONLY = new Set<CanvasNode["kind"]>([
  "canvas",
  "memory",
  "arxiv",
  "repository",
  "literature",
]);

const isCode = (node: CanvasNode) => isCodeKind(node.kind);

const canBeModule = (node: CanvasNode) =>
  node.kind === "python" || node.kind === "lean" || node.kind === "cpp";

function CopyIdButton({ id }: { id: string }) {
  const [copied, setCopied] = useState(false);

  return (
    <Button
      isIconOnly
      size="sm"
      variant="tertiary"
      className="size-6 min-w-0 shrink-0"
      aria-label="Copy card id"
      onPress={() => {
        navigator.clipboard
          .writeText(id)
          .then(() => {
            setCopied(true);
            setTimeout(() => setCopied(false), 1500);
          })
          .catch(() => undefined);
      }}
    >
      {copied ? (
        <Check width={14} height={14} aria-hidden="true" />
      ) : (
        <Copy width={14} height={14} aria-hidden="true" />
      )}
    </Button>
  );
}

function ReadView({
  node,
  nodes,
  actions,
  onDone,
}: {
  node: CanvasNode;
  nodes: CanvasNode[];
  actions: ReactNode;
  onDone?: (step: string, done: boolean) => void;
}) {
  const p = fieldsOf(node);
  const send = useChatStore((state) => state.send);

  return (
    <div className="flex min-w-0 flex-col gap-3">
      <div className="flex min-w-0 items-start gap-2">
        <h2 className="m-0 min-w-0 flex-1 text-base font-semibold">
          <Markdown inline>{p.title || "Untitled"}</Markdown>
        </h2>
        <CopyIdButton id={node.id} />
      </div>
      {actions}
      {p.text && <Markdown className="text-sm text-lm-ink2">{p.text}</Markdown>}
      {p.progress && (
        <ProgressSection
          progress={p.progress}
          nodes={nodes}
          onWork={send ? (step) => send(workOnStep(node, step)) : undefined}
          onDone={onDone}
        />
      )}
      {p.markdown && node.kind !== "literature" && (
        <Markdown className="text-sm text-lm-ink2">{p.markdown}</Markdown>
      )}
      <CardTags tags={p.tags} />
      {isCode(node) && p.module && (
        <div className="text-sm text-lm-ink2">
          Module <code className="font-mono">{p.module}</code>: other cards in
          this project import it with{" "}
          <code className="font-mono">{moduleImport(node.kind, p.module)}</code>
          .
        </div>
      )}
      {node.kind !== "lean" && Boolean(p.packages?.length) && (
        <div className="text-sm text-lm-ink2">
          {node.kind === "cpp" ? "Libraries" : "Packages"}:{" "}
          <code className="font-mono">{p.packages!.join(", ")}</code>
        </div>
      )}
      {isCode(node) && p.timeoutMinutes !== undefined && (
        <div className="text-sm text-lm-ink2">
          Time limit: {p.timeoutMinutes} min
        </div>
      )}
      {isCode(node) && Boolean(p.params?.length) && (
        <div className="text-sm text-lm-ink2">
          Runs as a batch of {p.params!.length}:{" "}
          <code className="font-mono text-xs break-all">
            {p.params!.map((set) => JSON.stringify(set)).join(" ")}
          </code>
        </div>
      )}
      {isCode(node) && (
        <CodeBlock source={p.source || " "} language={node.kind} />
      )}
    </div>
  );
}

function EditForm({
  node,
  onSave,
  onCancel,
  isPending,
  error,
}: {
  node: CanvasNode;
  onSave: (patch: UpdateNodeRequest, expectedVersion: string) => void;
  onCancel: VoidFunction;
  isPending: boolean;
  error?: string;
}) {
  const [version] = useState(node.updatedAt);
  const p = fieldsOf(node);

  return (
    <Form
      className="flex min-w-0 flex-col gap-3"
      onSubmit={(event) => {
        event.preventDefault();
        const form = new FormData(event.currentTarget);
        const value = (name: string) => String(form.get(name) ?? "");

        const tags = Array.from(
          new Set(
            value("tags")
              .split(",")
              .map((tag) => tag.trim())
              .filter(Boolean),
          ),
        );
        const patch: UpdateNodeRequest = isCode(node)
          ? {
              title: value("title"),
              source: value("source"),
              ...(canBeModule(node) && { module: value("module").trim() }),
              ...(node.kind !== "lean" && {
                packages: parsePackages(value("packages")),
              }),
              timeoutMinutes: value("timeoutMinutes").trim()
                ? Number(value("timeoutMinutes"))
                : null,
            }
          : {
              title: value("title"),
              text: value("text"),
              markdown: value("markdown"),
            };
        onSave({ ...patch, tags }, version);
      }}
    >
      <TextField name="title" defaultValue={p.title ?? ""}>
        <Label>Title</Label>
        <Input />
      </TextField>
      <TextField name="tags" defaultValue={p.tags?.join(", ") ?? ""}>
        <Label>Topics (comma separated)</Label>
        <Input placeholder="Number theory, Graph theory" />
      </TextField>
      {isCode(node) ? (
        <>
          {canBeModule(node) && (
            <TextField name="module" defaultValue={p.module ?? ""}>
              <Label>Module name (optional)</Label>
              <Input
                className="font-mono"
                placeholder={
                  node.kind === "lean" ? "Grid.Bounds" : "grid_tools"
                }
              />
            </TextField>
          )}
          {node.kind !== "lean" && (
            <TextField
              name="packages"
              defaultValue={p.packages?.join(", ") ?? ""}
            >
              <Label>
                {node.kind === "cpp"
                  ? "Libraries to link (comma separated)"
                  : "PyPI packages (comma separated)"}
              </Label>
              <Input
                className="font-mono"
                placeholder={
                  node.kind === "cpp" ? "flint, mpfr" : "scipy, networkx>=3"
                }
              />
            </TextField>
          )}
          <TextField
            name="timeoutMinutes"
            defaultValue={p.timeoutMinutes?.toString() ?? ""}
          >
            <Label>Time limit in minutes (optional, up to 240)</Label>
            <Input
              type="number"
              min={1}
              max={240}
              placeholder={node.kind === "lean" ? "20" : "10"}
            />
          </TextField>
          <TextField name="source" defaultValue={p.source ?? ""}>
            <Label>Source</Label>
            <TextArea rows={14} className="font-mono text-xs" />
          </TextField>
        </>
      ) : (
        <>
          <TextField name="text" defaultValue={p.text ?? ""}>
            <Label>Text</Label>
            <TextArea rows={4} />
          </TextField>
          <TextField name="markdown" defaultValue={p.markdown ?? ""}>
            <Label>Markdown</Label>
            <TextArea rows={8} />
          </TextField>
        </>
      )}
      {error && (
        <p role="alert" className="m-0 text-sm text-lm-danger">
          {error}
        </p>
      )}
      <div className="flex justify-end gap-2">
        <Button variant="tertiary" onPress={onCancel}>
          Cancel
        </Button>
        <Button type="submit" isPending={isPending}>
          Save
        </Button>
      </div>
    </Form>
  );
}

type CardViewerProps = {
  canvasId: string;
  node: CanvasNode;
  onClose: VoidFunction;
};

const PANEL =
  "flex w-96 min-w-0 shrink-0 flex-col gap-4 overflow-y-auto border-l border-lm-line bg-lm-aside p-4";

export function CardViewer(props: CardViewerProps) {
  return isArchived(props.node) ? (
    <ArchivedCard {...props} />
  ) : (
    <CardDetails {...props} />
  );
}

function ArchivedCard(props: CardViewerProps) {
  const full = useNode(props.canvasId, props.node.id);

  if (full.data) {
    return <CardDetails {...props} node={full.data} />;
  }
  return (
    <aside aria-label="Card viewer" className={PANEL}>
      <CloseButton
        aria-label="Close viewer"
        className="self-end"
        onPress={props.onClose}
      />
      {full.error ? (
        <ErrorNote error={full.error} onRetry={() => full.refetch()} />
      ) : (
        <Loading label="Loading card..." />
      )}
    </aside>
  );
}

function CardDetails({ canvasId, node, onClose }: CardViewerProps) {
  const [editing, setEditing] = useState(false);
  const updateNode = useUpdateNode(canvasId);
  const markDone = useMarkStepDone(canvasId);
  const deleteNode = useDeleteNode(canvasId);
  const archive = useArchiveNode(canvasId);
  const restore = useRestoreNodes(canvasId);
  const branch = useBranchNode(canvasId);
  const navigate = useNavigate();
  const canvas = useCanvas(canvasId);
  const onCanvas = new Set(
    (canvas.data?.nodes ?? [])
      .filter((n) => n.kind === "arxiv" && !isArchived(n))
      .map((n) => paperIdOf(paperOf(n)) ?? ""),
  );
  const p = fieldsOf(node);
  const statuses = STATUSES[node.kind];

  return (
    <aside aria-label="Card viewer" className={PANEL}>
      <div className="flex flex-col gap-2">
        <div className="flex items-center justify-between gap-2">
          <span className="min-w-0 truncate font-mono text-[11px] tracking-wide text-lm-muted uppercase">
            {KIND_LABELS[node.kind]}
            {p.label && ` · ${p.label}`}
          </span>
          <CloseButton aria-label="Close viewer" onPress={onClose} />
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          {statuses && (
            <Dropdown>
              <Button
                size="sm"
                variant="secondary"
                className="h-8 min-w-0 gap-1.5 px-3 text-sm"
                aria-label="Change card status"
                isDisabled={updateNode.isPending || deleteNode.isPending}
              >
                {(p.status ?? "open")[0]!.toUpperCase() +
                  (p.status ?? "open").slice(1)}
                <ChevronDown width={14} height={14} aria-hidden="true" />
              </Button>
              <Dropdown.Popover placement="bottom start">
                <Dropdown.Menu
                  aria-label="Card status"
                  onAction={(key) => {
                    if (statuses.includes(String(key))) {
                      updateNode.mutate({
                        id: node.id,
                        patch: { status: String(key) } as UpdateNodeRequest,
                      });
                    }
                  }}
                >
                  {statuses.map((status) => (
                    <Dropdown.Item key={status} id={status} textValue={status}>
                      <Label>
                        {status[0]!.toUpperCase() + status.slice(1)}
                      </Label>
                      {p.status === status && (
                        <Check
                          width={14}
                          height={14}
                          aria-label="Current status"
                        />
                      )}
                    </Dropdown.Item>
                  ))}
                </Dropdown.Menu>
              </Dropdown.Popover>
            </Dropdown>
          )}
          {!editing && !READ_ONLY.has(node.kind) && (
            <Button
              size="sm"
              variant="tertiary"
              className="h-8 min-w-0 px-3 text-sm"
              onPress={() => setEditing(true)}
            >
              Edit
            </Button>
          )}
          {BRANCHABLE_KINDS.includes(node.kind) && (
            <Button
              size="sm"
              variant="tertiary"
              className="h-8 min-w-0 px-3 text-sm"
              aria-label="Move to a new canvas"
              isPending={branch.isPending}
              onPress={() =>
                branch.mutate(node.id, {
                  onSuccess: ({ canvas }) =>
                    navigate(`${paths.canvas}/${canvas.id}`),
                })
              }
            >
              New canvas
            </Button>
          )}
          {node.kind !== "goal" && !p.archived && (
            <Button
              size="sm"
              variant="tertiary"
              className="h-8 min-w-0 gap-1.5 px-3 text-sm"
              aria-label="Archive card"
              isPending={archive.isPending}
              onPress={() => archive.mutate(node.id)}
            >
              <Archive width={14} height={14} aria-hidden="true" />
              Archive
            </Button>
          )}
          {node.kind !== "goal" && (
            <Button
              size="sm"
              variant="danger-soft"
              className="h-8 min-w-0 gap-1.5 px-3 text-sm"
              aria-label="Delete card"
              isPending={deleteNode.isPending}
              onPress={() => deleteNode.mutate(node.id, { onSuccess: onClose })}
            >
              <TrashBin width={14} height={14} aria-hidden="true" />
              Delete
            </Button>
          )}
        </div>
      </div>

      {p.archived && (
        <div className="flex items-center gap-2 rounded-lg border border-lm-line bg-lm-chip px-3 py-2 text-xs text-lm-muted">
          <span className="min-w-0 flex-1">
            Archived{p.archived.reason ? `: ${p.archived.reason}` : ""}. Hidden
            from the canvas.
          </span>
          <Button
            size="sm"
            variant="secondary"
            isPending={restore.isPending}
            onPress={() => restore.mutate({ ids: [node.id] })}
          >
            Restore
          </Button>
        </div>
      )}

      {editing ? (
        <EditForm
          key={node.id}
          node={node}
          isPending={updateNode.isPending}
          error={updateNode.error?.message}
          onCancel={() => setEditing(false)}
          onSave={(patch, expectedVersion) =>
            updateNode.mutate(
              { id: node.id, patch, expectedVersion },
              { onSuccess: () => setEditing(false) },
            )
          }
        />
      ) : (
        <ReadView
          node={node}
          nodes={canvas.data?.nodes ?? []}
          actions={<AgentActions canvasId={canvasId} node={node} />}
          onDone={(step, done) => markDone.mutate({ id: node.id, step, done })}
        />
      )}

      {isCode(node) && !editing && <RunPanel canvasId={canvasId} node={node} />}

      {node.kind === "literature" && (
        <LiteraturePanel canvasId={canvasId} node={node} onCanvas={onCanvas} />
      )}

      {node.kind === "arxiv" && <PaperPanel canvasId={canvasId} node={node} />}

      {node.kind === "repository" && (
        <RepositoryPanel canvasId={canvasId} node={node} />
      )}

      {node.kind === "route" && !editing && !p.archived && canvas.data && (
        <RoutePanel
          key={node.id}
          canvasId={canvasId}
          node={node}
          detail={canvas.data}
        />
      )}

      {!editing && <CardHistory canvasId={canvasId} nodeId={node.id} />}
    </aside>
  );
}
