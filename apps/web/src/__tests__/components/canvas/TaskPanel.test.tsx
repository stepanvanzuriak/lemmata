import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import type { CanvasNode } from "shared";
import { AgentActions } from "../../../components/canvas/AgentActions";
import { TaskPanel } from "../../../components/canvas/TaskPanel";
import { LearningContext } from "../../../lib/learning";

const state = vi.hoisted(() => ({
  send: vi.fn(),
  mutate: vi.fn((_input: unknown, options?: { onSuccess?: VoidFunction }) =>
    options?.onSuccess?.(),
  ),
}));
vi.mock("../../../api/canvases", () => ({
  useCanvas: () => ({ data: { nodes: [], edges: [] } }),
  useUpdateNode: () => ({ mutate: state.mutate, isPending: false }),
}));
vi.mock("../../../stores/chat", () => ({
  useChatStore: (select: (store: typeof state) => unknown) => select(state),
}));

function task(payload: Record<string, unknown> = {}): CanvasNode {
  return {
    id: "t",
    canvasId: "c",
    kind: "task",
    payload: { title: "Prove $n=2$", label: "T1", status: "todo", ...payload },
  } as CanvasNode;
}

beforeEach(() => {
  vi.clearAllMocks();
});

it("submits the answer and asks the Reviewer", () => {
  render(<TaskPanel canvasId="c" node={task({ criteria: "A proof" })} />);

  expect(screen.getByText("A proof")).toBeTruthy();
  fireEvent.change(screen.getByRole("textbox"), {
    target: { value: "Check both cases." },
  });
  fireEvent.click(screen.getByRole("button", { name: /Submit for review/ }));

  expect(state.mutate.mock.calls[0]![0]).toMatchObject({
    id: "t",
    patch: { answer: "Check both cases.", status: "submitted" },
  });
  expect(state.send).toHaveBeenCalledWith("/review T1");
});

it("locks a submitted answer and offers to withdraw it", () => {
  render(
    <TaskPanel
      canvasId="c"
      node={task({ status: "submitted", answer: "Done." })}
    />,
  );

  expect(screen.queryByRole("textbox")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: /Withdraw/ }));
  expect(state.mutate.mock.calls[0]![0]).toMatchObject({
    patch: { status: "todo" },
  });
});

it("asks the Mentor and Reviewer, not the Prover, in a learning project", () => {
  const hypothesis = {
    ...task(),
    kind: "hypothesis",
    payload: { title: "h", label: "H1", status: "open" },
  } as CanvasNode;

  render(
    <LearningContext value={true}>
      <AgentActions canvasId="c" node={hypothesis} />
    </LearningContext>,
  );

  expect(
    screen.getAllByRole("button").map((button) => button.textContent),
  ).toEqual(["Next tasks", "Review my work"]);
  fireEvent.click(screen.getByRole("button", { name: "Next tasks" }));
  expect(state.send).toHaveBeenCalledWith("/mentor H1");
});
