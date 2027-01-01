import { runCliProcess } from "../../cli-process.js";
import type { AgentAdapter, RunHandle, StartOptions } from "../../runner.js";
import { claudeArgs } from "./args.js";
import { mapClaudeLine } from "./messages.js";
import { listClaudeModels } from "./models.js";

const MODEL_ALIASES = [
  { id: "haiku", label: "Haiku" },
  { id: "sonnet", label: "Sonnet" },
  { id: "opus", label: "Opus" },
];

export type ClaudeAdapterOptions = {
  command?: string;
  commandArgs?: string[];
};

export class ClaudeAdapter implements AgentAdapter {
  readonly name = "claude";

  constructor(private readonly config: ClaudeAdapterOptions = {}) {}

  get models() {
    return listClaudeModels(this.config).catch(() => MODEL_ALIASES);
  }

  start(options: StartOptions): RunHandle {
    const { args, env } = claudeArgs(options);
    const seen = new Set<string>();

    return runCliProcess({
      command: this.config.command ?? "claude",
      args: [...(this.config.commandArgs ?? []), ...args],
      cwd: options.cwd,
      env,
      parseLine: (json) => mapClaudeLine(json, seen),
      captureRawEvents: options.captureRawEvents,
    });
  }
}
