import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import type { CanvasDetail, CanvasNode } from "shared";
import { AgentActions } from "../../../components/canvas/AgentActions";
import { RoutePanel } from "../../../components/canvas/RoutePanel";

const state = vi.hoisted(() => ({
  send: vi.fn(),
  focus: vi.fn(),
  update: vi.fn(async () => ({})),
  addNode: vi.fn(async () => ({ id: "note" })),
  addEdge: vi.fn(async () => ({})),
}));
vi.mock("../../../api/canvases", () => {
  const mutation = (mutateAsync: unknown) => () => ({
    mutateAsync,
    mutate: mutateAsync,
    isPending: false,
    error: null,
  });
  return {
    useCanvas: () => ({ data: { nodes: [], edges: [] } }),
    useUpdateNode: mutation(state.update),
    useAddNode: mutation(state.addNode),
    useAddEdge: mutation(state.addEdge),
  };
});
vi.mock("../../../stores/chat", () => ({
  useChatStore: (select: (store: typeof state) => unknown) => select(state),
}));

const route = (payload: Record<string, unknown> = {}) =>
  ({
    id: "r",
    canvasId: "c",
    kind: "route",
    x: 0,
    y: 0,
    payload: {
      title: "Lemma",
      label: "A1",
      status: "open",
      assignee: "human",
      ...payload,
    },
  }) as unknown as CanvasNode;

const show = (node: CanvasNode) =>
  render(
    <RoutePanel
      canvasId="c"
      node={node}
      detail={{ nodes: [node], edges: [] } as unknown as CanvasDetail}
    />,
  );
const button = (name: RegExp) => screen.getByRole("button", { name });

beforeEach(() => {
  vi.clearAllMocks();
});

it("attaches the answer as a note, submits and asks the Referee", async () => {
  show(route({ criteria: "A proof" }));

  expect(screen.getByText("A proof")).toBeTruthy();
  expect((button(/Submit for review/) as HTMLButtonElement).disabled).toBe(
    true,
  );
  fireEvent.change(screen.getByRole("textbox"), {
    target: { value: "Check both cases." },
  });
  fireEvent.click(button(/Submit for review/));

  await waitFor(() => expect(state.send).toHaveBeenCalledWith("/referee A1"));
  expect(state.addNode).toHaveBeenCalledWith(
    expect.objectContaining({
      kind: "note",
      createdBy: "user",
      payload: { title: "Answer to A1", markdown: "Check both cases." },
    }),
  );
  expect(state.addEdge).toHaveBeenCalledWith({
    fromNode: "r",
    toNode: "note",
    kind: "answered-by",
  });
  expect(state.update).toHaveBeenCalledWith({
    id: "r",
    patch: expect.objectContaining({ status: "submitted" }),
  });
});

it("hands a route over in both directions", () => {
  const { unmount } = show(route({ status: "needs-work", review: "A gap." }));
  expect(screen.getByText("A gap.")).toBeTruthy();
  fireEvent.click(button(/Give to AI/));
  expect(state.update).toHaveBeenLastCalledWith({
    id: "r",
    patch: { assignee: "ai", status: "open" },
  });
  unmount();

  show(route({ assignee: undefined }));
  fireEvent.click(button(/Do this myself/));
  expect(state.update).toHaveBeenLastCalledWith({
    id: "r",
    patch: { assignee: "human" },
  });
});

it("offers no agent actions on a human route", () => {
  render(<AgentActions canvasId="c" node={route()} />);
  expect(screen.queryByRole("button")).toBeNull();
});
