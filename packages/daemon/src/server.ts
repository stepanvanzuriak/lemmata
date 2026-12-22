import { syncProject } from "./folders.js";
import { randomBytes } from "node:crypto";
import { resolve } from "node:path";
import { serve } from "@hono/node-server";
import {
  interruptedSince,
  recoverAttempts,
  clearClaims,
  initWorkspace,
  MIGRATIONS_FOLDER,
} from "core";
import { createApp } from "./app.js";
import { interruptRuns } from "./chat.js";
import { clearStaleRuns, stopAllCardRuns, tidyFigures } from "./runCard.js";
import { TOKEN_HEADER, type SecurityOptions } from "./security.js";
import { detectToolchain, warmLean, warmPython } from "./toolchain.js";

export type ServerOptions = {
  workspace: string;
  port?: number;
  token?: string;
  allowedOrigins?: string[];
  staticDir?: string;
  migrationsFolder?: string;
  /** Pick up runs that the last shutdown cut off; for dev restarts. */
  resumeInterrupted?: boolean;
};

const RESUME_WINDOW_MS = 10 * 60_000;

export type RunningServer = {
  port: number;
  token: string;
  url: string;
  close: () => Promise<void>;
};

export async function startServer(
  options: ServerOptions,
): Promise<RunningServer> {
  const workspaceDir = resolve(options.workspace);
  const db = await initWorkspace(
    workspaceDir,
    options.migrationsFolder ?? MIGRATIONS_FOLDER,
  );
  await clearClaims(db);
  await recoverAttempts(db);
  await clearStaleRuns(db);
  const flush = async () => {
    for (const project of await db.query.project.findMany()) {
      try {
        await syncProject(db, workspaceDir, project.id);
      } catch (error) {
        console.error("Could not synchronize project", project.title, error);
      }
    }
  };
  await flush();
  await tidyFigures(db, workspaceDir);

  const security: SecurityOptions = {
    port: options.port ?? 4317,
    token: options.token ?? randomBytes(24).toString("base64url"),
    allowedOrigins: options.allowedOrigins,
  };
  const toolchain = detectToolchain();
  toolchain.then(warmPython, () => {});
  toolchain.then(warmLean, () => {});

  const app = createApp({
    db,
    security,
    workspaceDir,
    toolchain,
    staticDir: options.staticDir && resolve(options.staticDir),
  });

  const { server, port } = await new Promise<{
    server: ReturnType<typeof serve>;
    port: number;
  }>((done, fail) => {
    const server = serve(
      { fetch: app.fetch, port: security.port, hostname: "127.0.0.1" },
      (info) => done({ server, port: info.port }),
    );

    server.once("error", fail);
  });

  security.port = port;

  if (options.resumeInterrupted) {
    const since = new Date(Date.now() - RESUME_WINDOW_MS).toISOString();

    for (const run of await interruptedSince(db, since)) {
      // A refused run, such as a reset, keeps its message in the chat.
      Promise.resolve(
        app.request(`/api/canvases/${run.canvasId}/chat`, {
          method: "POST",
          headers: {
            host: `127.0.0.1:${port}`,
            "content-type": "application/json",
            [TOKEN_HEADER]: security.token,
          },
          body: JSON.stringify({ continueAttemptId: run.id, automatic: true }),
        }),
      )
        .then((res) => res.text())
        .catch((error) => console.error("Could not resume a run", error));
    }
  }
  let pending: Promise<void> | undefined;
  const timer = setInterval(() => {
    pending ??= flush()
      .catch(console.error)
      .finally(() => {
        pending = undefined;
      });
  }, 10000);
  timer.unref();

  return {
    port,
    token: security.token,
    url: `http://127.0.0.1:${port}/#token=${security.token}`,
    close: async () => {
      clearInterval(timer);
      stopAllCardRuns();
      await interruptRuns();
      await new Promise<void>((done, fail) =>
        server.close((error) => (error ? fail(error) : done())),
      );
      await pending;
      await flush();
    },
  };
}
