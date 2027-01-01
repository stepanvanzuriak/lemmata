import type { PaperPayload } from "shared";
import { z } from "zod";
import {
  citationOf,
  fetchPaperSource,
  isHexagon,
  providerOf,
} from "../../cards/paper.js";
import {
  contentsOf,
  matchesOf,
  MAX_MATCHES,
  sectionOf,
} from "../../cards/readPaper.js";
import { HEXAGON_NOTE } from "../../sources/hexagon.js";
import { cardRef, guard, type RegisterTool } from "./shared.js";

export const registerReadPaper: RegisterTool = (
  server,
  { db, run, arxiv, hexagon, github, web, workspaceDir },
) => {
  server.registerTool(
    "read_paper",
    {
      description: [
        "Read a paper card's full text one part at a time: the LaTeX source for arXiv, most Hexagon papers and LaTeX links, the extracted text for PDFs. The first call fetches and caches it.",
        "With neither section nor query: the abstract and the list of sections. section: an index or part of a title from that list; returns that part, clipped at about 6000 characters. query: literal text to find (case-insensitive); returns up to max passages (default and most 5) with their surroundings, which is the way to locate one step or theorem.",
        "Cite it as the result says (arXiv:<id>, hexagon:<id> or its link); an arXiv source can differ from the published version, and PDF text loses some formula layout.",
      ].join(" "),
      inputSchema: {
        card: cardRef,
        section: z.string().min(1).optional(),
        query: z.string().min(1).optional(),
        max: z.number().int().min(1).max(MAX_MATCHES).optional(),
      },
    },
    ({ card, section, query, max }) =>
      guard(async () => {
        const { card: paperCard, paper } = await fetchPaperSource(
          db,
          { arxiv, hexagon, github, web },
          workspaceDir,
          run,
          card,
        );
        const p = paperCard.payload as Partial<PaperPayload>;

        const withNote = (body: string) =>
          isHexagon(paperCard) ? `${HEXAGON_NOTE}\n\n${body}` : body;

        if (section) {
          return withNote(sectionOf(paper, section));
        }
        if (query) {
          return withNote(matchesOf(paper, query, max ?? MAX_MATCHES));
        }
        return withNote(
          [
            `Cite as ${citationOf(p)}${providerOf(p) === "github" && p.commit ? ` (commit ${p.commit.slice(0, 7)})` : ""}.`,
            contentsOf(paper, p.abstract),
          ].join("\n\n"),
        );
      }),
  );
};
