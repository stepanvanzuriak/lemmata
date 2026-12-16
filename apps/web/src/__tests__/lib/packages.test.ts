import { expect, it } from "vitest";
import { parsePackages } from "../../lib/packages";

it("splits a package list without breaking extras and version bounds", () => {
  expect(
    parsePackages(
      " scipy>=1.10, <2, networkx[default,extra],, scipy>=1.10, <2",
    ),
  ).toEqual(["scipy>=1.10, <2", "networkx[default,extra]"]);
  expect(parsePackages("  ")).toEqual([]);
});
