import { z } from "zod";
import { PAGE_CHARS } from "../../cards/describe.js";
import { ToolRefusal } from "../../cards/types.js";
import { finishPreprint } from "../../preprint/finish.js";
import { projectFolder } from "../../runCard.js";
import {
  PREPRINT_FORMATS,
  preprintDir,
  readDraft,
  writeDraft,
} from "../../preprint/store.js";
import { guard, type RegisterTool } from "./shared.js";

const format = z
  .enum(PREPRINT_FORMATS)
  .describe("tex: the whole LaTeX document. html: the content of <body>");

export const registerPreprint: RegisterTool = (
  server,
  { db, run, detail, workspaceDir },
) => {
  const dir = () => {
    if (run.author.role !== "export" || !run.requestId) {
      throw new ToolRefusal("Only an export run writes a preprint.");
    }
    return preprintDir(workspaceDir, run.canvasId, run.requestId);
  };

  server.registerTool(
    "write_preprint",
    {
      description:
        "Write one file of the preprint. Write long files in parts of up to about 15,000 chars: the first call without append starts the file, later calls with append add to its end. There is no limit on the total length.",
      inputSchema: {
        format,
        content: z.string().min(1),
        append: z.boolean().default(false),
      },
    },
    ({ format, content, append }) =>
      guard(async () => {
        const before = append ? await readDraft(dir(), format) : "";
        const next =
          before && !before.endsWith("\n")
            ? `${before}\n${content}`
            : `${before}${content}`;

        await writeDraft(dir(), format, next);
        return `The ${format} file now has ${next.length} chars.`;
      }),
  );

  server.registerTool(
    "edit_preprint",
    {
      description:
        "Replace one exact passage in a file of the preprint. The old text must occur exactly once.",
      inputSchema: {
        format,
        oldText: z.string().min(1),
        newText: z.string(),
      },
    },
    ({ format, oldText, newText }) =>
      guard(async () => {
        const parts = (await readDraft(dir(), format)).split(oldText);

        if (parts.length !== 2) {
          throw new ToolRefusal(
            `The old text occurs ${parts.length - 1} times in the ${format} file; it must occur exactly once.`,
          );
        }
        const next = parts.join(newText);
        await writeDraft(dir(), format, next);
        return `Edited. The ${format} file now has ${next.length} chars.`;
      }),
  );

  server.registerTool(
    "read_preprint",
    {
      description: `Read back a file of the preprint, ${PAGE_CHARS} chars at a time from offset.`,
      inputSchema: { format, offset: z.number().int().min(0).default(0) },
    },
    ({ format, offset }) =>
      guard(async () => {
        const content = await readDraft(dir(), format);
        const end = Math.min(offset + PAGE_CHARS, content.length);

        return `${format}, chars ${offset}-${end} of ${content.length}:\n${content.slice(offset, end)}`;
      }),
  );

  server.registerTool(
    "finish_preprint",
    {
      description:
        "Check both files and publish them to the user as downloads. Refuses, with a list of what to fix, while a card is unread or unaccounted for, the LaTeX has structural errors, math does not render, or the two files differ in labels or references.",
      inputSchema: {},
    },
    () =>
      guard(async () => {
        const current = await detail();

        return finishPreprint({
          dir: dir(),
          detail: current,
          run,
          root: await projectFolder(db, current.canvas.projectId, workspaceDir),
        });
      }),
  );
};
