import { act, renderHook } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import type { CanvasDetail, CanvasNode } from "shared";
import { useCanvasData } from "../../../components/canvas/useCanvasData";

const saved = vi.hoisted(() => ({
  data: {
    canvas: { id: "c" },
    nodes: [],
    edges: [],
  } as unknown as CanvasDetail,
  dataUpdatedAt: 1,
}));
vi.mock("../../../api/canvases", () => ({ useCanvas: () => saved }));

it("makes streamed cards available to the viewer before the saved canvas refreshes", () => {
  const { result, rerender } = renderHook(() => useCanvasData("c"));
  const node = {
    id: "live",
    canvasId: "c",
    kind: "note",
    x: 0,
    y: 0,
    payload: { title: "New agent card", tags: ["Graph theory"] },
    updatedAt: "1",
  } as CanvasNode;

  act(() => result.current.mergeLive([node], []));
  expect(saved.data.nodes).toHaveLength(0);
  expect(result.current.detail?.nodes.find(({ id }) => id === node.id)).toEqual(
    node,
  );

  const updated = {
    ...node,
    payload: { ...node.payload, title: "Updated live card" },
    updatedAt: "2",
  };
  act(() => result.current.mergeLive([updated], []));
  expect(result.current.detail?.nodes[0]?.payload.title).toBe(
    "Updated live card",
  );

  saved.data = { ...saved.data, nodes: [updated] };
  saved.dataUpdatedAt = 2;
  rerender();
  expect(result.current.detail?.nodes).toEqual([updated]);

  const measured = { ...updated, x: 400, y: 200, w: 340, h: 260 };
  saved.data = { ...saved.data, nodes: [measured] };
  saved.dataUpdatedAt = 3;
  rerender();
  expect(result.current.detail?.nodes[0]).toEqual(measured);
  expect(result.current.nodes[0]!.position).toEqual({ x: 400, y: 200 });

  saved.data = { ...saved.data, nodes: [{ ...measured, collapsed: true }] };
  saved.dataUpdatedAt = 4;
  rerender();
  expect(result.current.nodes[0]!.data.node.collapsed).toBe(true);
  saved.data = { ...saved.data, nodes: [{ ...measured, collapsed: false }] };
  saved.dataUpdatedAt = 5;
  rerender();
  expect(result.current.nodes[0]!.data.node.collapsed).toBe(false);
});

it("keeps hidden archived cards out of the flow until they are shown", () => {
  const card = (id: string, payload: object = {}) =>
    ({
      id,
      canvasId: "c",
      kind: "note",
      x: 0,
      y: 0,
      payload: { title: id, ...payload },
      updatedAt: "1",
    }) as CanvasNode;
  const gone = { archived: { at: "now" } };
  const edge = { id: "e", fromNode: "a", toNode: "b", kind: "depends-on" };
  saved.data = {
    ...saved.data,
    nodes: [card("a"), card("b", gone)],
    edges: [edge],
  } as unknown as CanvasDetail;
  saved.dataUpdatedAt = 10;
  const { result, rerender } = renderHook(
    ({ show }) => useCanvasData("c", show),
    { initialProps: { show: false } },
  );
  const ids = () => result.current.nodes.map(({ id }) => id);

  expect(ids()).toEqual(["a"]);
  expect(result.current.edges).toEqual([]);
  expect(result.current.detail?.nodes.map(({ id }) => id)).toEqual(["a", "b"]);
  expect(result.current.detail?.edges).toHaveLength(1);

  rerender({ show: true });
  expect(ids()).toEqual(["a", "b"]);
  expect(result.current.edges).toHaveLength(1);

  rerender({ show: false });
  expect(ids()).toEqual(["a"]);

  act(() => result.current.mergeLive([card("a", gone), card("b")], []));
  expect(ids()).toEqual(["b"]);
  expect(result.current.detail?.nodes).toHaveLength(2);
});
