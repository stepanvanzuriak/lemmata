import { rm } from "node:fs/promises";
import { Hono } from "hono";
import { z } from "zod";
import {
  type Db,
  type CanvasNode as CanvasNodeRow,
  EDGE_KINDS,
  NODE_CREATORS,
  EditConflict,
  GoalNodeError,
  BranchError,
  branchCanvas,
  ModuleNameError,
  NotFoundError,
  PackageError,
  addEdge,
  addNode,
  isoNow,
  createCanvas,
  deleteEdge,
  deleteNode,
  getCanvas,
  listCanvases,
  parsePayload,
  restoreMessages,
  updateNode,
  updateNodePositions,
  setNodeCollapsed,
} from "core";
import type { CanvasDetail, CanvasNode, NodeKind, Toolchain } from "shared";
import { ArxivError, type ArxivClient } from "../arxiv/arxiv.js";
import type { HexagonClient } from "../sources/hexagon.js";
import { fetchPaperSource, addPaper } from "../cards/paper.js";
import { addRepository, repinRepository } from "../cards/repository.js";
import type { GitHubClient } from "../sources/github.js";
import { SourceError } from "../sources/http.js";
import type { WebClient } from "../sources/papers.js";
import { userRouteProblem } from "../cards/humanRoutes.js";
import { loadDetail } from "../cards/load.js";
import { markStepDone } from "../cards/progress.js";
import { stubArchived } from "../cards/stub.js";
import { ToolRefusal, type RunContext } from "../cards/types.js";
import { validate } from "../validate.js";
import {
  cardRunsSettled,
  nodeFiguresDir,
  RUNNABLE_KINDS,
  runCardNode,
  stopCardRun,
} from "../runCard.js";

const NODE_KINDS = [
  "goal",
  "hypothesis",
  "route",
  "statement",
  "note",
  "memory",
  "arxiv",
  "repository",
  "literature",
  "python",
  "lean",
  "cpp",
  "canvas",
] as const satisfies readonly NodeKind[];

const payload = z.record(z.string(), z.unknown());

const createCanvasSchema = z.object({ title: z.string().optional() });

const addNodeSchema = z.object({
  kind: z.enum(NODE_KINDS),
  x: z.number().optional(),
  y: z.number().optional(),
  w: z.number().optional(),
  h: z.number().optional(),
  payload: payload.optional(),
  createdBy: z.enum(NODE_CREATORS).optional(),
});

const positionsSchema = z.object({
  nodes: z.array(
    z.object({
      id: z.string(),
      x: z.number(),
      y: z.number(),
      w: z.number().optional(),
      h: z.number().optional(),
    }),
  ),
});

const restoreSchema = z.object({
  ids: z.array(z.string()).optional(),
  by: z.string().optional(),
});

const addPaperSchema = z
  .object({
    id: z.string().min(1).optional(),
    /** The field's old name, from when only arXiv was supported. */
    arxivId: z.string().min(1).optional(),
    title: z.string().min(1).max(300).optional(),
    connectFrom: z.string().optional(),
  })
  .refine((v) => v.id ?? v.arxivId, { message: "id is required" });

const addRepositorySchema = z.object({
  url: z.string().min(1),
  ref: z.string().min(1).max(200).optional(),
  connectFrom: z.string().optional(),
});

const isSourceFailure = (error: unknown): error is Error =>
  error instanceof ToolRefusal ||
  error instanceof ArxivError ||
  error instanceof SourceError;

const addEdgeSchema = z.object({
  fromNode: z.string(),
  toNode: z.string(),
  kind: z.enum(EDGE_KINDS),
});

function toNode(row: CanvasNodeRow): CanvasNode {
  return {
    ...row,
    kind: row.kind as NodeKind,
    payload: parsePayload(row.payload) as CanvasNode["payload"],
  };
}

export function canvasRoutes(
  db: Db,
  {
    workspaceDir,
    toolchain,
    arxiv,
    hexagon,
    github,
    web,
  }: {
    workspaceDir: string;
    toolchain: Promise<Toolchain>;
    arxiv: ArxivClient;
    hexagon: HexagonClient;
    github: GitHubClient;
    web: WebClient;
  },
) {
  const canvasExists = async (id: string) =>
    Boolean(await db.query.canvas.findFirst({ where: { id } }));

  const byUser = (canvasId: string): RunContext => ({
    canvasId,
    author: { role: "assistant" },
  });

  return new Hono()
    .get("/canvases", async (c) => {
      const projectId = c.req.query("projectId");

      if (!projectId) {
        return c.json({ error: "projectId is required" }, 400);
      }

      return c.json(await listCanvases(db, projectId), 200);
    })
    .get("/canvases/:id", async (c) => {
      const detail = await getCanvas(db, c.req.param("id"));

      if (!detail) {
        return c.json({ error: "canvas not found" }, 404);
      }

      return c.json<CanvasDetail>(
        {
          ...detail,
          nodes: detail.nodes.map((row) => stubArchived(toNode(row))),
        },
        200,
      );
    })
    .post(
      "/projects/:id/canvases",
      validate("json", createCanvasSchema),
      async (c) => {
        try {
          const canvas = await createCanvas(
            db,
            c.req.param("id"),
            c.req.valid("json").title,
          );

          return c.json(canvas, 201);
        } catch (error) {
          if (error instanceof NotFoundError) {
            return c.json({ error: "project not found" }, 404);
          }
          throw error;
        }
      },
    )
    .post("/canvases/:id/nodes", validate("json", addNodeSchema), async (c) => {
      const canvasId = c.req.param("id");

      if (!(await canvasExists(canvasId))) {
        return c.json({ error: "canvas not found" }, 404);
      }

      try {
        const input = c.req.valid("json");

        if (
          input.kind === "route" &&
          input.payload?.assignee === "human" &&
          (input.payload.status ?? "open") !== "open"
        ) {
          return c.json({ error: "A human route starts open." }, 409);
        }
        const node = await addNode(db, { ...input, canvasId });

        return c.json(toNode(node), 201);
      } catch (error) {
        if (error instanceof ModuleNameError) {
          return c.json({ error: error.message }, 409);
        }
        if (error instanceof PackageError) {
          return c.json({ error: error.message }, 400);
        }
        throw error;
      }
    })
    .post(
      "/canvases/:id/papers",
      validate("json", addPaperSchema),
      async (c) => {
        const canvasId = c.req.param("id");

        if (!(await canvasExists(canvasId))) {
          return c.json({ error: "canvas not found" }, 404);
        }

        const { id, arxivId, title, connectFrom } = c.req.valid("json");

        try {
          const node = await addPaper(
            db,
            { arxiv, hexagon, github, web },
            workspaceDir,
            byUser(canvasId),
            { id: (id ?? arxivId)!, title, connectFrom, by: "user" },
          );

          return c.json(node, 201);
        } catch (error) {
          if (isSourceFailure(error)) {
            return c.json({ error: error.message }, 400);
          }
          throw error;
        }
      },
    )
    .post(
      "/canvases/:id/repositories",
      validate("json", addRepositorySchema),
      async (c) => {
        const canvasId = c.req.param("id");

        if (!(await canvasExists(canvasId))) {
          return c.json({ error: "canvas not found" }, 404);
        }

        try {
          const { card } = await addRepository(
            db,
            github,
            workspaceDir,
            byUser(canvasId),
            { ...c.req.valid("json"), by: "user" },
          );

          return c.json(card, 201);
        } catch (error) {
          if (isSourceFailure(error)) {
            return c.json({ error: error.message }, 400);
          }
          throw error;
        }
      },
    )
    .patch(
      "/canvases/:id/nodes",
      validate("json", positionsSchema),
      async (c) => {
        const canvasId = c.req.param("id");

        if (!(await canvasExists(canvasId))) {
          return c.json({ error: "canvas not found" }, 404);
        }

        await updateNodePositions(db, canvasId, c.req.valid("json").nodes);

        return c.json({ ok: true }, 200);
      },
    )
    .post(
      "/canvases/:id/restore",
      validate("json", restoreSchema),
      async (c) => {
        const detail = await getCanvas(db, c.req.param("id"));

        if (!detail) {
          return c.json({ error: "canvas not found" }, 404);
        }

        const { ids, by } = c.req.valid("json");
        const wanted = ids && new Set(ids);
        const restored: CanvasNode[] = [];

        for (const row of detail.nodes) {
          const archived = parsePayload(row.payload).archived as
            { by?: string } | null | undefined;

          if (
            !archived ||
            (wanted && !wanted.has(row.id)) ||
            (by && archived.by !== by)
          ) {
            continue;
          }

          const node = await updateNode(db, row.id, { archived: null });
          restored.push(toNode(node!));
        }

        const messages = ids
          ? 0
          : await restoreMessages(db, detail.canvas.id, by);

        return c.json({ restored, messages }, 200);
      },
    )
    .get("/nodes/:id", async (c) => {
      const node = await db.query.canvasNode.findFirst({
        where: { id: c.req.param("id") },
      });

      if (!node) {
        return c.json({ error: "node not found" }, 404);
      }
      return c.json(toNode(node), 200);
    })
    .post("/nodes/:id/archive", async (c) => {
      const node = await db.query.canvasNode.findFirst({
        where: { id: c.req.param("id") },
      });

      if (!node) {
        return c.json({ error: "node not found" }, 404);
      }
      if (node.kind === "goal") {
        return c.json({ error: "the goal node cannot be archived" }, 409);
      }
      if (parsePayload(node.payload).archived) {
        return c.json(toNode(node), 200);
      }

      const archived = await updateNode(db, node.id, {
        archived: { at: isoNow() },
      });
      return c.json(toNode(archived!), 200);
    })
    .patch(
      "/nodes/:id/collapsed",
      validate("json", z.object({ collapsed: z.boolean() })),
      async (c) => {
        const node = await setNodeCollapsed(
          db,
          c.req.param("id"),
          c.req.valid("json").collapsed,
        );
        if (!node) {
          return c.json({ error: "node not found" }, 404);
        }
        return c.json(toNode(node), 200);
      },
    )
    .post(
      "/nodes/:id/progress/done",
      validate(
        "json",
        z.object({
          step: z.string().trim().min(1).max(600),
          done: z.boolean(),
        }),
      ),
      async (c) => {
        const { step, done } = c.req.valid("json");
        try {
          const node = await markStepDone(db, c.req.param("id"), step, done);
          if (!node) {
            return c.json({ error: "node not found" }, 404);
          }
          return c.json(node, 200);
        } catch (error) {
          if (error instanceof ToolRefusal) {
            return c.json({ error: error.message }, 400);
          }
          throw error;
        }
      },
    )
    .patch("/nodes/:id", validate("json", payload), async (c) => {
      const row = await db.query.canvasNode.findFirst({
        where: { id: c.req.param("id") },
      });

      if (row?.kind === "route") {
        const problem = userRouteProblem(
          toNode(row),
          c.req.valid("json"),
          await loadDetail(db, row.canvasId),
        );
        if (problem) {
          return c.json({ error: problem }, 409);
        }
      }
      let node;
      try {
        const version = c.req.header("If-Match")?.replace(/^"|"$/g, "");
        node = await updateNode(
          db,
          c.req.param("id"),
          c.req.valid("json"),
          version,
        );
      } catch (error) {
        if (error instanceof EditConflict) {
          return c.json({ error: error.message }, 409);
        }
        if (error instanceof ModuleNameError) {
          return c.json({ error: error.message }, 409);
        }
        if (error instanceof PackageError) {
          return c.json({ error: error.message }, 400);
        }
        throw error;
      }

      if (!node) {
        return c.json({ error: "node not found" }, 404);
      }

      return c.json(toNode(node), 200);
    })
    .post("/nodes/:id/branch", async (c) => {
      try {
        const { canvas, moved } = await branchCanvas(db, c.req.param("id"));

        return c.json({ canvas, moved }, 201);
      } catch (error) {
        if (error instanceof NotFoundError) {
          return c.json({ error: "node not found" }, 404);
        }
        if (error instanceof BranchError) {
          return c.json({ error: error.message }, 400);
        }
        throw error;
      }
    })
    .post("/nodes/:id/run", async (c) => {
      const node = await db.query.canvasNode.findFirst({
        where: { id: c.req.param("id") },
      });

      if (!node) {
        return c.json({ error: "node not found" }, 404);
      }
      if (!RUNNABLE_KINDS.has(node.kind)) {
        return c.json({ error: `${node.kind} cards cannot be run` }, 400);
      }

      const updated = await runCardNode(db, node, {
        workspaceDir,
        toolchain,
        isolated: false,
      });

      if (!updated) {
        return c.json({ error: "Card removed during execution" }, 404);
      }
      return c.json(toNode(updated), 200);
    })
    .post("/nodes/:id/stop", async (c) => {
      const id = c.req.param("id");
      const node = await db.query.canvasNode.findFirst({ where: { id } });

      if (!node) {
        return c.json({ error: "node not found" }, 404);
      }

      const stopped = stopCardRun(id);

      await cardRunsSettled(id);
      return c.json({ stopped }, 200);
    })
    .post("/nodes/:id/source", async (c) => {
      const node = await db.query.canvasNode.findFirst({
        where: { id: c.req.param("id") },
      });

      if (!node) {
        return c.json({ error: "node not found" }, 404);
      }
      if (node.kind !== "arxiv" && node.kind !== "repository") {
        return c.json({ error: `${node.kind} cards have no source` }, 400);
      }

      try {
        if (node.kind === "repository") {
          return c.json(
            await repinRepository(db, github, workspaceDir, toNode(node)),
            200,
          );
        }

        const { card } = await fetchPaperSource(
          db,
          { arxiv, hexagon, github, web },
          workspaceDir,
          byUser(node.canvasId),
          node.id,
          { refresh: true },
        );

        return c.json(card, 200);
      } catch (error) {
        if (isSourceFailure(error)) {
          return c.json({ error: error.message }, 502);
        }
        throw error;
      }
    })
    .delete("/nodes/:id", async (c) => {
      try {
        const figures = await nodeFiguresDir(
          db,
          workspaceDir,
          c.req.param("id"),
        );
        const node = await deleteNode(db, c.req.param("id"));

        if (!node) {
          return c.json({ error: "node not found" }, 404);
        }

        if (figures) {
          await rm(figures, { recursive: true, force: true });
        }

        return c.json(toNode(node), 200);
      } catch (error) {
        if (error instanceof GoalNodeError) {
          return c.json({ error: "the goal node cannot be deleted" }, 409);
        }
        throw error;
      }
    })
    .post("/canvases/:id/edges", validate("json", addEdgeSchema), async (c) => {
      const canvasId = c.req.param("id");
      const detail = await getCanvas(db, canvasId);

      if (!detail) {
        return c.json({ error: "canvas not found" }, 404);
      }

      const { fromNode, toNode: to } = c.req.valid("json");
      const ids = new Set(detail.nodes.map((n) => n.id));

      if (!ids.has(fromNode) || !ids.has(to)) {
        return c.json({ error: "node not found" }, 404);
      }

      const edge = await addEdge(db, { ...c.req.valid("json"), canvasId });

      return c.json(edge, 201);
    })
    .delete("/edges/:id", async (c) => {
      const edge = await deleteEdge(db, c.req.param("id"));

      if (!edge) {
        return c.json({ error: "edge not found" }, 404);
      }

      return c.json(edge, 200);
    });
}
