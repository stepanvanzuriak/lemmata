import { expect, it } from "vitest";
import { createCards } from "../../cards/apply.js";
import {
  describeCanvas,
  describeRunCanvas,
  describeOne,
  describePage,
  PAGE_CHARS,
} from "../../cards/describe.js";
import { findCard } from "../../cards/find.js";
import { loadDetail } from "../../cards/load.js";
import { canvasSetup } from "./helpers.js";

it("describes cards, rights and links", async () => {
  const { db, run } = await canvasSetup();
  await createCards(db, run, [{ kind: "hypothesis", title: "Orbits shrink" }]);
  const detail = await loadDetail(db, run.canvasId);
  const text = describeCanvas(detail, run.author);

  expect(text).toContain(
    'goal · "Collatz" · status: Open · you may change: none',
  );
  expect(text).toContain("H1");
  expect(text).toContain("you may change: all");
  expect(text).toContain("- goal depends-on H1".replace("goal", '"Collatz"'));
  expect(describeOne(findCard(detail, "H1")!, detail, run.author)).toContain(
    "Links:",
  );
});

it.each(["python", "lean"] as const)(
  "cuts long %s card fields at a page and pages through the rest",
  async (kind) => {
    const { db, run } = await canvasSetup();
    const long = "x".repeat(PAGE_CHARS) + "END";
    const [card] = await createCards(db, run, [
      { kind, title: "Long card", text: "short", markdown: long, source: long },
    ]);
    const detail = await loadDetail(db, run.canvasId);
    const text = describeOne(card!, detail, run.author);

    expect(text).toContain("  text: short");
    expect(text).toContain(
      `[3 more chars; get_card ${card!.id} with field "source" and offset ${PAGE_CHARS} reads on]`,
    );
    expect(text).not.toContain("END");
    expect(describePage(card!, "source", PAGE_CHARS)).toBe(
      `[${card!.id}] source, chars ${PAGE_CHARS}-${PAGE_CHARS + 3} of ${PAGE_CHARS + 3}:\nEND\n[end]`,
    );
    expect(describePage(card!, "criteria", 0)).toBe(
      `[${card!.id}] has no criteria.`,
    );
  },
);

it("outlines a long module card instead of printing its source", async () => {
  const { db, run } = await canvasSetup();
  const lean = [
    "import Mathlib",
    "open Finset",
    "",
    "theorem a : True := trivial",
    `theorem b : True := by\n  ${"trivial\n  ".repeat(PAGE_CHARS / 10)}`,
  ].join("\n");
  const [long, short] = await createCards(db, run, [
    { kind: "lean", title: "Shared", module: "Shared", source: lean },
    { kind: "lean", title: "Small", module: "Small", source: "def x := 1" },
  ]);
  const detail = await loadDetail(db, run.canvasId);
  const text = describeOne(long!, detail, run.author);

  expect(text).toContain("module: Shared (import Shared)");
  expect(text).toMatch(/source: \d+ lines, 2 declarations, too long/);
  expect(text).toContain(
    "preamble (before the first declaration):\nimport Mathlib\nopen Finset",
  );
  expect(text).not.toContain("theorem a");
  expect(describePage(long!, "source", 0)).toContain("theorem a");
  expect(describeOne(short!, detail, run.author)).toContain(
    "source:\ndef x := 1",
  );
});

it("stays under the budget with many long cards", async () => {
  const { db, run } = await canvasSetup();
  const long = "x".repeat(5_000);

  for (let i = 0; i < 5; i++) {
    await createCards(
      db,
      run,
      Array.from({ length: 8 }, (_, j) => ({
        kind: "statement" as const,
        title: `S${i}-${j}`,
        text: long,
        markdown: long,
      })),
    );
  }

  const detail = await loadDetail(db, run.canvasId);
  const text = describeCanvas(detail, run.author, [], 20_000);

  expect(detail.nodes).toHaveLength(41);
  expect(text.length).toBeLessThan(20_000 + 8_000);
  expect(text).toContain('"S4-7"');
});

it("bounds automatic prompts including links and prioritizes named cards on resume", async () => {
  const { db, run } = await canvasSetup();
  await createCards(db, run, [
    { kind: "hypothesis", title: "Important", text: "Check the bound" },
    { kind: "note", title: "Old unrelated note" },
    { kind: "note", title: "Recent information" },
  ]);
  const detail = await loadDetail(db, run.canvasId);
  const since = "2030-01-01T00:00:00Z";
  findCard(detail, "Recent information")!.updatedAt = since;
  const resumed = describeRunCanvas(
    detail,
    run.author,
    [],
    "status of h1?",
    since,
  );
  expect(resumed).toContain("Check the bound");
  expect(resumed).toContain("Recent information");
  expect(resumed).not.toContain("Old unrelated note");
  detail.edges = Array(500).fill(detail.edges[0]);
  const bounded = describeRunCanvas(
    detail,
    run.author,
    [],
    "H1",
    undefined,
    1000,
  );
  expect(bounded.length).toBeLessThanOrEqual(1000);
  expect(bounded).toContain("Check the bound");
  expect(bounded).toContain("get_card");
});
