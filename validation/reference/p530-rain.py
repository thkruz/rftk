"""Independent reference for test/rain-terrestrial.test.ts. Writes p530-rain-reference.json next to this file.

Run (pinned environment: validation/requirements.txt; mpmath):
    python -I validation/reference/p530-rain.py

Nothing here imports or calls rftk. Equations 32 to 36 of ITU-R P.530-17 section 2.4.1 and the P.530-19 limits are typed
from the rendered pages of the two Recommendations and evaluated at 40 digits. P.530-17: r = 2.5 when the denominator of
equation 32 is below 0.4. P.530-19: f >= 6 GHz, d <= 30 km, R0.01 >= 3 mm/h inside equation 32, no cap.
"""
import json
import os

from mpmath import mp, mpf, exp, log10

mp.dps = 40
OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "p530-rain-reference.json")


def distance_factor(f, d, r001, alpha, rev):
    f, d, r001, alpha = mpf(f), mpf(d), mpf(r001), mpf(alpha)
    if rev == "P.530-19":
        f, d, r001 = max(f, 6), min(d, 30), max(r001, 3)
    den = mpf("0.477") * d ** mpf("0.633") * r001 ** (mpf("0.073") * alpha) * f ** mpf("0.123") - mpf("10.579") * (1 - exp(-mpf("0.024") * d))
    if rev == "P.530-17" and den < mpf("0.4"):
        return mpf("2.5")
    return 1 / den


def scaling(f, p):
    f, p = mpf(f), mpf(p)
    c0 = mpf("0.12") + mpf("0.4") * log10(f / 10) ** mpf("0.8") if f >= 10 else mpf("0.12")
    c1 = mpf("0.07") ** c0 * mpf("0.12") ** (1 - c0)
    c2 = mpf("0.855") * c0 + mpf("0.546") * (1 - c0)
    c3 = mpf("0.139") * c0 + mpf("0.043") * (1 - c0)
    return c1 * p ** (-(c2 + c3 * log10(p)))


factor = []
for rev in ("P.530-17", "P.530-19"):
    for f in (2, 6, 8, 11, 18, 38, 80, 150):
        for d in (0.5, 2, 5, 15, 30, 45, 60):
            for r001 in (2, 3, 22, 42, 100):
                for alpha in (0.8, 1.0, 1.15):
                    factor.append({"rev": rev, "f": f, "d": d, "r001": r001, "alpha": alpha,
                                   "r": float(distance_factor(f, d, r001, alpha, rev))})
time_scaling = []
for f in (1, 6, 9.999, 10, 10.0001, 11, 18, 38, 100, 175):
    for p in (0.001, 0.003, 0.01, 0.03, 0.1, 0.3, 1):
        time_scaling.append({"f": f, "p": p, "ratio": float(scaling(f, p))})

with open(OUT, "w", newline="\n") as fh:
    json.dump({"factor": factor, "timeScaling": time_scaling}, fh, indent=1)
print("wrote p530-rain-reference.json", len(factor), len(time_scaling))
