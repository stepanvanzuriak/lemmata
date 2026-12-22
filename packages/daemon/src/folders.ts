import { syncFolder, type Db } from "core";
import type { MiddlewareHandler } from "hono";
import { projectFolder } from "./runCard.js";

export async function syncProject(db: Db, workspace: string, key: string) {
  await syncFolder(db, workspace, key, await projectFolder(db, key, workspace));
}
export async function syncCanvas(db: Db, workspace: string, id: string) {
  const canvas = await db.query.canvas.findFirst({ where: { id } });
  if (canvas) {
    await syncProject(db, workspace, canvas.projectId);
  }
}
export function folderMiddleware(db: Db, workspace: string): MiddlewareHandler {
  return async (c, next) => {
    const [, , resource, id] = c.req.path.split("/");
    let project: string | undefined;
    if (resource === "projects" && id && id !== "import" && id !== "open") {
      project = id;
    } else if (resource === "canvases" && !id) {
      project = c.req.query("projectId");
    } else if (id && ["canvases", "nodes", "edges"].includes(resource!)) {
      const canvasId =
        resource === "nodes"
          ? (await db.query.canvasNode.findFirst({ where: { id } }))?.canvasId
          : resource === "edges"
            ? (await db.query.canvasEdge.findFirst({ where: { id } }))?.canvasId
            : id;
      if (canvasId) {
        project = (await db.query.canvas.findFirst({ where: { id: canvasId } }))
          ?.projectId;
      }
    }
    if (
      !project ||
      !(await db.query.project.findFirst({ where: { id: project } }))
    ) {
      return next();
    }
    const sync = async () => {
      try {
        await syncProject(db, workspace, project);
        return true;
      } catch (error) {
        c.res = c.json({ error: String(error) }, 409);
        return false;
      }
    };
    if (!(await sync())) {
      return;
    }
    await next();
    if (c.req.method !== "GET" && c.res.ok) {
      await sync();
    }
  };
}
