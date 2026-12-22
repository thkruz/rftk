"""Independent reference for test/f699-pattern.test.ts. Writes f699-pattern-reference.json next to this file.

Run (pinned environment: validation/requirements.txt; mpmath):
    python -I validation/reference/f699-pattern.py

Nothing here imports or calls rftk. Every expression is typed from the printed Recommendation F.699-9 (recommends 2.1.1, 2.1.2, 2.2.1, 2.2.2, 2.3 with G1, phi_m, phi_r, phi_s),
evaluated at 40 digits. Each pattern is a list of (upper bound, expression) pairs read in printed order, unlike the closed
branches of the code under test.
"""
import json
import os

from mpmath import mp, mpf, sqrt, log10, cos, sin, pi

mp.dps = 40
OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "f699-pattern-reference.json")


def first_match(phi, rows):
    for upper, inclusive, fn in rows:
        if phi < upper or (inclusive and phi == upper):
            return fn()
    raise ValueError("no range")


# ---- F.699-9 -----------------------------------------------------------------------------------
def f699(f, r, gmax, phi):
    r = mpf(r)
    g1 = 2 + 15 * log10(r)
    phim = 20 / r * sqrt(gmax - g1)
    phir = mpf("15.85") * r ** mpf("-0.6")
    phis = mpf("144.5") * r ** mpf("-0.2")
    main = lambda: gmax - mpf("2.5e-3") * (r * phi) ** 2
    rows = [(phim, False, main)]
    f = mpf(f)
    if f < 1:                                              # 2.3
        rows += [(100 / r, False, lambda: g1), (phis, False, lambda: 52 - 10 * log10(r) - 25 * log10(phi)),
                 (mpf(180), True, lambda: -2 - 5 * log10(r))]
    elif r > 100 and f <= 70:                              # 2.1.1
        rows += [(phir, False, lambda: g1), (mpf(48), False, lambda: 32 - 25 * log10(phi)), (mpf(180), True, lambda: mpf(-10))]
    elif r > 100:                                          # 2.1.2
        rows += [(phir, False, lambda: g1), (mpf(120), False, lambda: 32 - 25 * log10(phi)), (mpf(180), True, lambda: mpf(-20))]
    elif f <= 70:                                          # 2.2.1
        rows += [(100 / r, False, lambda: g1), (mpf(48), False, lambda: 52 - 10 * log10(r) - 25 * log10(phi)),
                 (mpf(180), True, lambda: 10 - 10 * log10(r))]
    else:                                                  # 2.2.2
        rows += [(100 / r, False, lambda: g1), (mpf(120), False, lambda: 52 - 10 * log10(r) - 25 * log10(phi)),
                 (mpf(180), True, lambda: -10 * log10(r))]
    return first_match(phi, rows)


f699_cases = []
for f in ["0.15", "0.5", "1", "2", "6", "11", "38", "70", "71", "80", "86", "150", "174.8"]:
    for r in ["0.7", "2", "10", "50", "100", "101", "300", "1000"]:
        rr = mpf(r)
        if mpf(f) < 1 and not rr > mpf("0.63"):
            continue
        gmax = 20 * log10(rr) + mpf("7.7")                 # recommends 3 estimate, used here only as a test input
        g1 = 2 + 15 * log10(rr)
        if gmax < g1:
            continue
        for phi in ["0", "0.05", "0.3", "1", "2", "5", "10", "20", "40", "47.9", "48", "60", "100", "119.9", "120", "150", "180"]:
            p = mpf(phi)
            if p == 0:
                v = gmax
            else:
                v = f699(f, rr, gmax, p)
            f699_cases.append({"f": float(f), "r": float(rr), "gmax": float(gmax), "phi": float(p), "gain": float(v)})

with open(OUT, "w") as fh:
    json.dump({"f699": f699_cases}, fh, indent=1)
print("wrote f699-pattern-reference.json", len(f699_cases))
