import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import type { CanvasNode } from "shared";
import { RunPanel } from "../../../components/canvas/RunPanel";

const state = vi.hoisted(() => ({
  run: { mutate: vi.fn(), isPending: false, variables: undefined as unknown },
  stop: { mutate: vi.fn(), isPending: false, variables: undefined as unknown },
}));
vi.mock("../../../api/canvases", () => ({
  useRunNode: () => state.run,
  useStopNode: () => state.stop,
}));

const node = (payload = {}) =>
  ({
    id: "card",
    canvasId: "c",
    kind: "python",
    payload: { title: "check", source: "", ...payload },
  }) as unknown as CanvasNode;

const labels = () =>
  screen.getAllByRole("button").map((button) => button.textContent);

beforeEach(() => {
  vi.clearAllMocks();
  state.run.isPending = false;
  state.run.variables = undefined;
});

it("offers only Run while the card is idle", () => {
  render(<RunPanel canvasId="c" node={node()} />);
  expect(labels()).toEqual(["Run"]);
  fireEvent.click(screen.getByRole("button", { name: "Run" }));
  expect(state.run.mutate).toHaveBeenCalledWith("card");
});

it("offers only Stop while the card is running", () => {
  render(<RunPanel canvasId="c" node={node({ runningSince: 1 })} />);
  expect(labels()).toEqual(["Stop"]);
  fireEvent.click(screen.getByRole("button", { name: "Stop" }));
  expect(state.stop.mutate).toHaveBeenCalledWith("card");
});

it("shows Stop as soon as this card's run is requested, not another card's", () => {
  state.run.isPending = true;
  state.run.variables = "card";
  const { rerender } = render(<RunPanel canvasId="c" node={node()} />);
  expect(labels()).toEqual(["Stop"]);

  state.run.variables = "other";
  rerender(<RunPanel canvasId="c" node={node()} />);
  expect(labels()).toEqual(["Run"]);
});
