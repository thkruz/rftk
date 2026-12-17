"""Independent reference for test/diffraction-string.test.ts. Writes p526-stretched-string-reference.json next to this file.

Run: python -I validation/reference/p526-stretched-string.py

Nothing here imports or calls rftk, and it does not use the convex-hull equivalence. It evaluates ITU-R P.526-16
section 4.4 equation 44 literally, with exact rational arithmetic (fractions.Fraction on the exact binary value of every
input):
    e_i = (h_i - h_s) / d_si - d_si / (2 a_e)
Starting at the transmitter, the next string point is the sample i > s with the highest e_i; on an exact tie the nearest
such sample is taken (implementation policy, the Recommendation is silent). The search ends at the receiver. String
points that are consecutive profile samples, other than the terminals, spaced 250 m or less apart, form one obstruction
(w, x, y, z of Fig. 14). Profiles are synthetic (seeded random numbers and hand-built tie cases); no ITU data.
"""
import json
import os
import random
from fractions import Fraction as F

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, "p526-stretched-string-reference.json")


def string_points(d, h, a):
    d = [F(x) for x in d]
    h = [F(x) for x in h]
    a = F(a)
    n = len(d)
    s = 0
    pts = [0]
    while s < n - 1:
        best, best_e = None, None
        for i in range(s + 1, n):
            dsi = d[i] - d[s]
            e = (h[i] - h[s]) / dsi - dsi / (2 * a)  # eq 44
            if best is None or e > best_e:  # strict: ties keep the nearest
                best, best_e = i, e
        s = best
        pts.append(s)
    return pts


def obstructions(d, pts, unit_m):
    n = len(d)
    inner = [i for i in pts if 0 < i < n - 1]
    out = []
    k = 0
    while k < len(inner):
        last = k
        while last + 1 < len(inner) and inner[last + 1] == inner[last] + 1 and (
            (F(d[inner[last + 1]]) - F(d[inner[last]])) * F(unit_m) <= 250
        ):
            last += 1
        x, y = inner[k], inner[last]
        out.append({"w": pts[pts.index(x) - 1], "x": x, "y": y, "z": pts[pts.index(y) + 1], "p": x - 1, "q": y + 1,
                    "singlePoint": x == y})
        k = last + 1
    return out


def case(name, d, h, a, unit_m):
    pts = string_points(d, h, a)
    return {"name": name, "distances": d, "heights": h, "effectiveEarthRadius": a, "lengthUnitM": unit_m,
            "stringPoints": pts, "obstructions": obstructions(d, pts, unit_m)}


cases = []
rng = random.Random(526016)
for c in range(40):
    n = rng.randint(2, 60)
    step = rng.choice([0.05, 0.1, 0.2, 0.25, 0.5, 1.0, 2.5])
    d = [0.0]
    for _ in range(n - 1):
        d.append(round(d[-1] + step * rng.choice([1, 1, 1, 0.5, 2]), 6))
    h = [round(rng.uniform(0, 400) + (80 if rng.random() < 0.1 else 0), 3) for _ in range(n)]
    a = round(rng.choice([4 / 3, 1, 2, 1e9 / 6371]) * 6371, 3)  # km, heights in m: convert below
    # eq 44 needs one unit: heights in km here
    hk = [x / 1000 for x in h]
    cases.append(case(f"random {c}", d, hk, a, 1000))
# metres variant: unit 1 m
for c in range(10):
    n = rng.randint(3, 40)
    d = [float(i * rng.choice([100, 250, 300])) for i in range(n)]
    d = sorted(set(d))
    h = [round(rng.uniform(0, 200), 2) for _ in d]
    cases.append(case(f"metres {c}", d, h, 8495000.0, 1))
# exact ties (dyadic numbers, a_e = 8192): flat chord of the parabola h = d^2 / (2 a) is collinear in the transformed space
a = 8192.0
d = [0.0, 1.0, 2.0, 3.0, 4.0, 5.0, 6.0]
cases.append(case("tie: all samples on the line of sight curve", d, [x * x / (2 * a) for x in d], a, 1000))
# three collinear contacts in transformed space between lower terminals
h = [0.0, 0.5 + 1 / (2 * a), 1.0 + 4 / (2 * a), 1.5 + 9 / (2 * a), 0.0 + 16 / (2 * a), 0.0 + 25 / (2 * a)]
h = [0.0, 0.5 + 1 / 16384, 1.0 + 4 / 16384, 1.5 + 9 / 16384, 0.0, 0.0]
cases.append(case("tie: three collinear contacts then drop", [0.0, 1.0, 2.0, 3.0, 4.0, 5.0], h, a, 1000))
cases.append(case("tie: collinear at 125 m spacing groups", [0.0, 0.125, 0.25, 0.375, 0.5, 2.0],
                  [0.0, 0.0625 + 0.125 ** 2 / 16384, 0.125 + 0.25 ** 2 / 16384, 0.1875 + 0.375 ** 2 / 16384, 0.0, 0.0], a, 1000))
cases.append(case("tie: collinear at 250 m spacing groups, 251 m does not",
                  [0.0, 0.25, 0.5, 0.751, 1.0, 3.0], [0.0, 0.1, 0.2, 0.3, 0.0, 0.0], 1e12, 1000))
cases.append(case("two samples, no interior", [0.0, 7.0], [3.0, 9.0], a, 1000))
with open(OUT, "w", encoding="utf8", newline="\n") as f:
    json.dump({"source": "ITU-R P.526-16 section 4.4 equation 44, exact rational arithmetic", "cases": cases}, f, indent=1)
    f.write("\n")
print(len(cases), "cases")
