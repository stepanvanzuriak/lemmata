import { createHash } from "node:crypto";
import { z } from "zod";
import {
  describeOne,
  describePage,
  PAGED_FIELDS,
} from "../../cards/describe.js";
import { fieldsOf } from "../../cards/types.js";
import { cardRef, guard, type RegisterTool } from "./shared.js";

const digest = (text: string) =>
  createHash("sha256").update(text).digest("base64url");

export const registerGetCard: RegisterTool = (server, { run, find }) => {
  server.registerTool(
    "get_card",
    {
      description:
        "Read one card: body, code, last run output, links. Fields over 20,000 chars are cut; pass field and offset to page through one (field output is the last run's raw output). A long module card shows its preamble and an outline; read its declarations with get_module_declaration. Reading a card again in the same run, unchanged, returns a short notice; pass refresh to get the text anyway.",
      inputSchema: {
        id: cardRef,
        field: z
          .enum(PAGED_FIELDS)
          .optional()
          .describe("Read only this field, from offset, one page at a time"),
        offset: z.number().int().min(0).default(0),
        refresh: z
          .boolean()
          .default(false)
          .describe(
            "Return the text even if it is unchanged since you last read it in this run",
          ),
      },
    },
    ({ id, field, offset, refresh }) =>
      guard(async () => {
        const { card, current } = await find(id);
        const text = field
          ? describePage(card, field, offset)
          : describeOne(card, current, run.author);
        const key = `${card.id}|${field ?? ""}|${field ? offset : ""}`;
        const hash = digest(text);

        run.reads ??= new Map();
        const repeat = run.reads.get(key) === hash;
        run.reads.set(key, hash);

        if (repeat && !refresh) {
          const { label, title } = fieldsOf(card);
          return `[${card.id}]${label ? ` ${label}` : ""} "${title ?? ""}"${field ? ` ${field} from offset ${offset}` : ""} is unchanged since you read it earlier in this run (${text.length} chars). Use what you read then; pass refresh: true only if it is no longer in your context.`;
        }
        return text;
      }),
  );
};
