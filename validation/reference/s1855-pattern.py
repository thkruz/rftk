"""Independent reference for test/s1855-pattern.test.ts. Writes s1855-pattern-reference.json next to this file.

Run (pinned environment: validation/requirements.txt; mpmath):
    python -I validation/reference/s1855-pattern.py

Nothing here imports or calls rftk. Every expression is typed from the printed Recommendation S.1855-0 (recommends 2.1 and 2.2 (G(phi) ranges, phi_min), Annex 1 equations (1) and (2)),
evaluated at 40 digits. Each pattern is a list of (upper bound, expression) pairs read in printed order, unlike the closed
branches of the code under test.
"""
import json
import os

from mpmath import mp, mpf, sqrt, log10, cos, sin, pi

mp.dps = 40
OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "s1855-pattern-reference.json")


def first_match(phi, rows):
    for upper, inclusive, fn in rows:
        if phi < upper or (inclusive and phi == upper):
            return fn()
    raise ValueError("no range")


# ---- S.1855-0 ----------------------------------------------------------------------------------
def s1855_phimin(r):
    return max(mpf("15.85") * r ** mpf("-0.6"), mpf(118) * r ** mpf("-1.06"))


def s1855(r, phi, theta_deg):
    s2 = 0 if theta_deg is None else sin(mpf(theta_deg) * pi / 180) ** 2
    rows = [
        (mpf(7), True, lambda: 29 + 3 * s2 - 25 * log10(phi)),
        (mpf("9.2"), True, lambda: mpf("7.9") + (3 * s2) * ((mpf("9.2") - phi) / mpf("2.2"))),
    ]
    if r >= mpf("46.8"):
        rows += [(mpf(48), True, lambda: 32 - 25 * log10(phi)), (mpf(180), True, lambda: mpf(-10))]
    else:
        rows += [(mpf("30.2"), True, lambda: 32 - 25 * log10(phi)), (mpf(70), True, lambda: mpf(-5)),
                 (mpf(180), True, lambda: mpf(0))]
    return first_match(phi, rows)


s1855_cases = []
for r in ["15", "20", "30", "46.7", "46.8", "60", "100", "300", "1000"]:
    r = mpf(r)
    pm = s1855_phimin(r)
    for th in [None, 0, 30, 90]:
        for phi in [pm * mpf("1.0000001"), pm * mpf("1.5"), mpf(3), mpf(7), mpf("7.5"), mpf("9.2"), mpf(10), mpf(30), mpf("30.2"), mpf("30.3"),
                    mpf(48), mpf("48.5"), mpf(70), mpf("70.5"), mpf(120), mpf(180)]:
            if phi < pm:
                continue
            s1855_cases.append({"r": float(r), "phi": float(phi), "theta": th, "gain": float(s1855(r, phi, th))})
s1855_phimin_cases = [{"r": float(r), "phiMin": float(s1855_phimin(mpf(r)))} for r in [15, 25, 46.8, 80, 100, 500, 2000]]

# eq. (1) and (2)
eq1 = []
for g, lam, eta in [(10000, "0.075", "0.65"), (500, "0.1", "0.7"), (3e5, "0.0107", "0.55")]:
    eq1.append({"gLinear": g, "lambdaM": float(lam), "eta": float(eta),
                "dEq": float(sqrt(mpf(g) / mpf(eta)) * mpf(lam) / pi)})
eq2 = []
for dgso, deq in [("1.8", "1.2"), ("2.4", "2.4"), ("1.2", "0.9"), ("3.0", "2.0")]:
    dgso, deq = mpf(dgso), mpf(deq)
    K = (dgso / deq) ** 2
    for th in [0, 15, 45, 90, 135, 180]:
        t = mpf(th) * pi / 180
        D = (dgso / K) / sqrt(sin(t) ** 2 + (1 / K) ** 2 * cos(t) ** 2)
        eq2.append({"dGso": float(dgso), "dEq": float(deq), "theta": th, "d": float(D)})

with open(OUT, "w") as fh:
    json.dump({"s1855": s1855_cases, "s1855PhiMin": s1855_phimin_cases, "s1855Eq1": eq1, "s1855Eq2": eq2}, fh, indent=1)
print("wrote s1855-pattern-reference.json", len(s1855_cases))
