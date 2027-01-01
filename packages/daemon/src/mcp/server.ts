import { syncCanvas } from "../folders.js";
import {
  createMcpHandler,
  isLegacyRequest,
  McpServer,
  WebStandardStreamableHTTPServerTransport,
} from "@modelcontextprotocol/server";
import type { Handler } from "hono";
import { VERSION } from "shared/version";
import { addAttemptEvent } from "core";
import { instructionsFor } from "./instructions.js";
import { lookupRun } from "./registry.js";
import { registerTools, type ToolDeps } from "./tools/index.js";

const MAX_REQUEST_BYTES = 32 * 1024 * 1024;

async function respond(request: Request, createServer: () => McpServer) {
  if (
    await isLegacyRequest(request, undefined, {
      maxRequestBodySize: MAX_REQUEST_BYTES,
    })
  ) {
    const transport = new WebStandardStreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
      enableJsonResponse: true,
      maxRequestBodySize: MAX_REQUEST_BYTES,
    });
    await createServer().connect(transport);
    return transport.handleRequest(request);
  }
  return createMcpHandler(createServer, {
    legacy: "reject",
    maxRequestBodySize: MAX_REQUEST_BYTES,
  }).fetch(request);
}

export function mcpHandler(deps: ToolDeps): Handler {
  return async (c) => {
    const secret = c.req.header("authorization")?.match(/^Bearer (.+)$/)?.[1];
    const run = secret ? lookupRun(secret) : undefined;

    if (!run) {
      return c.json({ error: "unknown run" }, 401);
    }

    const sync = () => syncCanvas(deps.db, deps.workspaceDir, run.canvasId);
    await sync();
    const createServer = () => {
      const server = new McpServer(
        { name: "lemmata", version: VERSION },
        {
          instructions: instructionsFor(run.author),
          capabilities: { tools: { listChanged: false } },
        },
      );
      registerTools(server, run, deps);
      return server;
    };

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
      const response = await respond(c.req.raw, createServer);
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
