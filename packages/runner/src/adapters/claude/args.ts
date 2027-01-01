import { MCP_TOOL_TIMEOUT_MS, type StartOptions } from "../../runner.js";

const DEFAULT_TOOLS = ["Read", "Glob", "Grep"];

/** Edit rules also cover Write; a second slash marks an absolute path. */
const editRule = (path: string) => `Edit(/${path}/**)`;

export function claudeArgs(options: StartOptions) {
  const permissions = options.permissions ?? { mode: "default" };
  const tools = options.tools ?? DEFAULT_TOOLS;
  const args = [
    "-p",
    options.prompt,
    "--output-format",
    "stream-json",
    "--verbose",
    "--permission-mode",
    permissions.mode,
    "--allowedTools",
    [
      ...(permissions.allowedTools ?? tools),
      ...(options.editable ? [editRule(options.editable.dir)] : []),
      ...Object.keys(options.mcpServers ?? {}).map((name) => `mcp__${name}`),
    ].join(","),
  ];
  const env: Record<string, string> = {};

  if (options.editable) {
    args.push(
      "--add-dir",
      options.editable.dir,
      "--disallowedTools",
      options.editable.except.map(editRule).join(","),
    );
  }
  if (options.resumeSessionId) {
    args.push("--resume", options.resumeSessionId);
  }
  if (options.model) {
    args.push("--model", options.model.id);
  }
  if (options.maxTurns) {
    args.push("--max-turns", String(options.maxTurns));
  }
  if (options.systemPromptAddendum) {
    args.push("--append-system-prompt", options.systemPromptAddendum);
  }
  if (options.mcpServers) {
    args.push(
      "--strict-mcp-config",
      "--mcp-config",
      JSON.stringify({ mcpServers: options.mcpServers }),
      "--tools",
      ...tools,
    );
    env.ENABLE_TOOL_SEARCH = "false";
    env.MCP_TOOL_TIMEOUT = String(MCP_TOOL_TIMEOUT_MS);
  }

  return { args, env };
}
