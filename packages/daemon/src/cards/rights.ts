import { isHumanRoute, type CanvasNode } from "shared";
import { fieldsOf, isModule, type Author } from "./types.js";

export type EditRight = "all" | "body" | "status" | "review" | "none";

export function editRight(card: CanvasNode, author: Author): EditRight {
  if (isHumanRoute(card)) {
    return author.role === "referee" && fieldsOf(card).status === "submitted"
      ? "review"
      : "none";
  }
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
    author.role === "reset" &&
    card.createdBy === "ai" &&
    card.kind !== "goal" &&
    card.kind !== "hypothesis"
  ) {
    return "all";
  }
  if (
    author.role === "prover" &&
    (card.kind === "hypothesis" || card.kind === "route")
  ) {
    return "body";
  }
  if (author.role === "prover" && card.kind === "goal") {
    return "status";
  }

  return "none";
}
