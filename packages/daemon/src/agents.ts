import { updateNode, type AgentRole, type CanvasAgent, type Db } from "core";
import { settleReady, type CanvasDetail, type CanvasNode } from "shared";
import { findCard } from "./cards/find.js";
import { fieldsOf } from "./cards/types.js";

export type Command = {
  role: AgentRole;
  ref: string;
  instructions: string;
};

const COMMAND =
  /^\/(prover|referee|mentor|reviewer|review)\s+(\S+)\s*([\s\S]*)$/;

/** In a learning project the Prover slot is the Mentor and the Referee slot the Reviewer; either name works anywhere. */
const ALIASES: Record<string, AgentRole> = {
  prover: "prover",
  mentor: "prover",
  referee: "referee",
  reviewer: "referee",
  review: "referee",
};

/** `/prover <ref> [instructions]` or `/referee <ref> [instructions]` (or `/mentor`, `/review`); anything else is for the Assistant. */
export function parseCommand(text: string): Command | null {
  const match = text.trim().match(COMMAND);

  if (!match) {
    return null;
  }

  return {
    role: ALIASES[match[1]!]!,
    ref: match[2]!,
    instructions: match[3]!.trim(),
  };
}

type Batch = { kind: CanvasNode["kind"]; statuses: string[] };

/**
 * Batch refs: `/prover open` works through the open hypotheses, `/referee settled` reviews the
 * settled ones, and `/referee submitted` the tasks a learner handed in.
 */
const BATCH: Record<AgentRole, Record<string, Batch>> = {
  prover: { open: { kind: "hypothesis", statuses: ["open"] } },
  referee: {
    settled: { kind: "hypothesis", statuses: ["supported", "refuted"] },
    submitted: { kind: "task", statuses: ["submitted"] },
  },
};
const MAX_BATCH = 3;

const batchOf = (command: Command) =>
  BATCH[command.role][command.ref.toLowerCase()];

export const isBatch = (command: Command) => Boolean(batchOf(command));

function batchTargets(command: Command, detail: CanvasDetail) {
  const { kind, statuses } = batchOf(command)!;

  return detail.nodes
    .filter(
      (n) =>
        n.kind === kind &&
        !fieldsOf(n).archived &&
        statuses.includes(
          fieldsOf(n).status ?? (kind === "task" ? "todo" : "open"),
        ),
    )
    .map((n) => fieldsOf(n).label ?? n.id)
    .slice(0, MAX_BATCH);
}

const describeTarget = (card: CanvasNode) => {
  const { label, title } = fieldsOf(card);
  return `${card.kind}${label ? ` ${label}` : ""} "${title ?? card.id}" (id ${card.id})`;
};

function batchTask(command: Command, detail: CanvasDetail, learning = false) {
  const labels = batchTargets(command, detail);
  const tasks = batchOf(command)!.kind === "task";

  if (labels.length === 0 && tasks) {
    return "There are no submitted tasks to review. Say so and add nothing.";
  }
  if (labels.length > 0 && tasks) {
    return `Review these submitted tasks one at a time, in order: ${labels.join(", ")}. For each, accept it or send it back with update_card (status and review). Finish with one line per task: accepted, or what is missing.`;
  }
  if (labels.length > 0 && learning && command.role === "prover") {
    return `For each of these open hypotheses, in order: ${labels.join(", ")}, find the learner's next step and set tasks for it, unless an open task already covers it. Then say in one line per hypothesis what the learner should do next.`;
  }

  if (labels.length === 0) {
    return command.role === "prover"
      ? "There are no open hypotheses. Say so and add nothing."
      : "There are no supported or refuted hypotheses to review. Say so and add nothing.";
  }

  const list = labels.join(", ");

  if (command.role === "referee") {
    return `Referee these hypotheses one at a time, in order: ${list}. For each, re-run its checks when the result matters and report gaps as notes. Finish with one line per hypothesis: holds, or what is wrong.`;
  }
  return `Work through these open hypotheses one at a time, in order: ${list}. For each, prefer a computation that could settle or sharpen it over restating an approach that already failed on the canvas. Stop after these ${labels.length}, then say in one line per hypothesis what changed.`;
}

/** The hypothesis an attack hangs from: the card that links to it. */
export function attackParent(
  detail: Pick<CanvasDetail, "nodes" | "edges">,
  attack: CanvasNode,
) {
  const edge = detail.edges.find((e) => e.toNode === attack.id);

  return detail.nodes.find(
    (n) => n.id === edge?.fromNode && n.kind === "hypothesis",
  );
}

function attackTask(target: CanvasNode, detail?: CanvasDetail) {
  const parent = detail && attackParent(detail, target);
  const on = parent ? ` on ${describeTarget(parent)}` : "";

  return `Carry out the attack ${describeTarget(target)}${on}: work through the argument on its card, with checks on the canvas. The attack exists to settle that hypothesis, so do not weaken or rewrite the hypothesis to fit the attack. Start from the card's progress record if it has one. Mark the attack worked with update_card only when the argument is complete and its checks pass, then settle the hypothesis as supported or refuted accordingly. If the route is blocked (a false step, or a needed lemma that fails or is as hard as the hypothesis), mark it failed and say on the card where and why it breaks; if that suggests another route, add it as a new attack linked to the hypothesis. Otherwise leave it open and record established results, remaining steps and the next step with update_progress, so the next run continues from there.`;
}

function taskFor(command: Command, target: CanvasNode, detail?: CanvasDetail) {
  if (command.role === "referee") {
    return `Referee ${describeTarget(target)}: check the argument and its links, and report gaps as notes.`;
  }
  if (target.kind === "attack") {
    return attackTask(target, detail);
  }
  if (target.kind === "goal") {
    return `Split the goal ${describeTarget(target)} into hypotheses on the canvas.`;
  }
  if (detail && target.kind === "hypothesis" && settleReady(target, detail)) {
    return `${describeTarget(target)} is ready to settle: every hypothesis it depends on is decided. Do not create attacks. Check that the combined argument holds and settle it with update_card (supported or refuted) after its checks pass; if a part turns out to be flawed, reopen that part with update_card status open.`;
  }
  return `Work on ${describeTarget(target)}: prove or refute it, with checks on the canvas.`;
}

/** What the Mentor and Reviewer do with a target in a learning project. */
function learningTaskFor(command: Command, target: CanvasNode) {
  const name = describeTarget(target);

  if (command.role === "referee") {
    if (target.kind === "task") {
      const status = fieldsOf(target).status;
      return status === "submitted"
        ? `Review the learner's answer to ${name} against its criteria. Accept it or send it back with update_card (status accepted or needs-work, with a review), and report each gap as a checked-by note with a hint.`
        : `${name} has not been submitted, so it cannot be accepted yet. Look at it and say in one or two sentences whether the task is clear and doable; add nothing.`;
    }
    return `Review the learner's work on ${name}: check the argument and its links, and report gaps as checked-by notes with hints. Do not settle it.`;
  }
  if (target.kind === "goal") {
    return `Split the goal ${name} into a few hypotheses the learner must answer, from foundations to the main claim, and set the tasks for the first one: one question per task, never several questions in one.`;
  }
  if (target.kind === "task") {
    const status = fieldsOf(target).status;
    return status === "needs-work"
      ? `The learner's answer to ${name} needs work. Read the review and the notes on it, then add one hint note connected to the task that gets them unstuck without giving the answer.`
      : `Help the learner with ${name}: if it asks more than one question or is too big, split it into one task per question, connected from it, and archive it with archive_cards once its questions are covered; if it is fine, add a hint note only if the canvas shows they are stuck.`;
  }
  return `Help the learner with ${name}: connect what is already on the canvas to it, then set tasks for the next step, one question per task (never several questions in one), unless an open task already covers it.`;
}

/** The prompt sent to the model. The chat history keeps what the user typed. */
export function expandCommand(
  command: Command,
  target: CanvasNode,
  detail?: CanvasDetail,
  learning = false,
): string {
  const task =
    detail && isBatch(command)
      ? batchTask(command, detail, learning)
      : learning
        ? learningTaskFor(command, target)
        : taskFor(command, target, detail);

  if (!command.instructions) {
    return task;
  }
  return `${task}\n\nUser instructions: ${command.instructions}`;
}

/** A batch ref targets the goal, so the run has the whole canvas in focus. */
export function findTarget(detail: CanvasDetail, command: Command) {
  return findCard(detail, isBatch(command) ? "goal" : command.ref);
}

export class ConflictError extends Error {
  constructor(
    public readonly code:
      "claimed" | "busy" | "no_agent" | "no_target" | "no_provider",
    message: string,
  ) {
    super(message);
    this.name = "ConflictError";
  }
}

/** Marks a hypothesis or attack as being worked on by an agent. */
export async function claim(db: Db, node: CanvasNode, agent: CanvasAgent) {
  const p = node.payload as { status?: string; claimedBy?: string };

  if (node.kind !== "hypothesis" && node.kind !== "attack") {
    return;
  }
  if (p.claimedBy && p.claimedBy !== agent.id) {
    throw new ConflictError(
      "claimed",
      `${describeTarget(node)} is claimed by another agent.`,
    );
  }

  await updateNode(db, node.id, {
    claimedBy: agent.id,
    claimedByRole: agent.role,
    ...(p.status === "open" || p.status === undefined
      ? { status: "claimed" }
      : {}),
  });
}

export async function release(db: Db, nodeId: string, agent: CanvasAgent) {
  const row = await db.query.canvasNode.findFirst({ where: { id: nodeId } });

  if (!row) {
    return;
  }

  const p = JSON.parse(row.payload) as { status?: string; claimedBy?: string };

  if (p.claimedBy !== agent.id) {
    return;
  }

  await updateNode(db, nodeId, {
    claimedBy: undefined,
    claimedByRole: undefined,
    ...(p.status === "claimed" ? { status: "open" } : {}),
  });
}
