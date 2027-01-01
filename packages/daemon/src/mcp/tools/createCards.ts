import { TASK_TYPES } from "shared";
import { z } from "zod";
import {
  CREATABLE_KINDS,
  createCards,
  MAX_NEW_CARDS,
} from "../../cards/apply.js";
import { fieldsOf } from "../../cards/types.js";
import {
  AGENT_EDGE_KINDS,
  cardFields,
  guard,
  type RegisterTool,
} from "./shared.js";

const newCard = z.object({
  kind: z.enum(CREATABLE_KINDS),
  ...cardFields,
  assignee: z
    .enum(["ai", "human"])
    .optional()
    .describe(
      "Routes: who carries it out; default ai. human only when the user asked for one",
    ),
  taskType: z
    .enum(TASK_TYPES)
    .optional()
    .describe("Human routes: what the user does"),
  criteria: z
    .string()
    .optional()
    .describe("Human routes, required: what a complete answer must show"),
  resources: z
    .array(z.string().trim().min(1).max(300))
    .max(8)
    .optional()
    .describe(
      "Human routes: where to look (card labels, arXiv ids, book sections, search terms). Pointers, never the answer.",
    ),
  connectFrom: z
    .string()
    .optional()
    .describe(
      "Parent card, also one created earlier in this call; default: the run's target or the goal",
    ),
  edgeKind: z
    .enum(AGENT_EDGE_KINDS)
    .optional()
    .describe(
      "Default tested-by for code cards, else depends-on; refuted-by for evidence against the parent",
    ),
});

export const registerCreateCards: RegisterTool = (server, { db, run }) => {
  server.registerTool(
    "create_cards",
    {
      description: [
        `Add up to ${MAX_NEW_CARDS} cards; returns their ids. Give each a title and text (short, shown on the card) or markdown (full body). Positions are chosen for you.`,
        "Kinds: statement (lemma, claim, definition, proof), hypothesis (approach or conjecture to check), route (one concrete way to settle the hypothesis named in connectFrom), python, lean (main theorem first), cpp (heavy computation), note (remark or question for the user), memory (dead end or fact worth keeping). Hypotheses and routes start open and get their labels automatically.",
        "To save a check you are trying, pass addCard to check_python, check_lean or check_cpp instead, so it does not run twice.",
        "If any card is invalid, such as bad LaTeX, none are saved: fix the field it names and retry.",
      ].join(" "),
      inputSchema: { cards: z.array(newCard).min(1).max(MAX_NEW_CARDS) },
    },
    ({ cards }) =>
      guard(async () => {
        const notices: string[] = [];
        const created = await createCards(db, run, cards, notices);
        return [
          ...created.map(
            (c) =>
              `Created ${c.kind} [${c.id}]${fieldsOf(c).label ? ` ${fieldsOf(c).label}` : ""} "${fieldsOf(c).title}"`,
          ),
          ...notices,
        ].join("\n");
      }),
  );
};
