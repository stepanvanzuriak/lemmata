import { citePaperId, type Paper } from "shared";
import { z } from "zod";
import { MAX_RESULTS } from "../../arxiv/constants.js";
import { isRawQuery } from "../../arxiv/query.js";
import { HEXAGON_NOTE } from "../../sources/hexagon.js";
import { guard, type RegisterTool } from "./shared.js";

const ABSTRACT_CHARS = 700;

function describePaper(paper: Paper) {
  const authors = `${paper.authors.slice(0, 4).join(", ")}${paper.authors.length > 4 ? " et al." : ""}`;
  const abstract =
    paper.abstract.length > ABSTRACT_CHARS
      ? `${paper.abstract.slice(0, ABSTRACT_CHARS)}...`
      : paper.abstract;

  return `- ${citePaperId(paper.id)} "${paper.title}" — ${authors} (${paper.published})\n  ${abstract}`;
}

const SOURCES = ["arxiv", "hexagon"] as const;
type Source = (typeof SOURCES)[number];

const NAMES: Record<Source, string> = { arxiv: "arXiv", hexagon: "Hexagon" };

const messageOf = (error: unknown) =>
  error instanceof Error ? error.message : String(error);

export const registerSearchLiterature: RegisterTool = (
  server,
  { run, arxiv, hexagon },
) => {
  server.registerTool(
    "search_literature",
    {
      description: [
        `Search arXiv and Hexagon (hexagonmath.org); returns up to ${MAX_RESULTS} papers from each (id, title, authors, date, abstract), best matches first.`,
        'Plain words are all required; quote phrases ("rich lines"). arXiv syntax also works, but then only arXiv is searched: ti:, abs:, au:, cat:math.CO, AND, OR, ANDNOT.',
        HEXAGON_NOTE,
        "Requests are spaced a few seconds apart, so prefer a few precise queries.",
      ].join(" "),
      inputSchema: {
        query: z.string().min(1),
        max: z
          .number()
          .int()
          .min(1)
          .max(MAX_RESULTS)
          .optional()
          .describe("Papers per source, default 10"),
        source: z
          .enum(SOURCES)
          .optional()
          .describe("Search only this one; default both"),
      },
    },
    ({ query, max, source }) =>
      guard(async () => {
        const clients = { arxiv, hexagon };
        const wanted = source
          ? [source]
          : SOURCES.filter((s) => s === "arxiv" || !isRawQuery(query));
        const answers = await Promise.allSettled(
          wanted.map((s) => clients[s].search(query, max ?? 10)),
        );

        if (answers.every((a) => a.status === "rejected")) {
          throw new Error(answers.map((a) => messageOf(a.reason)).join(" "));
        }
        run.papers ??= new Map();

        const parts = answers.map((answer, i) => {
          const name = NAMES[wanted[i]!];

          if (answer.status === "rejected") {
            return `${name} could not be searched: ${messageOf(answer.reason)} The search is incomplete.`;
          }

          const papers = answer.value;

          for (const paper of papers) {
            run.papers!.set(paper.id, paper);
          }
          if (papers.length === 0) {
            return `No ${name} papers match "${query}". Try fewer or broader words.`;
          }
          return [
            `${papers.length} ${name} papers for "${query}":`,
            ...(wanted[i] === "hexagon" ? [HEXAGON_NOTE] : []),
            ...papers.map(describePaper),
          ].join("\n");
        });

        return parts.join("\n\n");
      }),
  );
};
