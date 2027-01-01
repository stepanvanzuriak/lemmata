export const CHECK_INSTRUCTIONS = `Checks: Python or C++ for computations and finite cases, Lean for proofs, both when the argument needs both.
- Title the card by its exact claim. In its markdown state the assumptions, the scope and what the result means for the target. Only a saved card that was run and read is evidence, not a draft run.
- Computation: verify the premises, require at least one eligible case, assert the conclusion on the computed results, print the scope and fail with a witness. A pass covers only the cases tested; a universal claim needs exhaustive cases or an argument for the rest.
- Lean: put the exact target theorem first, with the original objects and assumptions. Never assume the missing step, the conclusion or an equivalent as a premise or axiom. A proof with sorry is unfinished.
- Never weaken or reverse a failing claim to get a pass. Keep helpers, examples, counterexamples and conditional results on separate cards titled by their precise scope.
- When a check fails or is unfinished, say on its card what remains open, even if supporting checks pass.`;
