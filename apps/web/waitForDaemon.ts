import { connect } from "node:net";
import type { Plugin } from "vite";

const RETRY_MS = 150;

const listening = (port: number) =>
  new Promise<boolean>((resolve) => {
    const socket = connect(port, "127.0.0.1");
    socket.once("connect", () => {
      socket.destroy();
      resolve(true);
    });
    socket.once("error", () => resolve(false));
  });

/**
 * Holds API requests while the daemon restarts with new code, so the page
 * neither shows errors nor loses a message. Gives up after `timeoutMs`.
 */
export function waitForDaemon(port: number, timeoutMs = 20_000): Plugin {
  return {
    name: "wait-for-daemon",
    apply: "serve",
    configureServer(server) {
      server.middlewares.use("/api", (_req, _res, next) => {
        const deadline = Date.now() + timeoutMs;
        const attempt = async () => {
          if ((await listening(port)) || Date.now() > deadline) {
            next();
          } else {
            setTimeout(attempt, RETRY_MS);
          }
        };
        attempt();
      });
    },
  };
}
