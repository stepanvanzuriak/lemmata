import type { CanvasDetail } from "shared";
import { expect, it } from "vitest";
import { coveredIds, preprintCards } from "../preprint/coverage.js";
import { htmlIssues, renderHtml } from "../preprint/html.js";
import { texIssues } from "../preprint/tex.js";

const id = (n: number) =>
  `01M9Q5KZST9KM7BSVQM01YWP${String(n).padStart(2, "0")}`;

it("requires shown cards, linked ones first, and archived cards they cite", () => {
  const node = (n: number, kind: string, payload: object) => ({
    id: id(n),
    kind,
    payload,
  });
  const archived = { at: "x" };
  const detail = {
    nodes: [
      node(1, "note", { title: "Loose" }),
      node(2, "lean", { title: "Linked", markdown: `See ${id(5)}.` }),
      node(3, "goal", { title: "Goal" }),
      node(4, "note", { title: "Old", archived }),
      node(5, "note", { title: "Old but cited", archived }),
      node(6, "memory", { title: "Memory" }),
    ],
    edges: [{ fromNode: id(3), toNode: id(2) }],
  } as unknown as CanvasDetail;

  expect(preprintCards(detail).map((n) => n.id)).toEqual([3, 2, 1, 5].map(id));
  expect([...coveredIds(`% cards: ${id(1)}, ${id(2)}\nText ${id(3)}`)]).toEqual(
    [id(1), id(2)],
  );
});

it("finds structural LaTeX mistakes and ignores comments and listings", () => {
  const doc = (body: string) =>
    `\\documentclass{article}\\title{T}\\begin{document}\\begin{abstract}A\\end{abstract}${body}\\end{document}`;

  expect(
    texIssues(
      doc("50\\% {ok} \\$5 % { $\n\\begin{verbatim}\n{ $ ∀\n\\end{verbatim}"),
    ),
  ).toEqual([]);
  expect(texIssues(doc("\\begin{proof}"))[0]).toContain("\\end{document}");
  expect(texIssues(doc("{ $x ∀ \\ref{a}"))).toEqual([
    "1 { never closed",
    "an odd number of $ signs",
    "reference to undefined label a",
    "Unicode math characters, write them as LaTeX: ∀",
  ]);
});

it("renders math outside code, inlines images and reports unsafe html", () => {
  const { html, issues } = renderHtml(
    '<h1>T \\(x\\)</h1><pre><code>\\(y\\)</code></pre><img alt="" src="a.png">',
    new Map([["a.png", "data:image/png;base64,AA"]]),
  );

  expect(issues).toEqual([]);
  expect(html).toContain("<title>T x</title>");
  expect(html).toContain("<code>\\(y\\)</code>");
  expect(html).toContain('src="data:image/png;base64,AA"');
  expect(htmlIssues("<h1>T</h1><script>1</script>")[0]).toContain("<script>");
  expect(htmlIssues('<h1>T</h1><a href="#x">x</a> $y$')).toHaveLength(2);
});
