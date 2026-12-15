import type { CanvasNode } from "shared";
import { fieldsOf, isModule, type Author } from "./types.js";

/** review: a task's status and review, for the Referee in a learning project. */
export type EditRight = "all" | "body" | "status" | "review" | "none";

/**
 * In a learning project the human's cards stay the human's: agents change only
 * what they made, and the Referee reviews tasks. Settling is refused in
 * updateCard, whatever the right.
 */
function learningRight(card: CanvasNode, author: Author): EditRight {
  if (card.kind === "task" && author.role === "referee") {
    return "review";
  }
  if (isModule(card) || card.kind === "goal") {
    return "none";
  }
  if (author.agentId && fieldsOf(card).agentId === author.agentId) {
    return "all";
  }
  if (author.role === "assistant" && card.createdBy === "ai") {
    return "all";
  }
  if (
    (author.role === "curator" || author.role === "reset") &&
    card.createdBy === "ai" &&
    card.kind !== "hypothesis"
  ) {
    return "all";
  }
  return "none";
}

export function editRight(card: CanvasNode, author: Author): EditRight {
  if (author.learning) {
    return learningRight(card, author);
  }
  // Module cards are shared code: any agent may improve them.
  if (isModule(card)) {
    return "all";
  }
  if (author.agentId && fieldsOf(card).agentId === author.agentId) {
    return "all";
  }
  if (author.role === "assistant" && card.createdBy === "ai") {
    return "all";
  }
  if (author.role === "literature" && card.kind === "literature") {
    return "all";
  }
  if (
    (author.role === "curator" || author.role === "reset") &&
    card.createdBy === "ai" &&
    card.kind !== "goal" &&
    card.kind !== "hypothesis"
  ) {
    return "all";
  }
  if (
    author.role === "prover" &&
    (card.kind === "hypothesis" || card.kind === "attack")
  ) {
    return "body";
  }
  if (author.role === "prover" && card.kind === "goal") {
    return "status";
  }

  return "none";
}
