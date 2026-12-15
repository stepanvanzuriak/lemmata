"""Check the nine-point incidence patterns and closure, assuming Cayley–Bacharach."""

def meet(l1, l2):
    """Labelled common point of window lines l=(i,j) (line a_i b_j c_{i+j}), or None."""
    (i, j), (p, q) = l1, l2
    assert l1 != l2
    if i == p:
        return ("a", i)
    if j == q:
        return ("b", j)
    if i + j == p + q:
        return ("c", i + j)
    return None


def config(p, q, u, v, m):
    X = [(u, v + p), (u + p, v + q), (u + q, v)]
    Y = [(u, v + q), (u + p, v), (u + q, v + p)]
    lines = X + Y
    assert len(set(lines)) == 6
    assert all(0 <= i < m and 0 <= j < m for i, j in lines)
    pts = [meet(x, y) for x in X for y in Y]
    assert all(pt is not None for pt in pts), (p, q, u, v)
    assert len(set(pts)) == 9, (p, q, u, v)
    G = frozenset(pts)
    assert G == frozenset(
        [
            ("a", u),
            ("a", u + p),
            ("a", u + q),
            ("b", v),
            ("b", v + p),
            ("b", v + q),
            ("c", u + v + p),
            ("c", u + v + q),
            ("c", u + v + p + q),
        ]
    )
    return G


def check(m):
    cfgs = [
        config(p, q, u, v, m)
        for p in range(1, m)
        for q in range(p + 1, m)
        for u in range(m - q)
        for v in range(m - q)
    ]
    assert cfgs
    G0, G1 = config(1, 2, 0, 0, m), config(1, 2, 0, 1, m)
    assert len(G0 & G1) == 7
    known = set(G0 | G1)
    steps = 0
    changed = True
    while changed:
        changed = False
        for G in cfgs:
            if len(G - known) == 1:
                known |= G
                steps += 1
                changed = True
    inner = (
        {("a", i) for i in range(m)}
        | {("b", j) for j in range(m)}
        | {("c", k) for k in range(1, 2 * m - 2)}
    )
    assert len(inner) == 4 * m - 3
    missing = inner - known
    assert not missing, f"m={m}: inner points not reached: {sorted(missing)}"
    assert ("c", 0) not in known and (
        "c",
        2 * m - 2,
    ) not in known  # sanity: end points never reached
    return len(cfgs), steps


if not __debug__:
    raise RuntimeError("Run with Python assertions enabled")

for m in range(4, 41):
    n, s = check(m)
    if m in (4, 5, 10, 18, 40):
        print(
            f"m={m}: {n} configurations verified, closure reached all {4 * m - 3} inner points in {s} CB steps"
        )
print("PASSED for 4 <= m <= 40 (including m = 18)")
