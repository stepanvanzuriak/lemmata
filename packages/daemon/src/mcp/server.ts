import { syncCanvas } from "../folders.js";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import type { Handler } from "hono";
import { VERSION } from "shared/version";
import { addAttemptEvent } from "core";
import { instructionsFor } from "./instructions.js";
import { lookupRun } from "./registry.js";
import { registerTools, type ToolDeps } from "./tools/index.js";

export function mcpHandler(deps: ToolDeps): Handler {
  return async (c) => {
    const secret = c.req.header("authorization")?.match(/^Bearer (.+)$/)?.[1];
    const run = secret ? lookupRun(secret) : undefined;

    if (!run) {
      return c.json({ error: "unknown run" }, 401);
    }

    const sync = () => syncCanvas(deps.db, deps.workspaceDir, run.canvasId);
    await sync();
    const server = new McpServer(
      { name: "lemmata", version: VERSION },
      {
        instructions: instructionsFor(run.author),
      },
    );
    const transport = new WebStandardStreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
      enableJsonResponse: true,
    });

    registerTools(server, run, deps);
    await server.connect(transport);

    const attemptId = deps.devMode ? run.attemptId : undefined;
    const record = async (kind: string, data: unknown) => {
      if (!attemptId) {
        return;
      }
      try {
        await addAttemptEvent(deps.db, attemptId, kind, data);
      } catch (error) {
        console.error(
          `Could not record ${kind} for attempt ${attemptId}:`,
          error,
        );
      }
    };
    const request = attemptId
      ? ((await c.req.raw
          .clone()
          .json()
          .catch(() => null)) as unknown)
      : null;
    await record("mcp.request", request);
    try {
      const response = await transport.handleRequest(c.req.raw);
      if (attemptId) {
        const body = await response.clone().text();
        let result: unknown = body;
        try {
          result = JSON.parse(body);
        } catch {
          result = body;
        }
        await record("mcp.response", {
          requestId: (request as { id?: unknown } | null)?.id,
          status: response.status,
          body: result,
        });
      }
      await sync();
      return response;
    } catch (error) {
      await record("mcp.error", { request, message: String(error) });
      throw error;
    }
  };
}
