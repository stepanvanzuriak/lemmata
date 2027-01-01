import { addEdge, addNode, assertPackages, updateNode, type Db } from "core";
import {
  isCodeKind,
  isHumanRoute,
  settleReady,
  type CanvasNode,
  type EdgeKind,
  type NodeKind,
} from "shared";
import { routeParent } from "../agents.js";
import { restoreIfArchived } from "./archive.js";
import { findCard } from "./find.js";
import { validateCardLatex } from "./latex.js";
import { isPendingHumanRoute, MAX_OPEN_HUMAN_ROUTES } from "./humanRoutes.js";
import { unpassedChecks } from "./gating.js";
import { loadDetail, toCanvasNode } from "./load.js";
import { freeSpot } from "./place.js";
import { editRight } from "./rights.js";
import {
  fieldsOf,
  isArchived,
  ToolRefusal,
  type CardFields,
  type RunContext,
} from "./types.js";

export const MAX_NEW_CARDS = 8;

export const CREATABLE_KINDS = [
  "statement",
  "hypothesis",
  "route",
  "python",
  "lean",
  "cpp",
  "note",
  "memory",
] as const satisfies readonly NodeKind[];

export type NewCard = Omit<CardFields, "agentId" | "review"> & {
  kind: (typeof CREATABLE_KINDS)[number];
  connectFrom?: string;
  edgeKind?: EdgeKind;
};

const STATUSES: Partial<Record<NodeKind, string[]>> = {
  goal: ["open", "proved", "disproved"],
  hypothesis: ["open", "supported", "refuted"],
  route: ["open", "worked", "failed"],
};

const REVIEW_STATUSES = ["worked", "needs-work"];

const SETTLED_STATUSES = new Set([
  "proved",
  "disproved",
  "supported",
  "refuted",
  "worked",
]);

const nameOf = (card: CanvasNode) =>
  fieldsOf(card).label ?? `"${fieldsOf(card).title ?? card.id}"`;

const LABEL_PREFIX: Partial<Record<NodeKind, string>> = {
  hypothesis: "H",
  route: "A",
};

function nextLabel(nodes: CanvasNode[], prefix: string) {
  const pattern = new RegExp(`^${prefix}(\\d+)$`);
  const numbers = nodes
    .map((n) => Number(fieldsOf(n).label?.match(pattern)?.[1]))
    .filter(Number.isFinite);

  return `${prefix}${Math.max(0, ...numbers) + 1}`;
}

function defaultEdge(kind: NodeKind): EdgeKind {
  if (isCodeKind(kind)) {
    return "tested-by";
  }
  return "depends-on";
}

function withoutEmpty(fields: Record<string, unknown>) {
  return Object.fromEntries(
    Object.entries(fields).filter(([, value]) => value !== undefined),
  );
}

export async function createCards(
  db: Db,
  run: RunContext,
  cards: NewCard[],
  notices: string[] = [],
): Promise<CanvasNode[]> {
  if (cards.length === 0 || cards.length > MAX_NEW_CARDS) {
    throw new ToolRefusal(
      `Send between 1 and ${MAX_NEW_CARDS} cards per call.`,
    );
  }

  for (const card of cards) {
    validateCardLatex(card);
    assertPackages(card.kind, card.packages);

    if (card.assignee === "human") {
      if (card.kind !== "route") {
        throw new ToolRefusal("Only routes can be assigned to the user.");
      }
      if (!run.humanRoutes) {
        throw new ToolRefusal(
          "Human routes are created only when the user asks for one. Continue with your own work.",
        );
      }
      if (!(card.markdown ?? card.text)?.trim() || !card.criteria?.trim()) {
        throw new ToolRefusal(
          "A human route needs markdown saying exactly what to do and criteria for a complete answer.",
        );
      }
    }
  }

  const detail = await loadDetail(db, run.canvasId);
  const nodes = [...detail.nodes];
  const human = cards.filter((card) => card.assignee === "human");
  const pending = nodes.filter(isPendingHumanRoute);

  if (
    human.length > 0 &&
    pending.length + human.length > MAX_OPEN_HUMAN_ROUTES
  ) {
    throw new ToolRefusal(
      `At most ${MAX_OPEN_HUMAN_ROUTES} human routes may be open on a canvas, and ${pending.length} ${pending.length === 1 ? "is" : "are"} already${pending.length ? ` (${pending.map(nameOf).join(", ")})` : ""}. Set only what the user needs next.`,
    );
  }
  const edges = [...detail.edges];
  const created: CanvasNode[] = [];

  for (const card of cards) {
    const { kind, connectFrom, edgeKind, ...given } = card;
    const fields: Omit<CardFields, "agentId"> = given;
    const parentRef = connectFrom ?? run.target ?? "goal";
    let parent = findCard({ nodes }, parentRef);
    let redirected: CanvasNode | undefined;

    if (kind === "hypothesis" && parent?.kind === "route") {
      const hypothesis = routeParent({ nodes, edges }, parent);
      if (hypothesis) {
        redirected = parent;
        parent = hypothesis;
      }
    }

    if (!fields.title?.trim()) {
      throw new ToolRefusal("Every card needs a title.");
    }
    if (!parent) {
      throw new ToolRefusal(
        `No card matches connectFrom "${parentRef}". Use an id, "goal", a label like H2, or an exact title.`,
      );
    }
    if (
      kind === "route" &&
      parent.kind === "hypothesis" &&
      settleReady(parent, { nodes, edges })
    ) {
      throw new ToolRefusal(
        `${nameOf(parent)} is ready to settle, so it takes no new routes. Prove or refute it with update_card, or reopen a flawed part first.`,
      );
    }

    const prefix = LABEL_PREFIX[kind];
    const payload = withoutEmpty({
      ...fields,
      label: prefix ? (fields.label ?? nextLabel(nodes, prefix)) : fields.label,
      status: prefix ? "open" : undefined,
      agentId: run.author.agentId,
      author:
        fields.author ??
        run.author.role[0]!.toUpperCase() + run.author.role.slice(1),
    });
    if (await restoreIfArchived(db, parent)) {
      const shown: CanvasNode = {
        ...parent,
        payload: { ...parent.payload, archived: null },
      };
      nodes[nodes.indexOf(parent)] = shown;
      parent = shown;
    }
    const row = await addNode(db, {
      canvasId: run.canvasId,
      kind,
      ...(await freeSpot(
        nodes.filter((n) => !isArchived(n)),
        parent,
        kind,
      )),
      payload,
      createdBy: "ai",
    });
    const node = toCanvasNode(row);

    edges.push(
      await addEdge(db, {
        canvasId: run.canvasId,
        fromNode: parent.id,
        toNode: node.id,
        kind: edgeKind ?? defaultEdge(kind),
      }),
    );
    nodes.push(node);
    created.push(node);
    if (redirected) {
      notices.push(
        `Hypothesis "${fields.title}" hangs from ${nameOf(parent)}, the hypothesis of ${nameOf(redirected)}, not from the route, so it stays open if the route fails. Cite it on the route by its label.`,
      );
    }
  }

  return created;
}

export async function updateCard(
  db: Db,
  run: RunContext,
  ref: string,
  fields: CardFields,
): Promise<CanvasNode> {
  const detail = await loadDetail(db, run.canvasId);
  const card = findCard(detail, ref);
  const patch = withoutEmpty({ ...fields, agentId: undefined }) as CardFields;
  const keys = Object.keys(patch);

  if (!card) {
    throw new ToolRefusal(
      `No card matches "${ref}". Use an id, "goal", a label like H2, or an exact title.`,
    );
  }
  if (keys.length === 0) {
    throw new ToolRefusal("Nothing to change: pass at least one field.");
  }

  validateCardLatex(patch);

  const right = editRight(card, run.author);

  if (right === "none") {
    throw new ToolRefusal(
      isHumanRoute(card)
        ? `${nameOf(card)} is the user's route, so agents do not change it${run.author.role === "referee" ? " until it is submitted" : ""}. Continue with other work.`
        : `You may not change ${nameOf(card)}. Add a note connected to it instead.`,
    );
  }
  if (right === "status" && keys.some((key) => key !== "status")) {
    throw new ToolRefusal(`You may only change the status of ${nameOf(card)}.`);
  }
  if (
    right === "body" &&
    keys.some((key) => !["status", "text", "markdown"].includes(key))
  ) {
    throw new ToolRefusal(
      `You may only change the status, text and markdown of ${nameOf(card)}.`,
    );
  }
  if (
    right === "review" &&
    keys.some((key) => !["status", "review"].includes(key))
  ) {
    throw new ToolRefusal(
      `You may only change the status and review of ${nameOf(card)}.`,
    );
  }
  if (patch.review !== undefined && !isHumanRoute(card)) {
    throw new ToolRefusal("Only a submitted human route takes a review.");
  }
  if (isHumanRoute(card)) {
    if (!patch.status || !patch.review?.trim()) {
      throw new ToolRefusal(
        "Give a status (worked or needs-work) together with a review: a few sentences on what holds and what is missing.",
      );
    }
    patch.reviewedAt = new Date().toISOString();
  }
  if (patch.status !== undefined) {
    const allowed = isHumanRoute(card) ? REVIEW_STATUSES : STATUSES[card.kind];

    if (!allowed?.includes(patch.status)) {
      throw new ToolRefusal(
        allowed
          ? `Status of a ${card.kind} must be one of: ${allowed.join(", ")}.`
          : `A ${card.kind} card has no status.`,
      );
    }
  }
  if (card.kind === "route" && patch.status === "worked") {
    const pending = unpassedChecks(detail, card);

    if (pending.length > 0) {
      throw new ToolRefusal(
        `${nameOf(card)} cannot be marked worked yet: ${pending.map(nameOf).join(", ")} ${pending.length > 1 ? "have" : "has"} not passed. Run them with run_card first.`,
      );
    }
  }
  if (card.kind === "hypothesis" && patch.status === "supported") {
    const pending = unpassedChecks(detail, card);

    if (pending.length > 0) {
      throw new ToolRefusal(
        `${nameOf(card)} cannot be supported yet: ${pending.map(nameOf).join(", ")} ${pending.length > 1 ? "have" : "has"} not passed. Run them with run_card first.`,
      );
    }
  }

  if (isArchived(card)) {
    patch.archived = null;
  }
  const settles =
    patch.status !== undefined &&
    SETTLED_STATUSES.has(patch.status) &&
    patch.status !== fieldsOf(card).status;
  const row = await updateNode(
    db,
    card.id,
    settles ? { ...patch, settledAt: new Date().toISOString() } : patch,
  );
  return toCanvasNode(row!);
}
