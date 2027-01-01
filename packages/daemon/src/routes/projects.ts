import { existsSync } from "node:fs";
import { z } from "zod";
import { syncProject } from "../folders.js";
import { Hono } from "hono";
import {
  type Db,
  openFolder,
  createProject,
  createProjectSchema,
  listProjects,
  deleteProject,
  getProject,
  updateProjectSchema,
  updateProject,
} from "core";
import { validate } from "../validate.js";
import { join } from "node:path";
import { exportProject } from "../export.js";
import { ImportError, importProject } from "../import.js";
import { unsafeDirMessage, unsafeProjectDir } from "../projectFiles.js";
import { resolvePath } from "./fs.js";

function contentDisposition(fileName: string) {
  const ascii = fileName.replace(/[^\x20-\x7e]|["\\]/g, "_");

  return `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(fileName)}`;
}

export function projectRoutes(db: Db, workspaceDir: string) {
  return new Hono()
    .get("/", async (c) => c.json(await listProjects(db)))
    .get("/:id", async (c) => {
      const project = await getProject(db, c.req.param("id"));

      if (!project) {
        return c.json({ error: "project not found" }, 404);
      }

      return c.json(project, 200);
    })
    .get("/:id/export", async (c) => {
      const archive = await exportProject(db, c.req.param("id"), workspaceDir);

      if (!archive) {
        return c.json({ error: "project not found" }, 404);
      }

      return c.body(archive.stream, 200, {
        "content-type": "application/zip",
        "content-disposition": contentDisposition(archive.fileName),
        "cache-control": "no-store",
      });
    })
    .post(
      "/open",
      validate("json", z.object({ dir: z.string().trim().min(1) })),
      async (c) => {
        const dir = resolvePath(c.req.valid("json").dir);
        const unsafe = unsafeProjectDir(dir);
        if (unsafe) {
          return c.json({ error: unsafeDirMessage(dir, unsafe) }, 400);
        }
        try {
          const project = await openFolder(db, workspaceDir, dir);
          await syncProject(db, workspaceDir, project.id);
          return c.json(project, 200);
        } catch (error) {
          return c.json({ error: String(error) }, 409);
        }
      },
    )
    .post("/import", async (c) => {
      const name = c.req.query("name")?.trim() ?? "";
      const body = c.req.raw.body;

      if (!name || /[/\\]/.test(name) || name === "." || name === "..") {
        return c.json(
          { error: "folder name is required, without slashes" },
          400,
        );
      }

      if (!body) {
        return c.json({ error: "no .lemmata file was sent" }, 400);
      }

      try {
        const project = await importProject(db, body, {
          dir: join(resolvePath(c.req.query("parent")), name),
          workspaceDir,
        });

        await syncProject(db, workspaceDir, project.id);
        return c.json(project, 201);
      } catch (error) {
        if (error instanceof ImportError) {
          return c.json({ error: error.message }, 400);
        }

        throw error;
      }
    })
    .post("/", validate("json", createProjectSchema), async (c) => {
      const input = c.req.valid("json");
      const unsafe = input.dir ? unsafeProjectDir(input.dir) : null;

      if (unsafe) {
        return c.json({ error: unsafeDirMessage(input.dir!, unsafe) }, 400);
      }

      if (input.dir && existsSync(join(input.dir, "lemmata.json"))) {
        return c.json(
          { error: "This folder already contains a project. Use Open folder." },
          409,
        );
      }
      const project = await createProject(db, input);
      try {
        await syncProject(db, workspaceDir, project.id);
      } catch (error) {
        await deleteProject(db, project.id);
        return c.json({ error: String(error) }, 409);
      }

      return c.json(project, 201);
    })
    .patch("/:id", validate("json", updateProjectSchema), async (c) => {
      const input = c.req.valid("json");
      const unsafe =
        "dir" in input && typeof input.dir === "string"
          ? unsafeProjectDir(input.dir)
          : null;

      if (unsafe) {
        return c.json({ error: unsafeDirMessage(input.dir!, unsafe) }, 400);
      }

      if (
        "dir" in input &&
        input.dir !== (await getProject(db, c.req.param("id")))?.dir
      ) {
        return c.json(
          {
            error:
              "Move the complete project folder and open it from the workspace.",
          },
          409,
        );
      }
      const project = await updateProject(db, c.req.param("id"), input);

      return c.json(project, 200);
    })
    .delete("/:id", async (c) => {
      const project = await deleteProject(db, c.req.param("id"));

      if (!project) {
        return c.json({ error: "project not found" }, 404);
      }

      return c.json(project, 200);
    });
}
