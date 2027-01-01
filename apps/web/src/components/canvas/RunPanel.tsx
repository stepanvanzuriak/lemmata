import { useState } from "react";
import { Button, Modal, ToggleButton, ToggleButtonGroup } from "@heroui/react";
import {
  formatDuration,
  readableBadge,
  type BatchRun,
  type CanvasNode,
  type CardFigure,
  type CardRun,
  type LeanDiagnostic,
} from "shared";
import { useRunNode, useStopNode } from "../../api/canvases";
import { Figure } from "./Figure";
import { fieldsOf } from "./kinds";

function Output({ label, text }: { label: string; text: string }) {
  if (!text.trim()) {
    return null;
  }

  return (
    <div className="flex flex-col gap-1">
      <span className="text-[11px] font-semibold tracking-[0.06em] text-lm-muted uppercase">
        {label}
      </span>
      <pre className="m-0 max-h-64 overflow-auto rounded-lg bg-lm-code p-3 font-mono text-xs leading-normal whitespace-pre-wrap text-lm-code-fg">
        {text}
      </pre>
    </div>
  );
}

const Heading = ({ children }: { children: string }) => (
  <span className="text-[11px] font-semibold tracking-[0.06em] text-lm-muted uppercase">
    {children}
  </span>
);

const shortHash = (hash: string) => hash.slice(0, 10);

function RunFacts({ run }: { run: CardRun }) {
  const { stats, checkpoint, artifacts } = run;
  const facts = [
    stats?.peakMemoryMb !== undefined && `Peak memory ${stats.peakMemoryMb} MB`,
    stats?.cpuSeconds !== undefined &&
      `CPU ${formatDuration(stats.cpuSeconds * 1000)}`,
    checkpoint &&
      (checkpoint.resumed
        ? "Resumed from a checkpoint"
        : `Saved ${checkpoint.saved} checkpoint${checkpoint.saved === 1 ? "" : "s"}`),
  ].filter(Boolean);
  const refs = artifacts
    ? (
        [
          ["Saved", artifacts.saved],
          ["Loaded", artifacts.loaded],
          ["Verified", artifacts.verified],
        ] as const
      ).filter(([, list]) => list.length > 0)
    : [];

  if (facts.length === 0 && refs.length === 0 && !artifacts?.notes?.length) {
    return null;
  }
  return (
    <div className="flex flex-col gap-1 text-xs text-lm-muted">
      {facts.length > 0 && <div>{facts.join(" · ")}</div>}
      {refs.map(([label, list]) => (
        <div key={label}>
          {label} artifacts:{" "}
          {list.map((ref, i) => (
            <span key={ref.name}>
              {i > 0 && ", "}
              <code className="font-mono" title={`sha256 ${ref.hash}`}>
                {ref.name}
              </code>{" "}
              <span className="font-mono opacity-70">
                {shortHash(ref.hash)}
              </span>
            </span>
          ))}
        </div>
      ))}
      {artifacts?.notes?.map((note) => (
        <div key={note} className="text-lm-warn-ink">
          {note}
        </div>
      ))}
    </div>
  );
}

function BatchTable({ batch }: { batch: BatchRun[] }) {
  return (
    <div className="flex flex-col gap-1">
      <Heading>{`Batch · ${batch.filter((b) => b.ok).length}/${batch.length} passed`}</Heading>
      <div className="overflow-auto rounded-lg border border-lm-line">
        <table className="w-full border-collapse font-mono text-xs">
          <tbody>
            {batch.map((b, i) => (
              <tr key={i} className="border-b border-lm-hair last:border-0">
                <td className="px-2 py-1 align-top text-lm-muted">{i + 1}</td>
                <td className="px-2 py-1 align-top">
                  {JSON.stringify(b.params)}
                </td>
                <td
                  className={`px-2 py-1 align-top whitespace-nowrap ${b.ok ? "text-lm-ok-ink" : "text-lm-danger"}`}
                  title={b.tail}
                >
                  {readableBadge(b.badge)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

type Mode = "view" | "angles";

function Diagnostic({ diagnostic: d }: { diagnostic: LeanDiagnostic }) {
  return (
    <div className="rounded-lg border border-lm-line px-3 py-2 font-mono text-xs whitespace-pre-wrap">
      <span
        className={
          d.severity === "error" ? "text-lm-danger" : "text-lm-warn-ink"
        }
      >
        {d.line}:{d.column} {d.severity}
      </span>{" "}
      {d.message}
    </div>
  );
}

function FigureItem({
  nodeId,
  runAt,
  figure,
}: {
  nodeId: string;
  runAt: string;
  figure: CardFigure;
}) {
  const [mode, setMode] = useState<Mode>("view");
  const [open, setOpen] = useState(false);
  const name = mode === "angles" && figure.views ? figure.views : figure.name;
  const alt = figure.title ?? "Figure";

  return (
    <figure className="m-0 flex flex-col gap-1.5">
      {figure.is3d && figure.views && (
        <ToggleButtonGroup
          aria-label="3D view"
          size="sm"
          selectionMode="single"
          disallowEmptySelection
          selectedKeys={[mode]}
          onSelectionChange={(keys) => {
            const [key] = keys;
            if (key) {
              setMode(key as Mode);
            }
          }}
        >
          <ToggleButton id="view">View</ToggleButton>
          <ToggleButton id="angles">4 angles</ToggleButton>
        </ToggleButtonGroup>
      )}
      <button
        type="button"
        aria-label={`Open ${alt} full size`}
        className="cursor-zoom-in overflow-hidden rounded-lg border border-lm-line p-0"
        onClick={() => setOpen(true)}
      >
        <Figure
          nodeId={nodeId}
          name={name}
          runAt={runAt}
          alt={alt}
          className="max-h-72 w-full"
        />
      </button>
      {figure.title && (
        <figcaption className="text-xs text-lm-muted">
          {figure.title}
        </figcaption>
      )}
      <Modal.Backdrop isOpen={open} onOpenChange={setOpen}>
        <Modal.Container size="cover">
          <Modal.Dialog aria-label={alt}>
            <Modal.CloseTrigger />
            <Modal.Body className="flex items-center justify-center bg-white">
              <Figure
                nodeId={nodeId}
                name={name}
                runAt={runAt}
                alt={alt}
                className="max-h-full max-w-full"
              />
            </Modal.Body>
          </Modal.Dialog>
        </Modal.Container>
      </Modal.Backdrop>
    </figure>
  );
}

export function RunPanel({
  canvasId,
  node,
}: {
  canvasId: string;
  node: CanvasNode;
}) {
  const runNode = useRunNode(canvasId);
  const stopNode = useStopNode(canvasId);
  const { run, runningSince } = fieldsOf(node);
  const running =
    Boolean(runningSince) ||
    (runNode.isPending && runNode.variables === node.id);
  const warnings =
    node.kind === "lean"
      ? (run?.diagnostics ?? []).filter((d) => d.severity === "warning")
      : [];
  const diagnostics = (run?.diagnostics ?? []).filter(
    (d) => node.kind !== "lean" || d.severity !== "warning",
  );

  return (
    <section className="flex flex-col gap-3" aria-label="Run">
      <div className="flex items-center gap-2">
        {running ? (
          <Button
            size="sm"
            variant="danger-soft"
            isPending={stopNode.isPending && stopNode.variables === node.id}
            onPress={() => stopNode.mutate(node.id)}
          >
            Stop
          </Button>
        ) : (
          <Button size="sm" onPress={() => runNode.mutate(node.id)}>
            {run ? "Run again" : "Run"}
          </Button>
        )}
        {run && (
          <span
            className={
              run.ok ? "text-xs text-lm-ok-ink" : "text-xs text-lm-danger"
            }
          >
            {readableBadge(run.badge)}
          </span>
        )}
      </div>
      {run && (
        <>
          {diagnostics.map((d, index) => (
            <Diagnostic key={index} diagnostic={d} />
          ))}
          {warnings.length > 0 && (
            <details className="min-w-0 rounded-lg border border-lm-line">
              <summary className="cursor-pointer px-3 py-2 text-xs font-semibold text-lm-warn-ink select-none">
                Warnings ({warnings.length})
              </summary>
              <div className="flex flex-col gap-2 px-3 pb-3">
                {warnings.map((d, index) => (
                  <Diagnostic key={index} diagnostic={d} />
                ))}
              </div>
            </details>
          )}
          <RunFacts run={run} />
          {run.batch && run.batch.length > 0 && (
            <BatchTable batch={run.batch} />
          )}
          {run.axioms && run.axioms.length > 0 && (
            <div className="text-xs text-lm-muted">
              Axioms: <span className="font-mono">{run.axioms.join(", ")}</span>
            </div>
          )}
          {run.figures && run.figures.length > 0 && (
            <div className="flex flex-col gap-2">
              <Heading>Figures</Heading>
              {run.figures.map((figure) => (
                <FigureItem
                  key={figure.name}
                  nodeId={node.id}
                  runAt={run.runAt}
                  figure={figure}
                />
              ))}
            </div>
          )}
          <Output label="stdout" text={run.output.stdout} />
          <Output label="stderr" text={run.output.stderr} />
          {run.profile && (
            <details className="min-w-0 rounded-lg border border-lm-line">
              <summary className="cursor-pointer px-3 py-2 text-xs font-semibold text-lm-muted select-none">
                Profile
              </summary>
              <pre className="m-0 max-h-72 overflow-auto bg-lm-code p-3 font-mono text-[11px] leading-normal text-lm-code-fg">
                {run.profile}
              </pre>
            </details>
          )}
        </>
      )}
    </section>
  );
}
