import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { ToolAnnotations } from "@modelcontextprotocol/sdk/types.js";

type ToolMeta = { title: string; annotations: ToolAnnotations };

/** Looks something up on this canvas or project and changes nothing. */
const read = (title: string, openWorld = false): ToolMeta => ({
  title,
  annotations: { readOnlyHint: true, openWorldHint: openWorld },
});

const write = (
  title: string,
  {
    destructive,
    idempotent,
    openWorld = false,
  }: { destructive: boolean; idempotent: boolean; openWorld?: boolean },
): ToolMeta => ({
  title,
  annotations: {
    readOnlyHint: false,
    destructiveHint: destructive,
    idempotentHint: idempotent,
    openWorldHint: openWorld,
  },
});

/**
 * Display title and behaviour hints for every MCP tool, in one place so they
 * stay consistent. destructive: the tool can overwrite or remove what is
 * there, not only add. openWorld: it reaches arXiv. The spec reads a missing
 * openWorldHint as true, so every tool states it.
 */
export const TOOL_META: Record<string, ToolMeta> = {
  read_canvas: read("Read canvas"),
  get_canvas_index: read("List canvas cards"),
  search_cards: read("Search cards"),
  search_project_cards: read("Search project cards"),
  get_card: read("Read card"),
  search_card_history: read("Search card history"),
  get_module_index: read("List module declarations"),
  get_module_declaration: read("Read module declaration"),
  search_lean: read("Search Lean and Mathlib"),
  search_python: read("Search Python libraries"),
  search_literature: read("Search arXiv", true),
  read_paper: read("Read paper", true),

  read_preprint: read("Read preprint draft"),

  // They run arbitrary code with file access, so they are not read-only.
  check_python: write("Try Python", { destructive: false, idempotent: false }),
  check_lean: write("Try Lean", { destructive: false, idempotent: false }),
  run_card: write("Run card", { destructive: false, idempotent: false }),
  stop_card: write("Stop card", { destructive: true, idempotent: true }),

  create_cards: write("Create cards", {
    destructive: false,
    idempotent: false,
  }),
  update_card: write("Update card", { destructive: true, idempotent: true }),
  edit_card: write("Edit card text", { destructive: true, idempotent: false }),
  update_progress: write("Update progress", {
    destructive: true,
    idempotent: true,
  }),
  resolve_note: write("Resolve note", { destructive: false, idempotent: true }),
  connect_cards: write("Link cards", { destructive: false, idempotent: true }),
  disconnect_cards: write("Unlink cards", {
    destructive: true,
    idempotent: true,
  }),
  archive_cards: write("Archive cards", {
    destructive: true,
    idempotent: true,
  }),
  remember: write("Remember", { destructive: false, idempotent: true }),
  add_paper: write("Add paper", {
    destructive: false,
    idempotent: true,
    openWorld: true,
  }),
  write_preprint: write("Write preprint", {
    destructive: true,
    idempotent: false,
  }),
  edit_preprint: write("Edit preprint", {
    destructive: true,
    idempotent: false,
  }),
  finish_preprint: write("Finish preprint", {
    destructive: false,
    idempotent: true,
  }),
  record_literature: write("Record literature check", {
    destructive: true,
    idempotent: true,
  }),
};

/**
 * The server, with `registerTool` filling in each tool's title and hints from
 * TOOL_META. A tool missing from it fails at registration, so none ships
 * without them.
 */
export function withToolMeta(
  server: McpServer,
  /** Tools this run does not get: their registration is skipped. */
  hidden: ReadonlySet<string> = new Set(),
): McpServer {
  const register = server.registerTool.bind(server) as (
    name: string,
    config: Record<string, unknown>,
    callback: unknown,
  ) => unknown;

  return new Proxy(server, {
    get(target, key, receiver) {
      if (key !== "registerTool") {
        return Reflect.get(target, key, receiver) as unknown;
      }
      return (
        name: string,
        config: Record<string, unknown>,
        callback: unknown,
      ) => {
        const meta = TOOL_META[name];

        if (!meta) {
          throw new Error(`MCP tool ${name} has no entry in TOOL_META`);
        }
        if (hidden.has(name)) {
          return undefined;
        }
        return register(name, { ...config, ...meta }, callback);
      };
    },
  });
}
