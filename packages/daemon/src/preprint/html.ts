import katex from "katex";

const CODE = /(<(pre|code)\b[^>]*>[\s\S]*?<\/\2>)/gi;
const MATH = /\\\[([\s\S]*?)\\\]|\\\(([\s\S]*?)\\\)/g;
const ACTIVE =
  /<\s*\/?\s*(script|iframe|object|embed|link|meta|base|form|style|html|head|body)\b/i;
const HANDLER = /<[^>]*\son\w+\s*=/i;

const STYLE = `
:root { color-scheme: light dark; }
body { max-width: 46rem; margin: 3rem auto; padding: 0 1.25rem; font: 1.05rem/1.6 Georgia, "Times New Roman", serif; }
h1 { font-size: 1.8rem; line-height: 1.25; text-align: center; }
h2 { margin-top: 2.5rem; }
.authors, .date { text-align: center; }
.abstract { margin: 2rem; font-size: 0.97rem; }
.theorem, .proof, .remark { margin: 1.25rem 0; }
.theorem { padding-left: 1rem; border-left: 3px solid #8886; }
pre { overflow-x: auto; padding: 0.75rem; background: #8881; font-size: 0.8rem; line-height: 1.4; }
code { overflow-wrap: anywhere; }
table { border-collapse: collapse; width: 100%; font-size: 0.9rem; }
th, td { padding: 0.35rem 0.5rem; border-bottom: 1px solid #8884; text-align: left; vertical-align: top; overflow-wrap: anywhere; }
img { max-width: 100%; }
.math { overflow-x: auto; margin: 1rem 0; }
`;

const ENTITIES: Record<string, string> = {
  "&lt;": "<",
  "&gt;": ">",
  "&quot;": '"',
  "&#39;": "'",
  "&amp;": "&",
};

const decode = (text: string) =>
  text.replace(/&(?:lt|gt|quot|#39|amp);/g, (entity) => ENTITIES[entity]!);
const escape = (text: string) =>
  text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** Text outside pre and code: the part where \(...\) is math. */
const proseOf = (body: string) => body.replace(CODE, "");

export function htmlIds(body: string) {
  return new Set(
    [...body.matchAll(/\sid="([^"]+)"/g)].map((m) => decode(m[1]!)),
  );
}

export function htmlIssues(body: string): string[] {
  const ids = htmlIds(body);
  const prose = proseOf(body).replace(MATH, "");
  const active = body.match(ACTIVE)?.[1];
  const targets = new Set(
    [...body.matchAll(/\shref="#([^"]+)"/g)].map((m) => decode(m[1]!)),
  );

  return [
    ...(/<h1\b/i.test(body) ? [] : ["<h1> with the title is missing"]),
    ...(active
      ? [`<${active}> is not allowed; send only the body content`]
      : []),
    ...(HANDLER.test(body) ? ["event handler attributes are not allowed"] : []),
    ...(/\\[([\])]/.test(prose)
      ? ["a math delimiter \\( \\) \\[ \\] is not closed"]
      : []),
    ...(/\$[^$\n]+\$/.test(prose)
      ? ["math in $...$ is not rendered, use \\(...\\) or \\[...\\]"]
      : []),
    ...(/\\(?:ref|eqref|cite|begin|textbf|emph)\b/.test(prose)
      ? ["LaTeX commands outside math"]
      : []),
    ...[...targets]
      .filter((id) => !ids.has(id))
      .map((id) => `link to #${id}, but nothing has that id`),
  ];
}

/**
 * A self-contained page: math becomes MathML, so it needs no script, font or
 * network. `images` maps each src to a data URI.
 */
export function renderHtml(body: string, images = new Map<string, string>()) {
  const issues: string[] = [];
  const math = (text: string) =>
    text.replace(MATH, (_, display?: string, inline?: string) => {
      const tex = decode(display ?? inline ?? "");

      try {
        const mathml = katex.renderToString(tex, {
          displayMode: display !== undefined,
          output: "mathml",
          throwOnError: true,
          strict: "ignore",
          trust: false,
        });
        return display === undefined
          ? mathml
          : `<div class="math">${mathml}</div>`;
      } catch (error) {
        issues.push(
          `math "${tex.trim().slice(0, 80)}": ${error instanceof Error ? error.message : String(error)}`,
        );
        return "";
      }
    });
  // split with two groups yields [text, code, tag name, text, ...].
  const content = body
    .split(CODE)
    .map((part, index) => [math(part), part, ""][index % 3])
    .join("")
    .replace(
      /(<img\b[^>]*\ssrc=")([^"]+)"/gi,
      (_, before: string, src: string) => `${before}${images.get(src) ?? src}"`,
    );
  const title = decode(
    (body.match(/<h1\b[^>]*>([\s\S]*?)<\/h1>/i)?.[1] ?? "Preprint")
      .replace(/<[^>]+>/g, "")
      .replace(/\\[()]/g, ""),
  ).trim();
  const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:">
<title>${escape(title)}</title>
<style>${STYLE}</style>
</head>
<body>
${content}
</body>
</html>
`;

  return { html, issues };
}
