# H157 · A sliding endpoint

Take $4m-1$ distinct points in the real projective plane, labelled $a_i,b_j$ for $0 ≤ i,j < m$
and $c_s$ for $0 ≤ s ≤ 2m-2$. Each line $a_i b_j$ must pass through $c_{i+j}$, and all
$m^2$ lines must be distinct. Must one cubic contain every point?

**No, for every $m ≥ 3$.** The label $c_0$ occurs only when $i=j=0$. It can move along one line.
The subtlety is ruling out a different cubic through the modified configuration.

## An explicit construction

Write $P(t)=(t,t^3)$, $u=1/7$ and $v=1/3$. Start with

$$
a_i=P(u+i),\qquad b_j=P(v+j),\qquad c_s=P(-u-v-s).
$$

The parameters are distinct by their signs and fractional parts. Three distinct parameters summing to
zero give collinear points. Indeed, the line through the first two intersects the curve at roots of
$t^3-rt-s=0$ for some slope $r$ and intercept $s$, so the third root is minus their sum.
Each line contains exactly one original point from each family, hence two different pairs give different lines.

Replace $c_0$ by $2b_0-a_0$ in affine coordinates. It stays on the required line. Its first coordinate
$2v-u$ differs from all three original intersection parameters, so the replacement is off the curve.

If a nonzero cubic vanished on the new set, its affine polynomial $F$ would give a polynomial
$F(t,t^3)$ of degree at most nine with $4m-2 ≥ 10$ distinct roots. It vanishes identically.
Division by $y-x^3$ now gives zero remainder, so $F$ is a constant multiple of $y-x^3$.
That contradicts the moved point.

[The exact check](../python/cubic_counterexample.py) evaluates the ten monomials of degree at most three.
Moving the point raises the matrix rank from nine to ten, leaving no nonzero cubic in its kernel.
The [next question](inner-cubic-lemma.md) drops both exceptional endpoints.
