"""Independent reference for test/s672-patterns.test.ts. Writes s672-patterns-reference.json next to this file.

Run (pinned environment: validation/requirements.txt; mpmath):
    python -I validation/reference/s672-patterns.py

Nothing here imports or calls rftk. Every expression is typed from the printed Recommendation S.672-4 (recommends 1 Table 1 factor a and eqs 1 to 4b; recommends 2.1, 2.2, 2.3),
evaluated at 40 digits. Each pattern is a list of (upper bound, expression) pairs read in printed order, unlike the closed
branches of the code under test.
"""
import json
import os

from mpmath import mp, mpf, sqrt, log10, cos, sin, pi

mp.dps = 40
OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "s672-patterns-reference.json")


def first_match(phi, rows):
    for upper, inclusive, fn in rows:
        if phi < upper or (inclusive and phi == upper):
            return fn()
    raise ValueError("no range")


# ---- S.672-4 -----------------------------------------------------------------------------------
def s672_a(ln, z):
    z = mpf(z)
    return mpf("2.58") * sqrt(1 - (1 if ln == -20 else mpf("0.8")) * log10(z))


a_cases = [{"ln": ln, "z": z, "a": float(s672_a(ln, z))} for ln in (-20, -25) for z in (1, 1.2, 1.5, 2, 3, 5, 9)]
a_cases.append({"ln": -25, "z": 15, "a": float(s672_a(-25, 15))})


def s672_single(gm, psib, ln, z, psi):
    gm, psib, psi, z = mpf(gm), mpf(psib), mpf(psi), mpf(z)
    a, b, alpha, lf = s672_a(ln, z), mpf("6.32"), 2, 0
    x = gm + ln + 25 * log10(b * psib)
    y = b * psib * mpf(10) ** (mpf("0.04") * (gm + ln - lf))
    lb = max(15 + ln + mpf("0.25") * gm + 5 * log10(z), 0)
    rows = [(a * psib, True, lambda: gm - 3 * (psi / psib) ** alpha),
            (mpf("0.5") * b * psib, True, lambda: gm + ln + 20 * log10(z)),
            (b * psib, True, lambda: gm + ln),
            (y, True, lambda: x - 25 * log10(psi)),
            (mpf(90), True, lambda: mpf(lf)),
            (mpf(180), True, lambda: lb)]
    return first_match(psi, rows)


single_cases = []
for ln in (-20, -25):
    for z in (1, 1.5, 2, 4):
        for psi in (0.1, 0.5, 0.9, 1, 1.5, 2.5, 3, 4, 8, 12, 25, 60, 90, 120, 180):
            single_cases.append({"gm": 32, "psib": 0.9, "ln": ln, "z": z, "psi": psi,
                                 "gain": float(s672_single(32, 0.9, ln, z, psi))})


def s672_21(delta, fdp, ge, d, lam, dpsi):
    delta, fdp, ge, dpsi = mpf(delta), mpf(fdp), mpf(ge), mpf(dpsi)
    dl = mpf(d) / mpf(lam)
    gep = ge + mpf("3.0")
    psi0 = 72 / dl
    q = mpf(10) ** (mpf("0.000075") * (delta - mpf(1) / 2) ** 2 / ((fdp ** 2 + mpf("0.02")) ** 2))
    t = dpsi / psi0
    rows = [(mpf("0.8904") * q, True, lambda: gep + mpf("0.256") - mpf("13.065") * (dpsi / (q * psi0) + mpf("0.5")) ** 2),
            (mpf("1.9244") * q, True, lambda: gep - 25),
            (18 / psi0, True, lambda: gep - 25 + 20 * log10(mpf("1.9244") * q * psi0 / dpsi))]
    return first_match(t, rows)


def s672_b(S, fd, d, lam):
    dl = mpf(d) / mpf(lam)
    b0 = mpf("2.05") + mpf("0.5") * (mpf(fd) - 1) + mpf("0.0025") * dl
    db = mpf("1.65") * dl ** mpf("-0.55")
    return b0 - (mpf(S) - mpf("1.25")) * db, dl


def s672_22(S, fd, ge, d, lam, dpsi):
    b, dl = s672_b(S, fd, d, lam)
    ge, dpsi = mpf(ge), mpf(dpsi)
    psib = 36 / dl
    c = sqrt(1 + 22 / b) - 1
    rows = [(c * psib, True, lambda: ge - b * ((1 + dpsi / psib) ** 2 - 1)),
            ((c + mpf("4.5")) * psib, True, lambda: ge - 22),
            (mpf(18), True, lambda: ge - 22 + 20 * log10((c + mpf("4.5")) * psib / dpsi))]
    return first_match(dpsi, rows)


def s672_23(S, fd, ge, d, lam, dpsi):
    b, dl = s672_b(S, fd, d, lam)
    ge, dpsi = mpf(ge), mpf(dpsi)
    psib = 36 / dl
    c = sqrt(1 + 17 / b) - 1
    rows = [(c * psib, True, lambda: ge - b * ((1 + dpsi / psib) ** 2 - 1)),
            ((c + 1) * psib, True, lambda: ge - 17 + mpf("18.7012") * log10(cos((dpsi - c * psib) / psib))),
            ((c + mpf("4.5")) * psib, True, lambda: ge - 22),
            (mpf(18), True, lambda: ge - 22 + 20 * log10((c + mpf("4.5")) * psib / dpsi))]
    return first_match(dpsi, rows)


multi = []
for (d, lam) in [(2.5, 0.075), (1.8, 0.0268)]:
    for dpsi in [0, 0.05, 0.2, 0.5, 1, 2, 3, 5, 8, 12, 18]:
        for delta, fdp in [(0.5, 0.6), (2.0, 0.8), (3.5, 1.0)]:
            multi.append({"method": "classA-delta", "d": d, "lam": lam, "delta": delta, "fdp": fdp, "ge": 30, "dpsi": dpsi,
                          "gain": float(s672_21(delta, fdp, 30, d, lam, dpsi))})
        for S, fd in [(5, 0.8), (7, 1.0), (10, 1.2)]:
            if s672_b(S, fd, d, lam)[0] > 0:
                multi.append({"method": "classA-S", "d": d, "lam": lam, "S": S, "fd": fd, "ge": 30, "dpsi": dpsi,
                              "gain": float(s672_22(S, fd, 30, d, lam, dpsi))})
        for S, fd in [(0, 0.8), (1.5, 1.0), (4, 1.2), (6, 0.9)]:
            if s672_b(S, fd, d, lam)[0] > 0:
                multi.append({"method": "classB", "d": d, "lam": lam, "S": S, "fd": fd, "ge": 30, "dpsi": dpsi,
                              "gain": float(s672_23(S, fd, 30, d, lam, dpsi))})

with open(OUT, "w") as fh:
    json.dump({"s672A": a_cases, "s672Single": single_cases, "s672Multi": multi}, fh, indent=1)
print("wrote s672-patterns-reference.json", len(multi))
