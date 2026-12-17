"""Independent reference for test/lc-bandstop.test.ts. Writes lc-bandstop-reference.json next to this file.

Run: python -I validation/reference/lc-bandstop.py        (mpmath only, 40 digits)

Nothing here imports or calls rftk. Written from the source text, not from the implementation.

Published equation (Chatterjee, Electrical Circuit Analysis and Network Theory, AICTE 2022, section 8.4.1, printed
pp. 292-293): the band-stop mapping Omega = BW w / (w^2 - w0^2), S = BW s / (s^2 + w0^2), with the recipe
  1. an inductor L becomes a capacitor 1/(L BW) in parallel with an inductor BW L / w0^2;
  2. a capacitor C becomes an inductor 1/(C BW) in series with a capacitor BW C / w0^2;
  3. impedance scaling: resistors and inductors times Z0, capacitors divided by Z0.
Prototype: Butterworth with equal terminations, g_k = 2 sin((2k-1) pi / (2 n)), series element first (Example 8.6,
printed p. 294: n = 4, w0 = 2 pi 900 MHz, BW = 2 pi 5 MHz, Z0 = 50 ohm). Full-precision g_k are used, not the rounded
table: rounding the prototype to three decimals changes the transformed values.

Derived response check (not printed): the ABCD chain of the transformed ladder, with equal terminations, has
|S21|^2 = |2 / (A + B/Z0 + C Z0 + D)|^2 = 1/(1 + Omega^(2n)) with Omega the mapped frequency of the prototype.

Printed-value check: each printed schematic value must equal the exact value rounded to its printed digits (standard
rounding, round half to even is never reached). Anything else is recorded as a suspected publication error.
"""
import json
import os

from mpmath import mp, mpf, mpc, sin, pi, sqrt, floor, log10, nstr

mp.dps = 40
OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "lc-bandstop-reference.json")


def prototype(n):
    return [2 * sin((2 * k - 1) * pi / (2 * n)) for k in range(1, n + 1)]


def bandstop(g, first, z0, f0, bw):
    """List of (placement, L, C) in SI. L-position (series) elements become a parallel LC, shunt ones a series LC."""
    w0 = 2 * pi * mpf(f0)
    b = 2 * pi * mpf(bw)
    z0 = mpf(z0)
    out = []
    for i, gk in enumerate(g):
        series = (i % 2 == 0) == (first == "series")
        if series:  # prototype inductor gk
            out.append(("series", z0 * b * gk / w0**2, 1 / (z0 * gk * b)))
        else:  # prototype capacitor gk
            out.append(("shunt", z0 / (b * gk), b * gk / (z0 * w0**2)))
    return out


def power(branches, z0, f):
    s = mpc(0, 2 * pi * mpf(f))
    a, b, c, d = mpc(1), mpc(0), mpc(0), mpc(1)
    for place, L, C in branches:
        if place == "series":
            z = 1 / (1 / (s * L) + s * C)
            b, d = a * z + b, c * z + d
        else:
            y = 1 / (s * L + 1 / (s * C))
            a, c = a + b * y, c + d * y
    t = 2 / (a + b / z0 + c * z0 + d)
    return abs(t) ** 2


def round_to(x, digits_unit):
    """Standard rounding of x to a multiple of digits_unit."""
    return floor(x / digits_unit + mpf(1) / 2) * digits_unit


# Example 8.6 printed values: (unit, printed value, quantity) in SI.
PRINTED = [
    ("series", "L", mpf("1e-12"), mpf("37.6"), "pH"),
    ("series", "C", mpf("1e-12"), mpf("832"), "pF"),
    ("shunt", "L", mpf("1e-9"), mpf("861"), "nH"),
    ("shunt", "C", mpf("1e-15"), mpf("36.3"), "fF"),
    ("series", "L", mpf("1e-12"), mpf("90.8"), "pH"),
    ("series", "C", mpf("1e-12"), mpf("345"), "pF"),
    ("shunt", "L", mpf("1e-6"), mpf("2.08"), "uH"),
    ("shunt", "C", mpf("1e-15"), mpf("15"), "fF"),
]
# unit size of the printed last digit (SI): 0.1 pH, 1 pF, 1 nH, 0.1 fF, 0.1 pH, 1 pF, 0.01 uH, 1 fF
PLACE = [mpf("1e-13"), mpf("1e-12"), mpf("1e-9"), mpf("1e-16"), mpf("1e-13"), mpf("1e-12"), mpf("1e-8"), mpf("1e-15")]
UNIT = {"pH": mpf("1e-12"), "pF": mpf("1e-12"), "nH": mpf("1e-9"), "fF": mpf("1e-15"), "uH": mpf("1e-6")}

ex = bandstop(prototype(4), "series", 50, 900e6, 5e6)
printed = []
for pos, (place, L, C) in enumerate(ex, 1):
    for kind, val in (("L", L), ("C", C)):
        idx = len(printed)
        pl, kd, _, pv, un = PRINTED[idx]
        assert pl == place and kd == kind
        pv_si = pv * UNIT[un]
        rounded = round_to(val, PLACE[idx])
        printed.append(
            {
                "position": pos,
                "branch": place,
                "quantity": kind,
                "printed": nstr(pv_si, 6),
                "printedText": f"{nstr(pv, 6)} {un}",
                "lastDigit": nstr(PLACE[idx], 3),
                "exact": nstr(val, 30),
                "roundedExact": nstr(rounded, 12),
                "passes": bool(abs(rounded - pv_si) < PLACE[idx] / 1000),
            }
        )

cases = []
specs = [
    ("example-8.6", 4, "series", 50, 900e6, 5e6),
    ("n3-series-first", 3, "series", 75, 1.5e9, 36e6),
    ("n5-shunt-first", 5, "shunt", 50, 400e6, 20e6),
    ("n2-shunt-first", 2, "shunt", 50, 100e6, 10e6),
    ("n1-series-first", 1, "series", 300, 10e6, 1e6),
    ("n6-wide", 6, "series", 50, 1e9, 800e6),
]
for name, n, first, z0, f0, bw in specs:
    g = prototype(n)
    br = bandstop(g, first, z0, f0, bw)
    f0m, bwm = mpf(f0), mpf(bw)
    # exact edges: Omega = +-1, w^2 -+ BW w - w0^2 = 0 -> positive roots f = (+-B + sqrt(B^2 + 4 f0^2)) / 2
    root = sqrt(bwm**2 + 4 * f0m**2)
    lo, hi = (root - bwm) / 2, (root + bwm) / 2
    fs = [lo, hi, f0m * mpf("0.5"), f0m * mpf("0.9"), f0m - bwm, f0m + bwm / 3, f0m * mpf("1.1"), f0m * 2, f0m / 100, f0m * 50]
    if name == "example-8.6":
        fs += [f0m * (1 - mpf("1e-5")), f0m * (1 + mpf("1e-4"))]
    pts = []
    for f in fs:
        if f <= 0:
            continue
        p = power(br, z0, f)
        om = abs(bwm * f / (f**2 - f0m**2)) if f != f0m else None
        pts.append({"f": nstr(f, 30), "power": nstr(p, 30), "powerFromOmega": nstr(1 / (1 + om ** (2 * n)), 30)})
    cases.append(
        {
            "name": name,
            "order": n,
            "firstElement": first,
            "impedanceOhm": z0,
            "centreHz": f0,
            "bandwidthHz": bw,
            "prototype": [nstr(x, 30) for x in g],
            "branches": [{"branch": p, "inductanceH": nstr(L, 30), "capacitanceF": nstr(C, 30)} for p, L, C in br],
            "points": pts,
        }
    )

# the check that the two independent routes inside this script agree (ABCD chain vs mapped Butterworth magnitude)
worst = max(abs(mpf(p["power"]) - mpf(p["powerFromOmega"])) / mpf(p["powerFromOmega"]) for c in cases for p in c["points"] if mpf(p["powerFromOmega"]) > mpf("1e-25"))
assert worst < mpf("1e-20"), worst

with open(OUT, "w", newline="\n") as fh:
    json.dump({"mpmath": __import__("mpmath").__version__, "printed": printed, "cases": cases, "abcdVsMappedWorstRel": nstr(worst, 5)}, fh, indent=1)
print("wrote", OUT, "worst rel", nstr(worst, 5))
for p in printed:
    print(p["position"], p["branch"], p["quantity"], p["printedText"], p["exact"][:14], p["roundedExact"], p["passes"])
