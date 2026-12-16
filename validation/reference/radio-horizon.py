"""Independent references for test/radio-horizon.test.ts. Writes radio-horizon-reference.json next to this file.

Run (pinned environment: validation/requirements.txt; mpmath 1.3.0):
    python -I validation/reference/radio-horizon.py

Nothing here imports or calls rftk.

  radius    R_e = k a (ITU-R P.834-9 section 2 eq. 3) in mpmath, a = 6371 km.
  printed   ITU-R P.2001-6 Attachment A, eq. (A.2): d_los = sqrt(2 a_p) (sqrt(0.001 h_tep) + sqrt(0.001 h_rep)) km with a_p the
            effective Earth radius in km and h in m, evaluated per terminal in that form (km, 0.001 h) and scaled to m, 60 digits.
  tangent   exact straight-line tangent length from height h to a sphere of radius R_e: sqrt((R_e + h)^2 - R_e^2),
            the geometry the printed formula approximates. Gives the bound h / (4 R_e) on the relative difference.
  arc       exact great-circle arc from the antenna's sub-point to the tangent point, R_e acos(R_e / (R_e + h)).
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
    d = sqrt(2 * (re / 1000)) * sqrt(mpf('0.001') * hh) * 1000  # eq. (A.2), one terminal, km to m
    tangent = sqrt((re + hh) ** 2 - re**2)
    arc = re * acos(re / (re + hh))
    cases.append({
        "k": float(kk), "heightM": float(hh), "effectiveRadiusM": float(re), "horizonM": float(d),
        "tangentM": float(tangent), "arcM": float(arc), "relBound": float(hh / (4 * re)),
    })

los = []
for k, h1, h2 in [(4 / 3, 30, 30), (4 / 3, 100, 2), (1.0, 500, 1500), (3.0, 10, 10)]:
    re = mpf(k) * A_KM * 1000
    d_los_km = sqrt(2 * (re / 1000)) * (sqrt(mpf("0.001") * h1) + sqrt(mpf("0.001") * h2))  # eq. (A.2), km
    los.append({"k": k, "h1M": h1, "h2M": h2, "dMaxM": float(d_los_km * 1000)})

with open(OUT, "w") as f:
    json.dump({"cases": cases, "los": los}, f, indent=1)
print("wrote radio-horizon-reference.json")
