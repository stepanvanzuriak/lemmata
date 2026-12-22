import { z } from "zod";
import { updateCard } from "../../cards/apply.js";
import { archiveFailedRouteChecks } from "../../cards/archive.js";
import { settleNudge } from "../../cards/goal.js";
import { findCard } from "../../cards/find.js";
import { replaceSection } from "../../cards/sections.js";
import { fieldsOf, isArchived, ToolRefusal } from "../../cards/types.js";
import { cardFields, cardRef, guard, type RegisterTool } from "./shared.js";

export const registerUpdateCard: RegisterTool = (
  server,
  { db, run, detail },
) => {
  server.registerTool(
    "update_card",
    {
      description:
        "Change some fields of a card; fields you leave out stay. Prefer this over adding a note when a card is out of date. status: open/supported/refuted for hypotheses, open/worked/failed for routes, open/proved/disproved for the goal, worked/needs-work for a submitted human route (Referee only, with a review). Changing source or packages clears the last run.",
      inputSchema: {
        id: cardRef,
        ...cardFields,
        status: z.string().optional(),
        review: z
          .string()
          .optional()
          .describe(
            "Referee, submitted human routes only: the verdict in a few sentences, set together with the status",
          ),
        section: z
          .object({
            heading: z.string().trim().min(1).max(120),
            content: z.string(),
          })
          .optional()
          .describe(
            "Replace the body under one markdown heading, up to the next heading of the same level, and keep the rest; a missing section is appended. Not together with markdown. Record results and remaining steps with update_progress, not here.",
          ),
      },
    },
    ({ id, section, ...fields }) =>
      guard(async () => {
        const before = await detail();
        const found = findCard(before, id);
        const wasArchived = Boolean(found && isArchived(found));

        if (section) {
          if (fields.markdown !== undefined) {
            throw new ToolRefusal("Pass either markdown or section, not both.");
          }
          if (!found) {
            throw new ToolRefusal(
              `No card matches "${id}". Use an id, "goal", a label like H2, or an exact title.`,
            );
          }
          fields.markdown = replaceSection(
            fieldsOf(found).markdown ?? "",
            section.heading,
            section.content,
          );
        }
        const card = await updateCard(db, run, id, fields);
        const dropped =
          card.kind === "route" && fields.status === "failed"
            ? await archiveFailedRouteChecks(db, run, card)
            : [];
        const nudge = settleNudge(await detail());

        return [
          `Updated [${card.id}] "${fieldsOf(card).title}".`,
          wasArchived &&
            "It was archived (hidden from the canvas); it is restored and visible again.",
          dropped.length > 0 &&
            `Archived ${dropped.length} check${dropped.length > 1 ? "s" : ""} that only this route needed and that never passed: ${dropped.map((c) => `"${fieldsOf(c).title}"`).join(", ")}. A claim worth keeping beyond this route belongs in a hypothesis.`,
          nudge,
        ]
          .filter(Boolean)
          .join("\n");
      }),
  );
};
