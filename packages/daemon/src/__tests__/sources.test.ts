import { mkdtemp, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import { createTar } from "nanotar";
import {
  detectSource,
  type PaperPayload,
  type RepositoryPayload,
} from "shared";
import { describe, expect, it } from "vitest";
import { texMetaOf } from "../arxiv/source.js";
import { loadDetail } from "../cards/load.js";
import { addPaper, fetchPaperSource } from "../cards/paper.js";
import { addRepository, openRepository } from "../cards/repository.js";
import { matchesOf, sectionOf } from "../cards/readPaper.js";
import type { GitHubClient } from "../sources/github.js";
import { assertPublicUrl, SourceError } from "../sources/http.js";
import { decodePaper, type WebClient } from "../sources/papers.js";
import { pdfSectionsOf } from "../sources/pdf.js";
import { readPathOf, safePath, searchOf } from "../sources/repos.js";
import { canvasSetup } from "./cards/helpers.js";
import { feedArxiv } from "./helpers/arxiv.js";
import { offlineGithub, sourcesWith } from "./helpers/sources.js";

const SHA = "a".repeat(40);
const enc = (text: string) => new TextEncoder().encode(text);

const PAPER_TEX = String.raw`\documentclass{amsart}
\title{Graham's bound for $A_{58}$}
\author{Peter Graham}
\begin{document}
\begin{abstract}
We prove the bound for $A_{58}$.
\end{abstract}
\maketitle
\section{Introduction}
Background on the problem.
\section{Main theorem}
\begin{theorem}[Key bound]
Every admissible set has size at most $58$.
\end{theorem}
\end{document}
`;

/** A one-page PDF with the given lines, built by hand so the test needs no fixture. */
function makePdf(
  lines: string[],
  info = "/Title (A PDF paper) /Author (Ada Lovelace; Alan Turing)",
) {
  const esc = (t: string) => t.replace(/[\\()]/g, "\\$&");
  const content = `BT /F1 11 Tf 14 TL 72 740 Td ${lines.map((l) => `(${esc(l)}) Tj T*`).join(" ")} ET`;
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>",
    `<< /Length ${content.length} >>\nstream\n${content}\nendstream`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    `<< ${info} >>`,
  ];
  let out = "%PDF-1.4\n";
  const offsets: number[] = [];
  objects.forEach((body, i) => {
    offsets.push(out.length);
    out += `${i + 1} 0 obj\n${body}\nendobj\n`;
  });
  const xref = out.length;
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  out += offsets
    .map((o) => `${String(o).padStart(10, "0")} 00000 n \n`)
    .join("");
  out += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R /Info 6 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return enc(out);
}

const PDF_LINES = [
  "1 Introduction",
  "We study admissible sets and their sizes in some detail here.",
  "2 Main result",
  "Theorem 2.1 Every admissible set has size at most fifty-eight.",
  "Proof. By induction on the number of elements, using the lemma below.",
  "Lemma 2.2 The base case holds for all sets with at most three elements.",
  "References",
];

function fakeWeb(pages: Record<string, { bytes: Uint8Array; type?: string }>) {
  const calls: string[] = [];
  const web: WebClient = {
    get: async (url) => {
      calls.push(url);
      const page = pages[url];
      if (!page) {
        throw new SourceError(`${url} answered 404.`);
      }
      return { url, contentType: page.type ?? "", bytes: page.bytes };
    },
  };
  return { web, calls };
}

function repoTarball(files: Record<string, string | Uint8Array>) {
  return gzipSync(
    createTar(
      Object.entries(files).map(([name, data]) => ({
        name: name.startsWith("/")
          ? name
          : `owner-proofs-${SHA.slice(0, 7)}/${name}`,
        data,
      })),
    ),
  );
}

function fakeGithub(
  files: Record<string, string | Uint8Array>,
): GitHubClient & {
  tarballs: number;
} {
  const client = {
    tarballs: 0,
    repo: async (owner: string, repo: string) => ({
      owner,
      repo,
      url: `https://github.com/${owner}/${repo}`,
      defaultBranch: "main",
      description: "Formal proof of the A58 bound",
      license: "MIT",
      language: "Lean",
    }),
    commit: async (_o: string, _r: string, ref: string) => {
      if (ref === "main" || ref === "HEAD" || ref === SHA) {
        return SHA;
      }
      throw new SourceError(`no ref ${ref}`);
    },
    resolvePath: async ({ rest }: { rest: string[] }) => ({
      ref: rest[0]!,
      commit: SHA,
      path: rest.slice(1).join("/"),
    }),
    file: async (_o: string, _r: string, _c: string, path: string) => {
      const data = files[path];
      if (data === undefined) {
        throw new SourceError(`no file ${path}`);
      }
      return typeof data === "string" ? enc(data) : data;
    },
    tarball: async () => {
      client.tarballs++;
      return repoTarball(files);
    },
  };
  return client;
}

describe("detectSource", () => {
  it.each([
    ["arXiv:1208.0053v2", { provider: "arxiv", arxivId: "1208.0053" }],
    [
      "https://arxiv.org/pdf/1208.0053",
      { provider: "arxiv", arxivId: "1208.0053" },
    ],
    [
      "https://github.com/owner/proofs/blob/main/paper/a58.tex",
      { type: "paper", provider: "github", format: "tex" },
    ],
    [
      "https://raw.githubusercontent.com/owner/proofs/main/a58.pdf",
      { type: "paper", provider: "github", format: "pdf" },
    ],
    [
      "https://github.com/owner/proofs",
      { type: "repository", owner: "owner", repo: "proofs" },
    ],
    [
      "https://github.com/owner/proofs/tree/v1.0",
      { type: "repository", ref: "v1.0" },
    ],
    ["github.com/owner/proofs.git", { type: "repository", repo: "proofs" }],
    [
      "https://example.org/papers/graham.pdf",
      { type: "paper", provider: "web", format: "pdf" },
    ],
    [
      "https://example.org/p/123",
      { type: "paper", provider: "web", format: undefined },
    ],
  ])("%s", (raw, expected) => {
    expect(detectSource(raw)).toMatchObject(expected);
  });

  it("rejects text that is neither an id nor a link", () => {
    expect(detectSource("Graham's preprint")).toBeUndefined();
    expect(detectSource("ftp://example.org/a.pdf")).toBeUndefined();
  });
});

describe("assertPublicUrl", () => {
  it.each([
    "http://localhost:4317/api",
    "http://127.0.0.1/",
    "http://10.0.0.5/x.pdf",
    "http://192.168.1.1/",
    "http://169.254.169.254/latest/meta-data",
    "http://[::1]/",
    "http://printer.local/",
    "http://intranet/",
    "file:///etc/passwd",
    "https://user:pw@example.org/",
  ])("refuses %s", (url) => {
    expect(() => assertPublicUrl(url)).toThrow(SourceError);
  });

  it("accepts public hosts", () => {
    expect(assertPublicUrl("https://example.org/a.pdf").hostname).toBe(
      "example.org",
    );
  });
});

describe("paper decoding", () => {
  it("reads title, authors and abstract from LaTeX", () => {
    expect(texMetaOf(PAPER_TEX)).toEqual({
      title: "Graham's bound for $A_{58}$",
      authors: ["Peter Graham"],
      abstract: "We prove the bound for $A_{58}$.",
    });
  });

  it("extracts PDF text with pages, metadata and theorem anchors", async () => {
    const decoded = await decodePaper(makePdf(PDF_LINES), { name: "a.pdf" });

    expect(decoded).toMatchObject({
      format: "pdf",
      pages: 1,
      title: "A PDF paper",
      authors: ["Ada Lovelace", "Alan Turing"],
    });
    expect(decoded.tex).toContain("[page 1]");
    expect(decoded.tex).toContain("Every admissible set has size");
    expect(pdfSectionsOf(decoded.tex).map((s) => s.title)).toEqual([
      "1 Introduction",
      "2 Main result",
      "Theorem 2.1",
      "Lemma 2.2",
      "References",
    ]);
  });

  it("refuses web pages and other non-papers", async () => {
    await expect(
      decodePaper(enc("<html><body>Graham</body></html>"), {
        name: "p",
        contentType: "text/html; charset=utf-8",
      }),
    ).rejects.toThrow("web page");
    await expect(
      decodePaper(enc("just some notes"), { name: "notes.txt" }),
    ).rejects.toThrow("neither a PDF nor LaTeX");
  });
});

describe("paper cards from other sources", () => {
  it("adds a LaTeX paper from a link, fetching it once and reading it", async () => {
    const { db, run } = await canvasSetup();
    const ws = await mkdtemp(join(tmpdir(), "lemmata-src-"));
    const url = "https://example.org/graham/a58.tex";
    const { web, calls } = fakeWeb({ [url]: { bytes: enc(PAPER_TEX) } });
    const sources = sourcesWith(feedArxiv, { web });

    const card = await addPaper(db, sources, ws, run, { id: url });
    const again = await addPaper(db, sources, ws, run, { id: url });

    expect(again.id).toBe(card.id);
    expect(card.payload).toMatchObject({
      kind: "arxiv",
      provider: "web",
      format: "tex",
      sourceUrl: url,
      title: "Graham's bound for $A_{58}$",
      authors: ["Peter Graham"],
      abstract: "We prove the bound for $A_{58}$.",
      source: { format: "tex" },
    });

    const { paper } = await fetchPaperSource(db, sources, ws, run, card.id);
    expect(sectionOf(paper, "Key bound")).toContain("at most $58$");
    expect(calls).toEqual([url]);
  });

  it("adds a PDF from GitHub pinned to a commit, with a title override", async () => {
    const { db, run } = await canvasSetup();
    const ws = await mkdtemp(join(tmpdir(), "lemmata-src-"));
    const github = fakeGithub({ "paper/a58.pdf": makePdf(PDF_LINES, "") });
    const sources = sourcesWith(feedArxiv, { github });

    const card = await addPaper(db, sources, ws, run, {
      id: "https://github.com/owner/proofs/blob/main/paper/a58.pdf",
      title: "Graham's preprint",
    });
    const p = card.payload as PaperPayload;

    expect(p).toMatchObject({
      provider: "github",
      format: "pdf",
      commit: SHA,
      title: "Graham's preprint",
      url: "https://github.com/owner/proofs/blob/main/paper/a58.pdf",
      sourceUrl: `https://github.com/owner/proofs/blob/${SHA}/paper/a58.pdf`,
    });
    expect(p.source?.pages).toBe(1);

    const { paper } = await fetchPaperSource(db, sources, ws, run, card.id, {
      refresh: true,
    });
    expect(matchesOf(paper, "base case", 5)).toMatch(/\[\d+\. Lemma 2\.2\]/);

    const again = await addPaper(db, sources, ws, run, {
      id: "https://github.com/owner/proofs/blob/other/paper/a58.pdf",
    });
    expect(again.id).toBe(card.id);
  });
});

describe("repository cards", () => {
  const FILES = {
    "README.md": "# A58\nA Lean formalisation of Graham's bound.",
    "lean-toolchain": "leanprover/lean4:v4.20.0\n",
    "lakefile.lean": "import Lake\n",
    "A58/Basic.lean": [
      "import Mathlib",
      "",
      "/-- the main bound -/",
      "theorem graham_bound (s : Finset ℕ) : s.card ≤ 58 := by",
      "  sorry",
      "",
      "example : graham_bound = graham_bound := rfl",
    ].join("\n"),
    "A58/Util.lean":
      "lemma helper : True := trivial\n-- uses graham_bound later\n",
    "scripts/check.py": "print('graham_bound')\n",
    "assets/logo.png": new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0, 0, 0, 1]),
    ".lake/build/junk.lean": "theorem graham_bound : False := sorry",
  };

  it("imports a pinned, indexed repository and reads and searches it", async () => {
    const { db, run } = await canvasSetup({ role: "prover", agentId: "p1" });
    const ws = await mkdtemp(join(tmpdir(), "lemmata-repo-"));
    const github = fakeGithub(FILES);

    const { card, existed } = await addRepository(db, github, ws, run, {
      url: "https://github.com/owner/proofs",
    });
    const r = card.payload as RepositoryPayload;

    expect(existed).toBe(false);
    expect(card.kind).toBe("repository");
    expect(r).toMatchObject({
      title: "owner/proofs",
      ref: "main",
      commit: SHA,
      license: "MIT",
      author: "Prover",
      verification: { status: "not-run" },
      index: {
        files: 6,
        skipped: 2,
        lean: { toolchain: "leanprover/lean4:v4.20.0" },
      },
    });
    const detail = await loadDetail(db, run.canvasId);
    expect(detail.edges).toEqual([
      expect.objectContaining({ toNode: card.id, kind: "used-by" }),
    ]);

    const second = await addRepository(db, github, ws, run, {
      url: "owner/proofs",
    });
    expect(second).toMatchObject({ existed: true, card: { id: card.id } });

    const { index, dir } = await openRepository(db, github, ws, run, card.id);
    expect(github.tarballs).toBe(1);

    expect(await readPathOf(index, dir, "A58")).toContain(
      "Basic.lean  (7 lines)",
    );
    const file = await readPathOf(index, dir, "A58/Basic.lean", {
      startLine: 4,
      endLine: 4,
    });
    expect(file).toContain("lines 4–4 of 7");
    expect(file).toContain("4  theorem graham_bound");
    await expect(readPathOf(index, dir, "Basic.lean")).rejects.toThrow(
      "A58/Basic.lean",
    );

    const found = await searchOf(index, dir, "graham_bound", { max: 10 });
    expect(found).toMatch(/^4 match\(es\) for "graham_bound" in 3 file\(s\)/);
    expect(found.split("\n\n")[1]).toMatch(
      /^A58\/Basic\.lean:4 \(definition\)/,
    );
    expect(found).not.toContain(".lake");
    expect(
      await searchOf(index, dir, "graham_bound", { path: "scripts", max: 10 }),
    ).toContain("scripts/check.py:1");
  });

  it("never writes files outside the repository folder", async () => {
    const ws = await mkdtemp(join(tmpdir(), "lemmata-repo-"));
    const { db, run } = await canvasSetup();
    const github = fakeGithub({});
    github.tarball = async () =>
      repoTarball({
        "ok.lean": "theorem fine : True := trivial",
        "../../escape.txt": "nope",
        "/abs/evil.txt": "nope",
      });

    const { card } = await addRepository(db, github, ws, run, {
      url: "owner/proofs",
    });
    const { index } = await openRepository(db, github, ws, run, card.id);

    expect(index.files.map((f) => f.path).sort()).toEqual([
      "evil.txt",
      "ok.lean",
    ]);
    expect((card.payload as RepositoryPayload).index?.skipped).toBe(1);
    await expect(stat(join(ws, "escape.txt"))).rejects.toThrow();
    await expect(stat(join(ws, ".lemmata", "escape.txt"))).rejects.toThrow();
    expect(safePath("root/../../x")).toBeUndefined();
    expect(safePath("root/a/../b.lean")).toBe("b.lean");
  });

  it("refuses a link that is not a repository and an unknown ref", async () => {
    const { db, run } = await canvasSetup();
    const github = fakeGithub(FILES);

    await expect(
      addRepository(db, github, "/tmp/ws", run, {
        url: "https://example.org/x",
      }),
    ).rejects.toThrow("not a GitHub repository");
    await expect(
      addRepository(db, github, "/tmp/ws", run, {
        url: "owner/proofs",
        ref: "nope",
      }),
    ).rejects.toThrow(SourceError);
    await expect(
      addRepository(db, offlineGithub, "/tmp/ws", run, { url: "owner/proofs" }),
    ).rejects.toThrow("offline");
  });
});
