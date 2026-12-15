"""Check the sliding endpoint construction with exact rational arithmetic."""

from fractions import Fraction as F


def rank(rows):
    M = [r[:] for r in rows]
    rk = 0
    for c in range(len(M[0])):
        p = next((i for i in range(rk, len(M)) if M[i][c] != 0), None)
        if p is None:
            continue
        M[rk], M[p] = M[p], M[rk]
        for i in range(len(M)):
            if i != rk and M[i][c] != 0:
                f = M[i][c] / M[rk][c]
                M[i] = [x - f * y for x, y in zip(M[i], M[rk])]
        rk += 1
    return rk


def monos(pts):
    return [[x**p * y**q for p in range(4) for q in range(4 - p)] for x, y in pts]


if not __debug__:
    raise RuntimeError("Run with Python assertions enabled")

tested = 0
for m in range(3, 81):
    al, be = F(1, 7), F(1, 3)
    pt = lambda t: (t, t**3)
    A = [pt(al + i) for i in range(m)]
    B = [pt(be + j) for j in range(m)]
    C = [pt(-(al + be + k)) for k in range(2 * m - 1)]
    # sanity: unmodified configuration lies on y = x^3 (rank 9)
    assert rank(monos(A + B + C)) == 9
    C[0] = (A[0][0] + 2 * (B[0][0] - A[0][0]), A[0][1] + 2 * (B[0][1] - A[0][1]))
    pts = A + B + C
    assert C[0][1] != C[0][0] ** 3, "c0 should be off the cubic"
    assert len(set(pts)) == 4 * m - 1, f"points not distinct at m={m}"
    lines = set()
    for i in range(m):
        for j in range(m):
            a, b, c = A[i], B[j], C[i + j]
            assert (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]) == 0, (
                f"not collinear {(m, i, j)}"
            )
            L = (a[1] - b[1], b[0] - a[0], a[0] * b[1] - a[1] * b[0])
            s = next(x for x in L if x != 0)
            lines.add(tuple(x / s for x in L))
    assert len(lines) == m * m, f"lines not distinct at m={m}"
    r = rank(monos(pts))
    assert r == 10, f"points lie on a cubic at m={m}"
    tested += 1
assert tested == 78
print(
    f"Sliding endpoint counterexample verified for m = 3..80 ({tested} cases): premises hold, cubic-monomial rank 10."
)
