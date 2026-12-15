import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { zipSync } from "fflate";
import { Hono } from "hono";
import {
  finalFile,
  isFinished,
  listPreprints,
  preprintDir,
} from "../preprint/store.js";

const ID = /^[0-9A-Za-z_-]+$/;

/** The .tex alone, or a zip of it with the figures it includes. */
async function texDownload(dir: string) {
  const tex = new Uint8Array(await readFile(finalFile(dir, "tex")));
  const entries = await readdir(join(dir, "figures"), {
    recursive: true,
    withFileTypes: true,
  }).catch(() => []);
  const figures = entries.filter((entry) => entry.isFile());

  if (figures.length === 0) {
    return { bytes: tex, type: "application/x-tex" };
  }

  const files: Record<string, Uint8Array> = { "preprint.tex": tex };
  for (const { parentPath, name } of figures) {
    const path = join(parentPath, name);
    files[path.slice(dir.length + 1).replaceAll("\\", "/")] = new Uint8Array(
      await readFile(path),
    );
  }
  return { bytes: zipSync(files), type: "application/zip" };
}

export function preprintRoutes(workspaceDir: string) {
  return new Hono()
    .get("/canvases/:id/preprints", async (c) =>
      c.json(await listPreprints(workspaceDir, c.req.param("id"))),
    )
    .get("/canvases/:id/preprints/:preprint/:format{tex|html}", async (c) => {
      const { id, preprint, format } = c.req.param();

      if (!ID.test(id) || !ID.test(preprint)) {
        return c.json({ error: "bad preprint id" }, 400);
      }
      const dir = preprintDir(workspaceDir, id, preprint);

      if (!(await isFinished(dir))) {
        return c.json({ error: "preprint not found" }, 404);
      }
      const { bytes, type } =
        format === "tex"
          ? await texDownload(dir)
          : {
              bytes: new Uint8Array(await readFile(finalFile(dir, "html"))),
              type: "text/html; charset=utf-8",
            };

      return c.body(new Uint8Array(bytes), 200, {
        "content-type": type,
        "content-disposition": "attachment",
        "cache-control": "no-cache",
      });
    });
}
