import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import { createMemoryRouter, RouterProvider } from "react-router";
import { expect, it, vi } from "vitest";
import { ProjectCanvasesPage } from "../../pages/ProjectCanvases";

const get = vi.hoisted(() => vi.fn());
vi.mock("../../api/http", () => ({ api: { get } }));

const canvas = (id: string) => ({
  id,
  projectId: "p1",
  title: id,
  parentCanvasId: null,
  createdAt: "2026-01-01T00:00:00Z",
  updatedAt: "2026-01-01T00:00:00Z",
});

function open(ids: string[], state?: object) {
  get.mockImplementation(async (url: string) => ({
    data: url.includes("canvases")
      ? ids.map(canvas)
      : [{ id: "p1", title: "Collatz" }],
  }));
  const router = createMemoryRouter(
    [
      { path: "/", element: "Workspace" },
      { path: "/projects/:projectId", Component: ProjectCanvasesPage },
      { path: "/canvas/:id", element: "Opened canvas" },
    ],
    { initialEntries: ["/", { pathname: "/projects/p1", state }] },
  );
  render(
    <QueryClientProvider client={new QueryClient()}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
  return router;
}

it("opens a project's only canvas, and Back returns to the workspace", async () => {
  const router = open(["c1"], { openOnly: true });
  await screen.findByText("Opened canvas");
  expect(router.state.location.pathname).toBe("/canvas/c1");
  await router.navigate(-1);
  await screen.findByText("Workspace");
});

it("lists the canvases when there are several", async () => {
  open(["c1", "c2"], { openOnly: true });
  await screen.findByText("c2");
  expect(screen.queryByText("Opened canvas")).toBeNull();
});

it("lists a lone canvas when reached from the All canvases link", async () => {
  open(["c1"]);
  await screen.findByText("New canvas");
  expect(screen.queryByText("Opened canvas")).toBeNull();
});
