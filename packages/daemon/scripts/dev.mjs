// Runs the daemon for `yarn dev`. Unlike `tsx watch`, a source change does not
// kill running agents: the new code is typechecked, then the daemon restarts
// itself once it is idle, or when the user presses "Restart now".
import { spawn } from "node:child_process";
import { watch } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const RESTART_CODE = 75;
const DEBOUNCE_MS = 300;
const PACKAGES = ["core", "shared", "runner", "daemon"];

const daemonDir = join(dirname(fileURLToPath(import.meta.url)), "..");
const root = join(daemonDir, "..", "..");
const log = (text) => console.log(`[dev] ${text}`);

let child = null;
let version = 0;
let timer = null;
let stopping = false;

function start(restarted) {
  child = spawn(
    process.execPath,
    ["--import", "tsx", "src/cli.ts", ...process.argv.slice(2)],
    {
      cwd: daemonDir,
      stdio: ["inherit", "inherit", "inherit", "ipc"],
      env: {
        ...process.env,
        LEMMATA_SUPERVISED: "1",
        LEMMATA_RESTARTED: restarted ? "1" : "",
      },
    },
  );
  child.on("exit", (code) => {
    child = null;
    if (stopping) {
      process.exit(code ?? 0);
    }
    if (code === RESTART_CODE) {
      log("Restarting with the new code.");
      start(true);
      return;
    }
    log("The daemon stopped. Waiting for a change to start it again.");
  });
}

const tell = (message) => {
  if (child?.connected) {
    child.send(message, () => {});
  }
};

const typecheck = (name) =>
  new Promise((resolve) => {
    let output = "";
    const run = spawn("yarn", ["workspace", name, "typecheck"], { cwd: root });

    run.stdout.on("data", (chunk) => (output += chunk));
    run.stderr.on("data", (chunk) => (output += chunk));
    run.on("error", (error) => resolve(String(error)));
    run.on("close", (code) => resolve(code === 0 ? null : output.trim()));
  });

async function changed() {
  const mine = ++version;

  tell({ state: "checking" });
  const problems = (await Promise.all(PACKAGES.map(typecheck))).filter(Boolean);

  if (mine !== version) {
    return;
  }
  if (problems.length > 0) {
    const detail = problems.join("\n");
    log(
      `The change does not typecheck; keeping the running daemon.\n${detail}`,
    );
    tell({ state: "failed", detail: detail.slice(0, 4000) });
    return;
  }
  if (!child) {
    start(true);
    return;
  }
  log("New code is ready. Restarting when no agent or check is running.");
  tell({ state: "pending" });
}

const onChange = (_event, file) => {
  if (file?.includes("__tests__")) {
    return;
  }
  // Not ready any more: a restart must not load a half-made edit.
  version += 1;
  tell({ state: "checking" });
  clearTimeout(timer);
  timer = setTimeout(changed, DEBOUNCE_MS);
};

for (const name of PACKAGES) {
  watch(join(root, "packages", name, "src"), { recursive: true }, onChange);
}
watch(
  join(root, "packages", "core", "migrations"),
  { recursive: true },
  onChange,
);

for (const signal of ["SIGINT", "SIGTERM"]) {
  process.on(signal, () => {
    stopping = true;
    if (!child) {
      process.exit(0);
    }
    child.kill("SIGTERM");
  });
}

start(false);
