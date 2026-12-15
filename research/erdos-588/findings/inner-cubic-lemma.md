# H158 · The inner points

Keep the [H157 incidence assumptions](cubic-counterexample.md). For $4 ≤ m ≤ 40$ there is a nonzero
homogeneous cubic vanishing at every $a_i,b_j$ and every $c_s$ with $1 ≤ s ≤ 2m-3$.
The cubic may be reducible. The range here is exactly the range checked.

## A rule on nine points

Write $L_{ij}=a_i b_j$. Take integers $0<p<q$ and offsets $0 ≤ u,v < m-q$.
Build two cubics, each a union of three lines, using the following index pairs shifted by $(u,v)$.

| First cubic | Second cubic |
| ----------- | ------------ |
| $(0,p)$     | $(0,q)$      |
| $(p,q)$     | $(p,0)$      |
| $(q,0)$     | $(q,p)$      |

All six lines are distinct. Crossing each line in the first column with each in the second gives nine
distinct labelled points. Equal first indices give an $a$, equal second indices a $b$, and equal sums a $c$.
Denote this set by $G(p,q,u,v)$. Its indices are

- $u,u+p,u+q$ for the three $a$ points,
- $v,v+p,v+q$ for the three $b$ points,
- $u+v+p,u+v+q,u+v+p+q$ for the three $c$ points.

By [Cayley–Bacharach](../references.md), any cubic containing eight of these points contains the ninth.

## Starting and propagating

The sets $G(1,2,0,0)$ and $G(1,2,0,1)$ share seven points. Choose those seven and one more
from each set. Nine homogeneous linear conditions on ten cubic coefficients leave a nonzero solution.
Apply the rule once in each set. The same cubic now contains their union of eleven points.

[The closure check](../python/cubic_closure.py) enumerates every admissible configuration and verifies
the nine intersections by label. Starting with the union, it repeatedly adds the one missing point
of any set with eight known points. Each addition preserves membership in the chosen cubic.
For every tested size it reaches all $4m-3$ inner points and neither endpoint. For example, at $m=4$
it adds two points to the initial eleven. No extrapolation beyond the computed range is needed.
