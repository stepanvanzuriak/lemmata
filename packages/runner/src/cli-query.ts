import { spawn } from "node:child_process";
import { createInterface } from "node:readline";

const STDERR_TAIL = 2048;
const KILL_AFTER_MS = 2000;

export type CliQueryOptions<T> = {
  name: string;
  command: string;
  args: string[];
  timeoutMs?: number;
  request: unknown;
  onMessage: (
    message: Record<string, unknown>,
    send: (message: unknown) => void,
  ) => T | undefined;
};

export function queryCli<T>({
  name,
  command,
  args,
  timeoutMs = 10_000,
  request,
  onMessage,
}: CliQueryOptions<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { stdio: ["pipe", "pipe", "pipe"] });
    const lines = createInterface({ input: child.stdout });
    let finished = false;
    let stderr = "";
    let killTimer: ReturnType<typeof setTimeout> | undefined;

    const finish = (settle: () => void) => {
      if (finished) {
        return;
      }
      finished = true;
      clearTimeout(timer);
      lines.close();
      child.stdin.end();
      child.kill("SIGTERM");
      if (child.pid && child.exitCode === null && child.signalCode === null) {
        killTimer = setTimeout(() => child.kill("SIGKILL"), KILL_AFTER_MS);
        killTimer.unref();
      }
      settle();
    };
    const fail = (error: unknown) => finish(() => reject(error));
    const timer = setTimeout(
      () => fail(new Error(`${name} timed out`)),
      timeoutMs,
    );
    const send = (message: unknown) => {
      child.stdin.write(`${JSON.stringify(message)}\n`);
    };

    child.on("error", fail);
    child.stdin.on("error", fail);
    child.stderr.on("data", (chunk: Buffer) => {
      stderr = (stderr + chunk.toString()).slice(-STDERR_TAIL);
    });
    child.on("close", () => {
      clearTimeout(killTimer);
      fail(new Error(`${name} exited early: ${stderr.trim()}`));
    });
    lines.on("line", (line) => {
      if (finished) {
        return;
      }
      let message: unknown;
      try {
        message = JSON.parse(line);
      } catch {
        return;
      }
      if (!message || typeof message !== "object" || Array.isArray(message)) {
        return;
      }
      try {
        const result = onMessage(message as Record<string, unknown>, send);
        if (result !== undefined) {
          finish(() => resolve(result));
        }
      } catch (error) {
        fail(error);
      }
    });
    send(request);
  });
}
