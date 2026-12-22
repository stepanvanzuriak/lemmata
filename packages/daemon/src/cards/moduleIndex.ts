import type { ModuleLanguage } from "../exec.js";

export type { ModuleLanguage };

export type ModuleEntry = {
  language: ModuleLanguage;
  name: string;
  kind: string;
  startLine: number;
  endLine: number;
  signature: string;
  context: string[];
};

function maskSource(source: string, language: ModuleLanguage) {
  let result = "";
  let quote = "";
  let commentDepth = 0;
  for (let i = 0; i < source.length;) {
    const rest = source.slice(i);
    const char = source[i]!;
    if (commentDepth) {
      if (rest.startsWith("/-")) {
        commentDepth++;
        result += "  ";
        i += 2;
      } else if (rest.startsWith("-/")) {
        commentDepth--;
        result += "  ";
        i += 2;
      } else {
        result += char === "\n" ? "\n" : " ";
        i++;
      }
    } else if (quote) {
      if (char === "\\") {
        result += source[i + 1] === "\n" ? " \n" : "  ";
        i += 2;
      } else if (rest.startsWith(quote)) {
        result += " ".repeat(quote.length);
        i += quote.length;
        quote = "";
      } else {
        result += char === "\n" ? "\n" : " ";
        i++;
      }
    } else if (
      (language === "python" && char === "#") ||
      (language === "lean" && rest.startsWith("--")) ||
      (language === "cpp" && rest.startsWith("//"))
    ) {
      const end = source.indexOf("\n", i);
      const length = (end < 0 ? source.length : end) - i;
      result += " ".repeat(length);
      i += length;
    } else if (language === "lean" && rest.startsWith("/-")) {
      commentDepth = 1;
      result += "  ";
      i += 2;
    } else if (language === "cpp" && rest.startsWith("/*")) {
      const end = source.indexOf("*/", i + 2);
      const stop = end < 0 ? source.length : end + 2;
      result += source.slice(i, stop).replace(/[^\n]/g, " ");
      i = stop;
    } else if (
      char === '"' ||
      (language === "python" && char === "'") ||
      (language === "cpp" &&
        char === "'" &&
        !/[0-9A-Fa-f]/.test(source[i - 1] ?? ""))
    ) {
      quote =
        language === "python" && rest.startsWith(char.repeat(3))
          ? char.repeat(3)
          : char;
      result += " ".repeat(quote.length);
      i += quote.length;
    } else {
      result += char;
      i++;
    }
  }
  return result;
}

const CPP_KEYWORDS = new Set([
  "alignas",
  "decltype",
  "if",
  "noexcept",
  "requires",
  "return",
  "sizeof",
  "static_assert",
  "while",
  "for",
  "switch",
]);

function stripCppPrefix(header: string) {
  let h = header.replace(/\[\[.*?\]\]\s*/g, "").trim();

  while (h.startsWith("template")) {
    const open = h.indexOf("<");
    if (open < 0) {
      break;
    }
    let angle = 0;
    let end = open;
    for (; end < h.length; end++) {
      if (h[end] === "<") {
        angle++;
      }
      if (h[end] === ">" && --angle === 0) {
        break;
      }
    }
    h = h.slice(end + 1).trim();
  }
  return h;
}

function initializerAt(h: string) {
  let depth = 0;
  for (let i = 0; i < h.length; i++) {
    const c = h[i]!;
    if ("(<[".includes(c)) {
      depth++;
    }
    if (")>]".includes(c)) {
      depth--;
    }
    if (
      c === "=" &&
      depth <= 0 &&
      !"=<>!+-*/%&|^".includes(h[i - 1] ?? "") &&
      h[i + 1] !== "=" &&
      !/operator\s*$/.test(h.slice(0, i))
    ) {
      return i;
    }
  }
  return -1;
}

function classifyCpp(
  header: string,
  hasBody: boolean,
): { kind: string; name: string } | null {
  const h = stripCppPrefix(header.replace(/\s+/g, " "));

  if (!h || /^(static_assert|using namespace|friend|return)\b/.test(h)) {
    return null;
  }
  const using = /^using (\w+)\s*=/.exec(h);
  if (using) {
    return { kind: "using", name: using[1]! };
  }
  const typedef = /^typedef\b.*?(\w+)\s*$/.exec(h);
  if (typedef) {
    return { kind: "typedef", name: typedef[1]! };
  }
  const type =
    /^(?:(?:inline|static|export)\s+)*(struct|class|union|enum)(?:\s+(?:class|struct))?\s+(\w+)(?:\s+final)?\s*(?::[^()]*)?$/.exec(
      h,
    );
  if (type) {
    return hasBody ? { kind: type[1]!, name: type[2]! } : null;
  }
  const eq = initializerAt(h);
  const paren = h.indexOf("(");

  if (paren >= 0 && (eq < 0 || paren < eq)) {
    if (!hasBody) {
      return null;
    }
    for (const m of h.matchAll(
      /((?:\w+::)*(?:operator\s*(?:\(\)|\[\]|[^\s\w(]+)|~?\w+))\s*\(/g,
    )) {
      if (!CPP_KEYWORDS.has(m[1]!)) {
        return { kind: "function", name: m[1]!.replace(/\s+/g, "") };
      }
    }
    return null;
  }
  const name = /(\w+)\s*(?:\[[^\]]*\]\s*)*$/.exec(
    (eq >= 0 ? h.slice(0, eq) : h).trim(),
  )?.[1];

  if (
    !name ||
    CPP_KEYWORDS.has(name) ||
    !/\s/.test(h.slice(0, eq >= 0 ? eq : h.length).trim())
  ) {
    return null;
  }
  return { kind: /\b(constexpr|const)\b/.test(h) ? "const" : "variable", name };
}

function indexCpp(source: string): ModuleEntry[] {
  const masked = maskSource(source, "cpp");
  const entries: ModuleEntry[] = [];
  const lineStarts = [0];
  for (let i = 0; i < source.length; i++) {
    if (source[i] === "\n") {
      lineStarts.push(i + 1);
    }
  }
  const lineOf = (offset: number) => {
    let lo = 0;
    let hi = lineStarts.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (lineStarts[mid]! <= offset) {
        lo = mid;
      } else {
        hi = mid - 1;
      }
    }
    return lo + 1;
  };
  const scopes: { name: string; body: number; source: string }[] = [];
  let depth = 0;
  let paren = 0;
  let start = -1;
  let headerEnd = -1;
  let bodyDepth = -1;

  const emit = (end: number) => {
    const found = classifyCpp(masked.slice(start, headerEnd), bodyDepth >= 0);
    if (found) {
      const names = scopes.map((s) => s.name).filter(Boolean);
      entries.push({
        language: "cpp",
        name: [...names, found.name].join("::"),
        kind: found.kind,
        startLine: lineOf(start),
        endLine: lineOf(end),
        signature: source
          .slice(start, headerEnd)
          .replace(/\s+/g, " ")
          .trim()
          .slice(0, 240),
        context: scopes.map((s) => s.source),
      });
    }
    start = -1;
    bodyDepth = -1;
    paren = 0;
  };
  const closeScope = (i: number) => {
    depth--;
    if (scopes.length && scopes.at(-1)!.body > depth) {
      scopes.pop();
    }
    return i;
  };

  for (let i = 0; i < masked.length; i++) {
    const c = masked[i]!;

    if (bodyDepth >= 0) {
      if (c === "{") {
        depth++;
      }
      if (c === "}" && --depth === bodyDepth) {
        let end = i;
        let j = i + 1;
        while (j < masked.length && /[ \t]/.test(masked[j]!)) {
          j++;
        }
        if (masked[j] === ";") {
          end = i = j;
        }
        emit(end);
      }
      continue;
    }
    if (start < 0) {
      if (/\s/.test(c) || c === ";") {
        continue;
      }
      if (c === "#") {
        let end = i;
        do {
          end = masked.indexOf("\n", end + 1);
        } while (end > 0 && masked[end - 1] === "\\");
        end = end < 0 ? masked.length : end;
        const define = /^#\s*define\s+(\w+)/.exec(masked.slice(i, end));
        if (define) {
          entries.push({
            language: "cpp",
            name: define[1]!,
            kind: "macro",
            startLine: lineOf(i),
            endLine: lineOf(end - 1),
            signature: source
              .slice(i, end)
              .split("\n")[0]!
              .trim()
              .slice(0, 240),
            context: [],
          });
        }
        i = end;
        continue;
      }
      if (c === "}") {
        closeScope(i);
        continue;
      }
      start = i;
    }
    if (c === "(") {
      paren++;
    }
    if (c === ")") {
      paren--;
    }
    if (paren > 0) {
      continue;
    }
    if (c === ";") {
      headerEnd = i;
      emit(i);
    } else if (c === "{") {
      const header = masked.slice(start, i);
      const space = /^\s*(?:inline\s+)?namespace\b\s*([\w:]*)\s*$/.exec(header);
      if (space || /^\s*extern\s*$/.test(header)) {
        depth++;
        scopes.push({
          name: space?.[1] ?? "",
          body: depth,
          source: source
            .slice(start, i + 1)
            .replace(/\s+/g, " ")
            .trim(),
        });
        start = -1;
      } else {
        headerEnd = i;
        bodyDepth = depth;
        depth++;
      }
    } else if (c === "}") {
      start = -1;
      closeScope(i);
    }
  }
  return entries;
}

export function indexModule(
  source: string,
  language: ModuleLanguage,
): ModuleEntry[] {
  if (language === "cpp") {
    return indexCpp(source);
  }
  const lines = source.split("\n");
  const masked = maskSource(source, language).split("\n");
  const entries: ModuleEntry[] = [];
  const scopes: { name: string; namespace: boolean; source: string }[] = [];
  let active: ModuleEntry | undefined;
  let prefix: number | undefined;
  let pythonDepth = 0;
  let pythonBackslash = false;

  const finish = (end: number) => {
    if (!active) {
      return;
    }
    while (end > active.startLine && !lines[end - 1]?.trim()) {
      end--;
    }
    active.endLine = end;
    active = undefined;
  };

  for (let i = 0; i < masked.length; i++) {
    const line = masked[i]!;
    if (!line.trim()) {
      continue;
    }
    if (language === "python") {
      const continued = pythonDepth > 0 || pythonBackslash;
      for (const char of line) {
        if ("([{".includes(char)) {
          pythonDepth++;
        }
        if (")]}".includes(char)) {
          pythonDepth--;
        }
      }
      pythonBackslash = line.trimEnd().endsWith("\\");
      if (continued || /^\s/.test(line)) {
        continue;
      }
      finish(i);
      if (line.startsWith("@")) {
        prefix ??= i;
        continue;
      }
      const match = /^(?:async\s+)?(def|class)\s+([^\s(:[]+)/u.exec(line);
      if (match) {
        active = {
          language,
          name: match[2]!,
          kind: match[1]!,
          startLine: (prefix ?? i) + 1,
          endLine: lines.length,
          signature: lines[i]!.trim().slice(0, 240),
          context: [],
        };
        entries.push(active);
      }
      prefix = undefined;
      continue;
    }

    const trimmed = line.trim();
    if (trimmed.startsWith("@[")) {
      finish(i);
      prefix ??= i;
    }
    const match =
      /^(?:@\[[^\]]*\]\s*)*(?:(?:private|protected|noncomputable|unsafe|partial)\s+)*(def|abbrev|theorem|lemma|structure|class|inductive|instance|axiom|opaque)\s+(«[^»]+»|[^\s(:{[=]+)/u.exec(
        trimmed,
      );
    const scope = /^(namespace|section)\b\s*(\S*)/u.exec(trimmed);
    const boundary =
      /^(?:end|import|open|export|variable|variables|universe|universes|set_option|attribute|include|omit|syntax|macro|elab|notation|infixl?|infixr|prefix|postfix|example|instance|#\w+)\b/u.test(
        trimmed,
      );
    if (match || scope || boundary) {
      finish(prefix ?? i);
    }
    if (scope) {
      scopes.push({
        name: scope[2] ?? "",
        namespace: scope[1] === "namespace",
        source: lines[i]!.trim(),
      });
    } else if (/^end\b/u.test(trimmed)) {
      scopes.pop();
    } else if (match) {
      const localName = match[2]!;
      if (match[1] !== "instance" || ![":", "where"].includes(localName)) {
        const namespace = scopes.filter((s) => s.namespace).map((s) => s.name);
        active = {
          language,
          name: [...namespace, localName].join("."),
          kind: match[1]!,
          startLine: (prefix ?? i) + 1,
          endLine: lines.length,
          signature: lines[i]!.trim().slice(0, 240),
          context: scopes.map((s) => s.source),
        };
        entries.push(active);
      }
    }
    if (match || scope || boundary) {
      prefix = undefined;
    }
  }
  finish(lines.length);
  return entries;
}
