import { z } from "zod";
import { addPaper, citationOf, isHexagon } from "../../cards/paper.js";
import { fieldsOf } from "../../cards/types.js";
import type { PaperPayload } from "shared";
import { HEXAGON_NOTE } from "../../sources/hexagon.js";
import { guard, type RegisterTool } from "./shared.js";

export const registerAddPaper: RegisterTool = (
  server,
  { db, run, arxiv, hexagon, github, web, workspaceDir },
) => {
  server.registerTool(
    "add_paper",
    {
      description: [
        "Put a paper on the canvas as a card, so its full text can be read with read_paper. Returns the card id; adding the same paper again returns the existing card.",
        "id: an arXiv or hexagon: id (as returned by search_literature, prefix included), an arXiv or Hexagon link, or an arXiv: citation; or a link to a PDF or LaTeX file anywhere on the web, or a .tex/.pdf file on GitHub (pinned to the commit it resolves to). The source is detected from the link. A link to a web page about the paper is refused: give the PDF or LaTeX file. For a repository of code or formal proofs use add_repository instead.",
        "title: only when the paper's own title cannot be read from the file. connectFrom: the card it supports (default: the run's target or the goal).",
      ].join(" "),
      inputSchema: {
        id: z
          .string()
          .min(1)
          .describe("arXiv or hexagon: id, or a link to the paper"),
        title: z.string().min(1).max(300).optional(),
        connectFrom: z.string().optional(),
      },
    },
    (input) =>
      guard(async () => {
        const card = await addPaper(
          db,
          { arxiv, hexagon, github, web },
          workspaceDir,
          run,
          input,
        );
        const cite = citationOf(card.payload as Partial<PaperPayload>);

        return `Paper [${card.id}] "${fieldsOf(card).title}" (${cite}) is on the canvas. Call read_paper with it to read it.${isHexagon(card) ? ` ${HEXAGON_NOTE}` : ""}`;
      }),
  );
};
