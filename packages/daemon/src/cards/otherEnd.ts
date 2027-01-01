import type { CanvasEdge } from "shared";

export function otherEnd(
  edge: Pick<CanvasEdge, "fromNode" | "toNode">,
  id: string,
) {
  if (edge.fromNode === id) {
    return edge.toNode;
  }
  return edge.toNode === id ? edge.fromNode : undefined;
}
