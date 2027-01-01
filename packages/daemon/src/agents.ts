import { updateNode, type AgentRole, type CanvasAgent, type Db } from "core";
import {
  isHumanRoute,
  settleReady,
  type CanvasDetail,
  type CanvasNode,
  type Familiarity,
} from "shared";
import { findCard } from "./cards/find.js";
import { humanRouteGuide } from "./cards/humanRoutes.js";
import { fieldsOf } from "./cards/types.js";

type CommandRole = Exclude<AgentRole, "assistant">;

export type Command = {
  role: CommandRole;
  ref: string;
  instructions: string;
  /** Only add one route to the target, for agents or for the user. */
  plan?: "ai" | "human";
};

const PLANS: Record<string, Command["plan"]> = {
  route: "ai",
  "human-route": "human",
};

const COMMAND = /^\/(prover|referee|route|human-route)\s+(\S+)\s*([\s\S]*)$/;

export function parseCommand(text: string): Command | null {
  const match = text.trim().match(COMMAND);

  if (!match) {
    return null;
  }

  const plan = PLANS[match[1]!];

  return {
    role: plan ? "prover" : (match[1] as CommandRole),
    ref: match[2]!,
    instructions: match[3]!.trim(),
    ...(plan && { plan }),
  };
}

type Batch = { kind: CanvasNode["kind"]; statuses: string[] };

const BATCH: Record<CommandRole, Record<string, Batch>> = {
  prover: { open: { kind: "hypothesis", statuses: ["open"] } },
  referee: {
    settled: { kind: "hypothesis", statuses: ["supported", "refuted"] },
    submitted: { kind: "route", statuses: ["submitted"] },
  },
};
const MAX_BATCH = 3;

const batchOf = (command: Command) =>
  command.plan ? undefined : BATCH[command.role][command.ref.toLowerCase()];

export const isBatch = (command: Command) => Boolean(batchOf(command));

function batchTargets(command: Command, detail: CanvasDetail) {
  const { kind, statuses } = batchOf(command)!;

  return detail.nodes
    .filter(
      (n) =>
        n.kind === kind &&
        !fieldsOf(n).archived &&
        statuses.includes(fieldsOf(n).status ?? "open"),
    )
    .map((n) => fieldsOf(n).label ?? n.id)
    .slice(0, MAX_BATCH);
}

const describeTarget = (card: CanvasNode) => {
  const { label, title } = fieldsOf(card);
  return `${card.kind}${label ? ` ${label}` : ""} "${title ?? card.id}" (id ${card.id})`;
};

function batchTask(command: Command, detail: CanvasDetail) {
  const labels = batchTargets(command, detail);
  const answers = batchOf(command)!.kind === "route";

  if (labels.length === 0 && answers) {
    return "There are no submitted human routes to review. Say so and add nothing.";
  }
  if (labels.length > 0 && answers) {
    return `Review the user's answers to these submitted human routes one at a time, in order: ${labels.join(", ")}. For each, set status worked or needs-work with a review, using update_card. Finish with one line per route: accepted, or what is missing.`;
  }
  if (labels.length === 0) {
    return command.role === "prover"
      ? "There are no open hypotheses. Say so and add nothing."
      : "There are no supported or refuted hypotheses to review. Say so and add nothing.";
  }

  const list = labels.join(", ");

  if (command.role === "referee") {
    return `Referee these hypotheses one at a time, in order: ${list}. Finish with one line per hypothesis: holds, or what is wrong.`;
  }
  return `Work through these open hypotheses one at a time, in order: ${list}. Prefer a computation that could settle or sharpen one over an approach that already failed. Then stop, with one line per hypothesis on what changed.`;
}

export function routeParent(
  detail: Pick<CanvasDetail, "nodes" | "edges">,
  route: CanvasNode,
) {
  const edge = detail.edges.find((e) => e.toNode === route.id);

  return detail.nodes.find(
    (n) => n.id === edge?.fromNode && n.kind === "hypothesis",
  );
}

function routeTask(target: CanvasNode, detail?: CanvasDetail) {
  const parent = detail && routeParent(detail, target);
  const on = parent ? ` on ${describeTarget(parent)}` : "";

  return `Work through ${describeTarget(target)}${on}: carry out the argument on its card, with checks on the canvas. When it is complete and its checks pass, mark the route worked and settle the hypothesis. If it breaks, mark it failed, say on the card where and why, and add another route only if the failure suggests one. Otherwise leave it open and end with update_progress. Do not weaken the hypothesis to fit the route.`;
}

function planTask(
  plan: "ai" | "human",
  target: CanvasNode,
  familiarity: Familiarity,
) {
  const only = `Create exactly one route card with connectFrom ${target.id} and nothing else, different from the routes already there. Do not carry it out.`;

  return plan === "ai"
    ? `Plan one AI route on ${describeTarget(target)}. ${only} Agents read it, the user mostly does not, so keep it to a few lines.`
    : `The user asked for a human route on ${describeTarget(target)}: work they do themselves to learn. ${only} Set assignee human. ${humanRouteGuide(familiarity)}`;
}

function taskFor(command: Command, target: CanvasNode, detail?: CanvasDetail) {
  if (command.role === "referee" && isHumanRoute(target)) {
    return `Review the user's answer to ${describeTarget(target)}. It is in the notes linked with answered-by. Check it against the criteria, then call update_card with status worked or needs-work and a review.`;
  }
  if (command.role === "referee") {
    return `Referee ${describeTarget(target)}: check the argument and its links, and report gaps as notes.`;
  }
  if (target.kind === "route") {
    return routeTask(target, detail);
  }
  if (target.kind === "goal") {
    return `Split the goal ${describeTarget(target)} into hypotheses on the canvas.`;
  }
  if (detail && target.kind === "hypothesis" && settleReady(target, detail)) {
    return `${describeTarget(target)} is ready to settle: every hypothesis it depends on is decided. Create no routes. Check the combined argument and settle it with update_card once its checks pass, or reopen a flawed part.`;
  }
  return `Work on ${describeTarget(target)}: prove or refute it, with checks on the canvas.`;
}

function commandTask(
  command: Command,
  target: CanvasNode,
  detail: CanvasDetail | undefined,
  familiarity: Familiarity,
) {
  if (command.plan) {
    return planTask(command.plan, target, familiarity);
  }
  if (detail && isBatch(command)) {
    return batchTask(command, detail);
  }
  return taskFor(command, target, detail);
}

export function expandCommand(
  command: Command,
  target: CanvasNode,
  detail?: CanvasDetail,
  familiarity: Familiarity = "some",
): string {
  const task = commandTask(command, target, detail, familiarity);

  if (!command.instructions) {
    return task;
  }
  return `${task}\n\nUser instructions: ${command.instructions}`;
}

export function findTarget(detail: CanvasDetail, command: Command) {
  return findCard(detail, isBatch(command) ? "goal" : command.ref);
}

export class ConflictError extends Error {
  constructor(
    public readonly code:
      | "claimed"
      | "busy"
      | "no_agent"
      | "no_target"
      | "no_provider"
      | "human_route"
      | "not_continuable",
    message: string,
  ) {
    super(message);
    this.name = "ConflictError";
  }
}

export async function claim(db: Db, node: CanvasNode, agent: CanvasAgent) {
  const p = node.payload as { status?: string; claimedBy?: string };

  if (
    (node.kind !== "hypothesis" && node.kind !== "route") ||
    isHumanRoute(node)
  ) {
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
