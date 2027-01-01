import type { Familiarity, CanvasDetail, CanvasNode } from "shared";
import { answerNotes, isHumanRoute } from "shared";
import { fieldsOf, isArchived } from "./types.js";

/** Human routes that may be open on a canvas at once. */
export const MAX_OPEN_HUMAN_ROUTES = 3;

const FINISHED = new Set(["worked", "failed"]);

export const isPendingHumanRoute = (node: CanvasNode) =>
  isHumanRoute(node) &&
  !isArchived(node) &&
  !FINISHED.has(fieldsOf(node).status ?? "open");

/** Pending human routes and their answers, which a reset must not hide. */
export function pendingHumanWork(detail: CanvasDetail): Set<string> {
  const routes = detail.nodes.filter(isPendingHumanRoute);

  return new Set(
    routes.flatMap((route) => [
      route.id,
      ...answerNotes(route, detail).map((note) => note.id),
    ]),
  );
}

type Fields = Record<string, unknown>;

/** Why the user may not make this change to a route, or null. */
export function userRouteProblem(
  before: CanvasNode,
  patch: Fields,
  detail: Pick<CanvasDetail, "nodes" | "edges">,
): string | null {
  if (before.kind !== "route") {
    return null;
  }
  const old = before.payload as Fields;
  const changed = (key: string) => key in patch && patch[key] !== old[key];
  const was = String(old.status ?? "open");
  const status = String(patch.status ?? was);
  const human = (patch.assignee ?? old.assignee) === "human";

  if (changed("assignee")) {
    if (patch.assignee !== "human" && patch.assignee !== "ai") {
      return "A route is assigned to ai or human.";
    }
    if (was !== "open" && was !== "needs-work") {
      return "Only an open route can change hands.";
    }
    if (status !== "open") {
      return "A route that changes hands starts open.";
    }
  }
  if (!human) {
    return status === "submitted" || status === "needs-work"
      ? "Only human routes are submitted for review."
      : null;
  }
  if (changed("review") || changed("reviewedAt")) {
    return "Only the Referee writes the review.";
  }
  if (!changed("status")) {
    return null;
  }
  if (status === "worked" || status === "needs-work" || status === "claimed") {
    return "Only the Referee decides this. Attach a note with your answer and submit the route for review.";
  }
  if (status === "submitted" && answerNotes(before, detail).length === 0) {
    return "Attach a note with your answer before you submit this route.";
  }
  return null;
}

const LEVELS: Record<Familiarity, string> = {
  none: "The user is new to this topic: start from the foundations, in one short sitting. For example, read a named section and state its main lemma, work a small example, or explain why one step holds.",
  some: "The user knows the basics: pick one specific gap that matters for the target, such as a key lemma to read, a small case to work out or an argument to explain in their own words.",
  expert:
    "The user is an expert: pick what needs their judgement, such as a choice between formulations, a hard step that failed or a source you cannot read. No exercises or background reading.",
};

/** How to write a human route once the user has asked for one. */
export const humanRouteGuide = (familiarity: Familiarity) =>
  `${LEVELS[familiarity]} Give it one question, a taskType, markdown saying exactly what to do, criteria for a complete answer and resources to look at, but never the answer.`;
