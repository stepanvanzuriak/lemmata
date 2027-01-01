import { expect, it } from "vitest";
import { formatDuration, readableBadge } from "../duration.js";

it.each([
  [0, "0.0 s"],
  [9_740, "9.7 s"],
  [59_940, "59.9 s"],
  [59_960, "1 min"],
  [97_700, "1 min 38 s"],
  [3_599_600, "1 h"],
  [7_500_000, "2 h 5 min"],
  [86_399_000, "1 d"],
  [93_600_000, "1 d 2 h"],
])("formats %i ms as %s", (ms, expected) => {
  expect(formatDuration(ms)).toBe(expected);
});

it("rewrites the seconds in saved badges only", () => {
  expect(readableBadge("Passed · 97.7 s · 2 figures")).toBe(
    "Passed · 1 min 38 s · 2 figures",
  );
  expect(readableBadge("Batch 14/14 passed · 262.9 s")).toBe(
    "Batch 14/14 passed · 4 min 23 s",
  );
  expect(readableBadge("Passed · 1 min 38 s")).toBe("Passed · 1 min 38 s");
  expect(readableBadge("Exit 1")).toBe("Exit 1");
});
