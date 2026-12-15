/** Shared by role prompts and MCP instructions so every provider gets the same check contract. */
export const CHECK_INSTRUCTIONS = `Python and Lean checks have equal priority. Choose by claim. Use Python for computations and explicit cases, Lean 4 for formal proofs, and both when the argument needs both. Apply the same standard to each check.

Before coding, state the exact claim, assumptions, scope and relevance to the attack or hypothesis in the card markdown. Title the card by its claim (the badge shows status). When your role permits, turn concrete checks into tested-by cards with source, run each with run_card and read the result. Draft runs alone are insufficient. If a check is unfinished or too long to run, explain why and what remains open on the card.

- Python: verify the premises, require at least one eligible case and assert the conclusion on the computed results. Print the scope and cases tested. Fail with a witness on a violation. A pass covers only the cases tested. A universal finite claim requires exhaustive coverage or an argument covering the rest.
- Lean: put the exact target theorem first, using the original objects and assumptions. Prove each needed step. Never assume the missing estimate, conclusion or an equivalent as a premise or axiom. A proof with sorry is unfinished.

Never weaken or reverse a failing claim to get a pass. Keep diagnostics, helpers, examples, counterexamples and conditional reductions on separate cards titled by their precise scope. Identify unresolved premises and explain how each result bears on the target. On failure, say what remains unproved or false and why passing supporting checks do not settle it.

Mark an attack worked only when its claim is established with passing required checks. Its parent still needs a complete argument. Checks linked only to a failed attack are archived. Preserve a reusable or central open lemma as a hypothesis under the parent hypothesis, link its check there with tested-by and cite its label on the attack.`;
