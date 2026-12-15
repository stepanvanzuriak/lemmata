const VERBATIM =
  /\\begin\{(verbatim\*?|lstlisting|Verbatim|minted)\}[\s\S]*?\\end\{\1\}/g;
const COMMENT = /(?<!\\)((?:\\\\)*)%.*$/gm;
/** Greek, arrows and math operators: pdfLaTeX has no glyphs for them in text. */
const MATH_CHARS = /[Ͱ-Ͽ←-⇿∀-⋿ℕℝ]/g;

const all = (text: string, pattern: RegExp) =>
  [...text.matchAll(pattern)].map((match) => match[1]!);

const keys = (list: string[]) =>
  list.flatMap((item) => item.split(",").map((key) => key.trim()));

const strip = (tex: string) => tex.replace(VERBATIM, "").replace(COMMENT, "$1");

export const texLabels = (tex: string) =>
  all(strip(tex), /\\label\{([^}]+)\}/g);
export const texCitations = (tex: string) =>
  all(strip(tex), /\\bibitem(?:\[[^\]]*\])?\{([^}]+)\}/g);

function environmentIssues(text: string) {
  const open: string[] = [];

  for (const [, kind, name] of text.matchAll(/\\(begin|end)\{([^}]+)\}/g)) {
    if (kind === "begin") {
      open.push(name!);
      continue;
    }
    const last = open.pop();
    if (last !== name) {
      return [`\\end{${name}} closes ${last ? `\\begin{${last}}` : "nothing"}`];
    }
  }
  return open.map((name) => `\\begin{${name}} is never closed`);
}

function braceIssues(text: string) {
  let depth = 0;

  for (const [char] of text.replace(/\\\\|\\[{}]/g, "").matchAll(/[{}]/g)) {
    depth += char === "{" ? 1 : -1;
    if (depth < 0) {
      return ["a } has no matching {"];
    }
  }
  return depth > 0 ? [`${depth} { never closed`] : [];
}

/** Mistakes that stop a .tex from compiling or leave "??" in it. Not a TeX run. */
export function texIssues(tex: string): string[] {
  const text = strip(tex);
  const labels = texLabels(tex);
  const known = new Set(labels);
  const bibliography = new Set(texCitations(tex));
  const duplicates = labels.filter((key, i) => labels.indexOf(key) !== i);
  const refs = keys(
    all(text, /\\(?:ref|eqref|autoref|pageref|[cC]ref)\{([^}]+)\}/g),
  );
  const cites = keys(all(text, /\\cite[a-z]*\*?(?:\[[^\]]*\])*\{([^}]+)\}/g));
  const symbols = [...new Set(text.match(MATH_CHARS) ?? [])];
  const dollars = text.replace(/\\\\|\\\$/g, "").match(/\$/g)?.length ?? 0;

  return [
    ...[
      "\\documentclass",
      "\\title",
      "\\begin{document}",
      "\\begin{abstract}",
      "\\end{document}",
    ]
      .filter((part) => !text.includes(part))
      .map((part) => `${part} is missing`),
    ...environmentIssues(text),
    ...braceIssues(text),
    ...(dollars % 2 ? ["an odd number of $ signs"] : []),
    ...[...new Set(duplicates)].map((key) => `duplicate \\label{${key}}`),
    ...[...new Set(refs)]
      .filter((key) => !known.has(key))
      .map((key) => `reference to undefined label ${key}`),
    ...[...new Set(cites)]
      .filter((key) => !bibliography.has(key))
      .map((key) => `\\cite{${key}} has no \\bibitem`),
    ...(symbols.length
      ? [`Unicode math characters, write them as LaTeX: ${symbols.join(" ")}`]
      : []),
  ];
}
