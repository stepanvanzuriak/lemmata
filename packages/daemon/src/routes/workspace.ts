import { Hono } from "hono";
import type { MathlibStatus, Toolchain, WorkspaceInfo } from "shared";

export type MathlibSetup = {
  status: () => MathlibStatus;
  install: (toolchain: Toolchain) => Promise<void>;
};

export type WorkspaceRouteOptions = {
  dir: string;
  address: () => string;
  toolchain: Promise<Toolchain>;
  mathlib: MathlibSetup;
};

export function workspaceRoutes({
  dir,
  address,
  toolchain,
  mathlib,
}: WorkspaceRouteOptions) {
  return new Hono()
    .get("/", async (c) =>
      c.json({
        dir,
        address: address(),
        toolchain: await toolchain,
        mathlib: mathlib.status(),
      } satisfies WorkspaceInfo),
    )
    .post("/mathlib", async (c) => {
      const tools = await toolchain;

      if (!tools.lean) {
        return c.json({ error: "Lean is not installed" }, 409);
      }
      // Runs for minutes; the status says when it is done.
      mathlib.install(tools).catch(() => {});

      return c.json(mathlib.status(), 202);
    });
}
