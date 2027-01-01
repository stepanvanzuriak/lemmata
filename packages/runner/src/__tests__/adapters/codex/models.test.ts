import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";
import { listCodexModels } from "../../../adapters/codex/models.js";
import { codexArgs } from "../../../adapters/codex/args.js";
import { MCP_TOOL_TIMEOUT_MS } from "../../../runner.js";

const fake = fileURLToPath(new URL("./fake-codex.mjs", import.meta.url));
const discover = (mode: string, timeoutMs = 2000) =>
  listCodexModels({
    command: process.execPath,
    commandArgs: [fake, mode],
    timeoutMs,
  });

it("discovers visible models across pages using CLI model slugs and labels", async () => {
  expect(await discover("pages")).toEqual([
    { id: "cli-model", label: "CLI Model" },
    { id: "another-model", label: "Another Model" },
  ]);
});

it("preserves an empty CLI catalog", async () => {
  expect(await discover("empty")).toEqual([]);
});

it.each([
  ["error", "no catalog"],
  ["crash", "catalog unavailable"],
  ["invalid", "Invalid Codex model/list response"],
  ["repeated", "repeated cursor"],
])(
  "rejects %s discovery without returning a partial catalog",
  async (mode, error) => {
    await expect(discover(mode)).rejects.toThrow(error);
  },
);

it("times out an unresponsive CLI", async () => {
  await expect(discover("hang", 100)).rejects.toThrow("timed out");
});

it("reports a missing CLI", async () => {
  await expect(
    listCodexModels({ command: "/nonexistent/lemmata-codex" }),
  ).rejects.toThrow("ENOENT");
});

it.each(["cli-model", "gpt-5.3-codex", "gpt-5.4"])(
  "passes the selected model %s through to Codex",
  (id) => {
    const args = codexArgs({
      cwd: process.cwd(),
      prompt: "hi",
      model: { provider: "codex", id },
    });
    expect(
      args.slice(args.indexOf("--model"), args.indexOf("--model") + 2),
    ).toEqual(["--model", id]);
  },
);

it("lets MCP tool calls outlast slow card runs", () => {
  const args = codexArgs({
    cwd: process.cwd(),
    prompt: "hi",
    mcpServers: { lemmata: { type: "http", url: "http://x/mcp" } },
  });
  expect(args).toContain(
    `mcp_servers.lemmata.tool_timeout_sec=${MCP_TOOL_TIMEOUT_MS / 1000}`,
  );
});

it.each([undefined, "session-id"])(
  "allows GitHub within the workspace profile (resume %s)",
  (resumeSessionId) => {
    const args = codexArgs({
      cwd: process.cwd(),
      prompt: "hi",
      resumeSessionId,
    });
    expect(args).not.toContain("--sandbox");
    expect(args).toContain("features.network_proxy=true");
    expect(args).toContain('default_permissions="lemmata"');
    const profile = args.find((arg) => arg.startsWith("permissions.lemmata="));
    expect(profile).toContain('extends=":workspace"');
    expect(profile).toContain("network={enabled=true");
    expect(profile).toContain('"github.com" = "allow"');
    expect(profile).toContain('"raw.githubusercontent.com" = "allow"');
    expect(profile).not.toContain("*");
  },
);

it("lets Codex write an editable folder but not its exceptions", () => {
  const args = codexArgs({
    cwd: "/app/ws/project",
    prompt: "hi",
    editable: { dir: "/app", except: ["/app/ws"] },
  });

  expect(args.find((arg) => arg.startsWith("permissions.lemmata="))).toContain(
    'filesystem={ "/app" = "write", "/app/ws" = "read", "/app/ws/project" = "write" }',
  );
});
