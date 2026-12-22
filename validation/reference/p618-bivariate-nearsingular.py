"""Independent reference for the near-singular cases of bivariateNormalUpperTail (test/rain-scaling-diversity.test.ts).
Writes p618-bivariate-nearsingular-reference.json next to this file.

Run (pinned environment: validation/requirements.txt; mpmath):
    python -I validation/reference/p618-bivariate-nearsingular.py

Nothing here imports or calls rftk. L(h, k, rho) = P(X > h, Y > k) is the conditioning integral
L = integral_h^inf phi(x) Q((k - rho x) / sqrt(1 - rho^2)) dx, evaluated at 40 digits with break points at the
steep part of Q, together with the marginals Q(h), Q(k) from erfc.
"""
import json
import os

from mpmath import mp, mpf, erfc, exp, pi, quad, sqrt, inf

mp.dps = 40
OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "p618-bivariate-nearsingular-reference.json")


def Q(x):
    return erfc(x / sqrt(2)) / 2


def phi(x):
    return exp(-x * x / 2) / sqrt(2 * pi)


def upper(h, k, rho):
    h, k, rho = mpf(h), mpf(k), mpf(rho)
    s = sqrt(1 - rho * rho)
    x0 = k / rho if rho != 0 else k
    width = s / abs(rho) if rho != 0 else 1
    pts = [h]
    for m in (-40, -10, -3, -1, 0, 1, 3, 10, 40):
        p = x0 + m * width
        if p > pts[-1]:
            pts.append(p)
    pts.append(max(pts[-1], h) + 40)
    return quad(lambda x: phi(x) * Q((k - rho * x) / s), pts)


cases = []
grid = [
    (1, mpf("1.00001"), 1 - mpf(2) ** -53),
    (1, 1, 1 - mpf(10) ** -12),
    (1, mpf("1.00001"), 1 - mpf(10) ** -10),
    (0.5, 2, 1 - mpf(10) ** -9),
    (-0.7, 1.3, 1 - mpf(10) ** -9),
    (2.5, 2.5, 1 - mpf(10) ** -14),
    (0, 0, 1 - mpf(10) ** -13),
    (1, 1, 1 - mpf(10) ** -6),
    (1, mpf("1.00001"), -(1 - mpf(2) ** -53)),
    (-1, -mpf("1.00001"), -(1 - mpf(2) ** -53)),
    (-0.5, -0.5, -(1 - mpf(10) ** -10)),
    (0.2, -0.1, -(1 - mpf(10) ** -12)),
    (-2, 1, 1 - mpf(10) ** -9),
]
for h, k, rho in grid:
    # round rho to the double that the test will pass
    rho_d = float(rho)
    h_d, k_d = float(h), float(k)
    cases.append({"h": h_d, "k": k_d, "rho": rho_d, "value": mp.nstr(upper(h_d, k_d, rho_d), 30),
                  "qh": mp.nstr(Q(mpf(h_d)), 30), "qk": mp.nstr(Q(mpf(k_d)), 30)})
json.dump({"cases": cases}, open(OUT, "w"), indent=1)
print(len(cases), "cases")
