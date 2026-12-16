"""Independent references for test/radio-horizon.test.ts. Writes radio-horizon-reference.json next to this file.

Run (pinned environment: validation/requirements.txt; mpmath 1.3.0):
    python -I validation/reference/radio-horizon.py

Nothing here imports or calls rftk.

  radius    R_e = k a (ITU-R P.834-9 section 2 eq. 3) in mpmath, a = 6371 km.
  printed   d = sqrt(2 R_e h) (Jenn, NPS EC3630, Antennas Over a Spherical Earth), 60 digits.
  tangent   exact straight-line tangent length from height h to a sphere of radius R_e: sqrt((R_e + h)^2 - R_e^2),
            the geometry the printed formula approximates. Gives the bound h / (4 R_e) on the relative difference.
  arc       exact great-circle arc from the antenna's sub-point to the tangent point, R_e acos(R_e / (R_e + h)).
  rule      Jenn's rule of thumb d = sqrt(2 h) miles with h in feet, for k = 4/3 (statute mile 1609.344 m, foot 0.3048 m).
"""
import json
import os

from mpmath import mp, mpf, sqrt, acos

mp.dps = 60
OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "radio-horizon-reference.json")
A_KM = mpf(6371)

cases = []
for k, h in [("1", "0"), ("1", "10"), ("1", "1.5"), ("4/3", "1"), ("4/3", "30"), ("4/3", "100"), ("4/3", "1500"),
             ("4/3", "20000"), ("3", "50"), ("0.8", "250"), ("2.5", "9000"), ("4/3", "400000")]:
    kk = mpf(k.split("/")[0]) / mpf(k.split("/")[1]) if "/" in k else mpf(k)
    hh = mpf(h)
    re = kk * A_KM * 1000
    d = sqrt(2 * re * hh)
    tangent = sqrt((re + hh) ** 2 - re**2)
    arc = re * acos(re / (re + hh))
    cases.append({
        "k": float(kk), "heightM": float(hh), "effectiveRadiusM": float(re), "horizonM": float(d),
        "tangentM": float(tangent), "arcM": float(arc), "relBound": float(hh / (4 * re)),
    })

rule = []
for h_ft in [10, 100, 1000, 5000]:
    h_m = mpf(h_ft) * mpf("0.3048")
    d_mi = sqrt(2 * (mpf(4) / 3) * A_KM * 1000 * h_m) / mpf("1609.344")
    rule.append({"heightFt": h_ft, "printedMiles": float(sqrt(2 * mpf(h_ft))), "exactMiles": float(d_mi)})

los = []
for k, h1, h2 in [(4 / 3, 30, 30), (4 / 3, 100, 2), (1.0, 500, 1500), (3.0, 10, 10)]:
    re = mpf(k) * A_KM * 1000
    los.append({"k": k, "h1M": h1, "h2M": h2, "dMaxM": float(sqrt(2 * re * h1) + sqrt(2 * re * h2))})

with open(OUT, "w") as f:
    json.dump({"cases": cases, "rule": rule, "los": los}, f, indent=1)
print("wrote radio-horizon-reference.json")
