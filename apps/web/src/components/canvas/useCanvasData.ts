import { useState } from "react";
import {
  applyEdgeChanges,
  applyNodeChanges,
  type OnEdgesChange,
  type OnNodesChange,
} from "@xyflow/react";
import {
  cardStatus,
  type CanvasEdge,
  type CanvasGraph,
  type CanvasNode,
  type CardStatus,
} from "shared";
import { useCanvas } from "../../api/canvases";
import type { CardFlowNode } from "./cards/CardNode";
import { toFlowEdge, type CardFlowEdge } from "./edges";
import { isArchived } from "./kinds";

const sameStatus = (a?: CardStatus | null, b?: CardStatus | null) =>
  a?.tone === b?.tone &&
  a?.label === b?.label &&
  a?.detail === b?.detail &&
  a?.since === b?.since;

function toFlowNode(
  node: CanvasNode,
  graph: CanvasGraph,
  prev?: CardFlowNode,
): CardFlowNode {
  const status = cardStatus(node, graph);
  const unchanged =
    prev &&
    prev.data.node.updatedAt === node.updatedAt &&
    prev.data.node.x === node.x &&
    prev.data.node.y === node.y &&
    prev.data.node.w === node.w &&
    prev.data.node.h === node.h &&
    prev.data.node.collapsed === node.collapsed &&
    sameStatus(prev.data.status, status);

  const serverMoved =
    !prev || prev.data.node.x !== node.x || prev.data.node.y !== node.y;

  return {
    id: node.id,
    type: "card",
    position: serverMoved ? { x: node.x, y: node.y } : prev.position,
    data: unchanged ? prev.data : { node, status },
    selected: prev?.selected,
    deletable: node.kind !== "goal",
  };
}

function mergeById<T extends { id: string }>(current: T[], incoming: T[]) {
  const byId = new Map(incoming.map((item) => [item.id, item]));
  const merged = current.map((item) => byId.get(item.id) ?? item);
  const known = new Set(current.map(({ id }) => id));

  return [...merged, ...incoming.filter(({ id }) => !known.has(id))];
}

type Live = { nodes: CanvasNode[]; edges: CanvasEdge[]; version: number };

const NO_LIVE: Live = { nodes: [], edges: [], version: 0 };
const NOTHING: CanvasGraph = { nodes: [], edges: [] };

export function useCanvasData(id: string, showArchived = false) {
  const query = useCanvas(id);
  const [nodes, setNodes] = useState<CardFlowNode[]>([]);
  const [edges, setEdges] = useState<CardFlowEdge[]>([]);
  const [hidden, setHidden] = useState<CanvasGraph>(NOTHING);
  const [shown, setShown] = useState(showArchived);
  const [syncedAt, setSyncedAt] = useState(0);
  const [live, setLive] = useState<Live>(NO_LIVE);
  const [liveVersion, setLiveVersion] = useState(0);

  const adopt = (graph: CanvasGraph, fresh = new Set<string>()) => {
    const prev = new Map(nodes.map((node) => [node.id, node]));
    const selectedEdges = new Set(
      edges.filter((edge) => edge.selected).map(({ id }) => id),
    );

    const hiddenNodes = showArchived ? [] : graph.nodes.filter(isArchived);
    const hiddenIds = new Set(hiddenNodes.map((node) => node.id));
    const isHidden = ({ fromNode, toNode }: CanvasEdge) =>
      hiddenIds.has(fromNode) || hiddenIds.has(toNode);

    setHidden({ nodes: hiddenNodes, edges: graph.edges.filter(isHidden) });
    setNodes(
      graph.nodes.flatMap((node) => {
        if (hiddenIds.has(node.id)) {
          return [];
        }
        const flowNode = toFlowNode(node, graph, prev.get(node.id));
        const className = fresh.has(node.id)
          ? "lm-new"
          : prev.get(node.id)?.className;

        return className ? { ...flowNode, className } : flowNode;
      }),
    );
    setEdges(
      graph.edges
        .filter((edge) => !isHidden(edge))
        .map((edge) => ({
          ...toFlowEdge(edge),
          selected: selectedEdges.has(edge.id),
        })),
    );
  };

  const current: CanvasGraph = {
    nodes: [...nodes.map(({ data }) => data.node), ...hidden.nodes],
    edges: [
      ...edges.flatMap(({ data }) => (data ? [data.edge] : [])),
      ...hidden.edges,
    ],
  };

  if (query.data && query.dataUpdatedAt !== syncedAt) {
    setSyncedAt(query.dataUpdatedAt);
    setLive(NO_LIVE);
    setLiveVersion(0);
    adopt(query.data);
  } else if (live.version !== liveVersion) {
    const known = new Set(current.nodes.map((node) => node.id));

    setLiveVersion(live.version);
    adopt(
      {
        nodes: mergeById(current.nodes, live.nodes),
        edges: mergeById(current.edges, live.edges),
      },
      new Set(
        live.nodes.map((n) => n.id).filter((nodeId) => !known.has(nodeId)),
      ),
    );
  } else if (shown !== showArchived) {
    adopt(current);
  }
  if (shown !== showArchived) {
    setShown(showArchived);
  }

  const onNodesChange: OnNodesChange<CardFlowNode> = (changes) =>
    setNodes((current) => applyNodeChanges(changes, current));

  const onEdgesChange: OnEdgesChange<CardFlowEdge> = (changes) =>
    setEdges((current) => applyEdgeChanges(changes, current));

  const mergeLive = (liveNodes: CanvasNode[], liveEdges: CanvasEdge[]) =>
    setLive((current) => ({
      nodes: mergeById(current.nodes, liveNodes),
      edges: mergeById(current.edges, liveEdges),
      version: current.version + 1,
    }));

  return {
    query,
    detail: query.data && { ...query.data, ...current },
    nodes,
    edges,
    onNodesChange,
    onEdgesChange,
    mergeLive,
  };
}
