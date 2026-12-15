# Rich lines and Erdős #588

Among $n$ points in the real plane with at most $k$ on a line, how many lines contain exactly $k$?
For each fixed $k ≥ 4$, the answer is $o(n^2)$. See [the argument using Neel Sarkar’s paper](https://lemmata-app.vercel.app/erdos-588)
and [sources](references.md). The side investigations below are independent of that short proof.

| Canvas finding                                                         | What you can check                                                                       |
| ---------------------------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| [H157 · A sliding endpoint](findings/cubic-counterexample.md)          | A construction for every $m ≥ 3$. Python verifies 78 instances with rational arithmetic. |
| [H158 · The inner points](findings/inner-cubic-lemma.md)               | A geometric argument with a finite closure computation for $4 ≤ m ≤ 40$.                 |
| [H162 · A common collinear set](findings/common-collinear-set.md)      | Two Lean proofs. The second assumes a geometric bound.                                   |
| [H15 · Many triples through one point](findings/concurrent-triples.md) | A short geometric construction for unrestricted finite subsets of a cubic.               |

## Reproduce the experiments

From this directory, use Python 3.10 or later with assertions enabled. Both scripts use only the standard library.

```sh
python3 python/cubic_counterexample.py
python3 python/cubic_closure.py
```

The first reports rank 10 for every size from 3 through 80. The second checks every size from 4 through 40.
At size 18 it checks 6,936 configurations and reaches 69 inner points in 58 steps.
The closure program checks which labels follow from the eight-to-nine rule. Its geometric justification is in H158.

## Check the Lean proofs

With elan installed, run the following from this directory. The first setup downloads Mathlib and its compiled cache.

```sh
cd lean
lake update
lake exe cache get
lake build
```

The toolchain and Mathlib revision are pinned in [lean-toolchain](lean/lean-toolchain) and [lakefile.toml](lean/lakefile.toml).
Both declarations print their axiom dependencies. Expect only `propext`, `Classical.choice` and `Quot.sound`.
The geometric assumption is an explicit argument to `common_set`, so it does not appear in that list.
