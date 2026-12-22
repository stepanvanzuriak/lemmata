import type { DevRestart } from "shared";
import { runCount } from "./chat.js";
import { jobCount } from "./jobs.js";

/** Exit code that tells scripts/dev.mjs to start the daemon again. */
export const RESTART_CODE = 75;

const POLL_MS = 500;

let state: Omit<DevRestart, "runs"> = { state: "none" };
let restart: (() => void) | undefined;

const busy = () => runCount() + jobCount();

export const devRestart = (): DevRestart => ({ ...state, runs: busy() });

/** Restarts without waiting for agents. False when no new code is ready. */
export function restartNow() {
  if (state.state !== "pending" || !restart) {
    return false;
  }
  setTimeout(restart, 50);
  return true;
}

/** Follows the dev supervisor: restart for new code once nothing is running. */
export function followSupervisor(onRestart: () => void) {
  let started = false;

  restart = () => {
    if (!started) {
      started = true;
      onRestart();
    }
  };
  process.on("message", (message) => {
    state = message as typeof state;
  });
  setInterval(() => {
    if (state.state === "pending" && busy() === 0) {
      restart?.();
    }
  }, POLL_MS).unref();
}
