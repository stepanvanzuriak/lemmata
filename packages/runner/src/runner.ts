export type McpServer = {
  type: "http";
  url: string;
  headers?: Record<string, string>;
};

export const MCP_TOOL_TIMEOUT_MS = 45 * 60_000;

export type StartOptions = {
  captureRawEvents?: boolean;
  cwd: string;
  prompt: string;
  resumeSessionId?: string;
  model?: { provider: string; id: string };
  permissions?: {
    mode: "default" | "plan" | "acceptEdits";
    allowedTools?: string[];
  };
  systemPromptAddendum?: string;
  maxTurns?: number;
  /** Built-in tools the agent may see; read-only ones by default. */
  tools?: string[];
  /** A folder outside cwd the agent may also edit, but for some paths in it. */
  editable?: { dir: string; except: string[] };
  mcpServers?: Record<string, McpServer>;
};

export type Usage = {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
};

export type DoneReason =
  "completed" | "aborted" | "interrupted" | "budget" | "turns" | "error";

export type RunEvent =
  | { type: "provider"; stream: "stdout" | "stderr"; data: unknown }
  | { type: "session"; sessionId: string }
  | { type: "text"; text: string }
  | { type: "tool_use"; id: string; name: string; input: unknown }
  | { type: "tool_result"; id: string; output: string; isError: boolean }
  | {
      type: "usage";
      messageId: string;
      usage: Usage;
      final?: boolean;
    }
  | { type: "error"; message: string }
  | { type: "done"; reason: DoneReason };

export type RunHandle = {
  events: AsyncIterable<RunEvent>;
  abort(): Promise<void>;
};

export type ModelOption = { id: string; label: string };

export type AgentAdapter = {
  name: string;
  models: ModelOption[] | Promise<ModelOption[]>;
  start(options: StartOptions): RunHandle;
};
