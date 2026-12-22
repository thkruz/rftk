"""Builds (private data, relative to RFTK_PRIVATE_DATA) validation/fixtures/itu-maps/p840-9-l-tiles.json for test/itu-maps-p840.test.ts.

Run (pinned environment: validation/requirements.txt, plus openpyxl to read the workbook):
    python -I validation/reference/itu-maps-p840.py <annual_dir> <month02_dir> <month05_dir> <month08_dir> <month11_dir> <valex.xlsx> <out.json>

Inputs are the extracted ITU-R P.840-9 supplement maps (L_*.TXT, 721 x 1441, -90..90 N, -180..180 E, 0.25 degree; Table 1 of the
supplement readme) and the SG3 ValEx workbook (CG-3M3J-13-ValEx-Rev8.3.0.xlsx, sheet "P840_9_L", rows 24 to 59).
Nothing here imports or calls rftk. Output holds, for every workbook location and every map the workbook needs, the 2 x 2 grid
cells that contain the location (a handful of numbers per map), the workbook expected values, and probe points between nodes
whose expected values are computed here with scipy RegularGridInterpolator and numpy (spatial bilinear, then linear in log10 p).
"""
import json
import sys

import numpy as np
import openpyxl
from scipy.interpolate import RegularGridInterpolator

ann_dir, m02, m05, m08, m11, xlsx, out = sys.argv[1:8]
ROWS, COLS, STEP = 721, 1441, 0.25
ANNUAL = [(0.01, "001"), (0.02, "002"), (0.1, "01"), (0.2, "02"), (1, "1"), (2, "2"), (10, "10"), (20, "20"), (60, "60"), (70, "70"), (80, "80")]
MONTHS = {2: m02, 5: m05, 8: m08, 11: m11}


def load(path):
    a = np.loadtxt(path)
    assert a.shape == (ROWS, COLS), a.shape
    return a


def cell(a, lat, lon):
    r = int(np.floor((lat + 90) / STEP + 1e-9)); c = int(np.floor((lon + 180) / STEP + 1e-9))
    r = min(r, ROWS - 2); c = min(c, COLS - 2)
    return r, c, a[r:r + 2, c:c + 2]


wb = openpyxl.load_workbook(xlsx, data_only=True, read_only=True)
ws = wb["P840_9_L"]
rows = list(ws.iter_rows(values_only=True))
annual_cases, monthly_cases = [], []
for r in range(23, 59):  # sheet rows 24..59
    row = rows[r]
    annual_cases.append({"sheetRow": r + 1, "lat": row[2], "lon": row[3], "percent": row[4], "expected": row[6]})
    monthly_cases.append({"sheetRow": r + 1, "lat": row[11], "lon": row[12], "percent": row[13],
                          "expected": {"2": row[15], "5": row[16], "8": row[17], "11": row[18]}})

locs = sorted({(c["lat"], c["lon"]) for c in annual_cases})
maps = {"annual": {}, "monthly": {m: {} for m in MONTHS}}
full = {}
for p, stem in ANNUAL:
    full[("a", p)] = load(f"{ann_dir}/L_{stem}.TXT")
for m, d in MONTHS.items():
    for p, stem in [(0.1, "01"), (0.2, "02"), (1, "1"), (2, "2"), (10, "10"), (20, "20"), (70, "70"), (80, "80")]:
        full[(m, p)] = load(f"{d}/L_{stem}.TXT")


def tiles_for(a):
    t = []
    for lat, lon in locs:
        r, c, sub = cell(a, lat, lon)
        t.append({"latStartDeg": -90 + r * STEP, "lonStartDeg": -180 + c * STEP, "rows": 2, "cols": 2,
                  "values": [float(x) for x in sub.ravel()]})
    return t


levels_a = [{"percent": p, "file": f"L_{s}.TXT", "tiles": tiles_for(full[("a", p)])} for p, s in ANNUAL]
levels_m = {str(m): [{"percent": p, "file": f"L_{s}.TXT", "tiles": tiles_for(full[(m, p)])}
                     for p, s in [(0.1, "01"), (0.2, "02"), (1, "1"), (2, "2"), (10, "10"), (20, "20"), (70, "70"), (80, "80")]]
            for m in MONTHS}


def ref_value(levels_by_p, p, lat, lon):
    ps = sorted(levels_by_p)
    hi = next(x for x in ps if x >= p)
    lo = ps[ps.index(hi) - 1] if hi != ps[0] else hi

    def sp(a):
        r, c, sub = cell(a, lat, lon)
        f = RegularGridInterpolator((-90 + (r + np.arange(2)) * STEP, -180 + (c + np.arange(2)) * STEP), sub)
        return float(f([lat, lon])[0])
    vh = sp(levels_by_p[hi])
    if hi == lo or p == hi:
        return vh
    vl = sp(levels_by_p[lo])
    t = (np.log10(p) - np.log10(lo)) / (np.log10(hi) - np.log10(lo))
    return vl + t * (vh - vl)


probes = []
for lat, lon, p in [(0.07, 0.11, 0.015), (45.1, 0.2, 1.5), (45.1, 90.1, 15.5), (-44.9, -89.8, 65), (87.55, 0.2, 1.5)]:
    probes.append({"lat": lat, "lon": lon, "percent": p, "month": None,
                   "expected": ref_value({q: full[("a", q)] for q, _ in ANNUAL}, p, lat, lon)})
    probes.append({"lat": lat, "lon": lon, "percent": 1.5 if p in (0.015, 65) else p, "month": 5,
                   "expected": ref_value({q: full[(5, q)] for q in (0.1, 0.2, 1, 2, 10, 20, 70, 80)}, 1.5 if p in (0.015, 65) else p, lat, lon)})

doc = {
    "source": "Digital maps of Recommendation ITU-R P.840-9 (08/2023), supplement files L_*.TXT: only the 2 x 2 cells around each test location are kept",
    "workbook": "SG3 ValEx CG-3M3J-13-ValEx-Rev8.3.0, sheet P840_9_L, rows 24 to 59",
    "locations": [{"lat": a, "lon": b} for a, b in locs],
    "annualLevels": levels_a, "monthlyLevels": levels_m,
    "annualCases": annual_cases, "monthlyCases": monthly_cases, "probes": probes,
}
json.dump(doc, open(out, "w"), indent=0, separators=(",", ":"))
print(len(json.dumps(doc)), "bytes")
