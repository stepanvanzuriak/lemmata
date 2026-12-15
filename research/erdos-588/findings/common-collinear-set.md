# H162 · A common collinear set

Fix distinct horizontal coordinates $x_i$ for $n$ labels. A block is a set of $k$ labels.
A lift chooses heights $y_i$ so that on each prescribed block, $y_i=mx_i+b$ for some slope
and intercept that may depend on the block.

## One lift detects all forced sets

[detecting_lift](../lean/Lift/Detection.lean) finds one lift where every subset lying on a graph
of an affine function does so in **every** lift. The affine function may change with the lift.

The possible heights form a real vector space. For each subset, the condition of being affine cuts out
a linear subspace. Ignore the conditions that already hold everywhere. Only finitely many proper
subspaces remain, and they cannot cover a real vector space. Any choice outside their union works.

## Applying a geometric bound

[common_set](../lean/CommonSet.lean) assumes $k ≥ 4$, $c>0$ and at least $cn^2$ distinct blocks of size $k$.
It also takes a premise named `sarkar`. For these coordinates, every height assignment with at most
$k$ points on any nonvertical line must have fewer than $cn^2$ distinct nonvertical lines containing
at least four points. The file takes this bound at the given size. Establishing when it applies is external.

Suppose no single set of $k+1$ labels is collinear in every lift. The detecting lift then has at most $k$
points on each line. Every block fills its line, so two different blocks cannot use the same line.
This gives at least $cn^2$ lines containing four or more points, a contradiction.

The conclusion fixes **one set of labels before choosing the lift**. The Lean files verify this deduction
and the detecting lift lemma. They do not formalize the geometric bound or the entire proof of Erdős #588.
