import { expect, it } from "vitest";
import { multiplicativeName } from "../../mcp/tools/searchLibraries.js";

it.each([
  ["Finset.sum_comm", "Finset.prod_comm"],
  ["add_neg_cancel", "mul_inv_cancel"],
  ["Finset.sum_add_distrib", "Finset.prod_mul_distrib"],
  ["Finset.summable_address", "Finset.summable_address"],
])("finds the source lemma of %s", (name, source) => {
  expect(multiplicativeName(name)).toBe(source);
});
