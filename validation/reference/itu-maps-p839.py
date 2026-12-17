"""Builds (private data, relative to RFTK_PRIVATE_DATA) validation/fixtures/itu-maps/p839-4-h0-tiles.json for test/itu-maps-p839.test.ts.

Run (pinned environment: validation/requirements.txt, plus openpyxl):
    python -I validation/reference/itu-maps-p839.py <h0.txt> <valex.xlsx> <out.json>

h0.txt is the 0 degree isotherm height map of the ITU-R P.839-4 supplement (121 x 241, 90 to -90 N, 0 to 360 E, 1.5 degree, km).
The workbook is CG-3M3J-13-ValEx-Rev8.3.0.xlsx, sheet "P.839-4 Rain_Height", rows 22 to 29 (h_0 in column F). Nothing here
imports or calls rftk. Output: the 2 x 2 grid cells around each workbook site, the workbook values, and off-node probes
evaluated with scipy RegularGridInterpolator on the same cells.
"""
import json
import sys

import numpy as np
import openpyxl
from scipy.interpolate import RegularGridInterpolator

h0_path, xlsx, out = sys.argv[1:4]
a = np.loadtxt(h0_path)
assert a.shape == (121, 241)
STEP = 1.5
ws = openpyxl.load_workbook(xlsx, data_only=True, read_only=True)["P.839-4 Rain_Height"]
rows = list(ws.iter_rows(values_only=True))
sites = [{"sheetRow": r + 1, "lat": rows[r][2], "lon": rows[r][3], "expectedH0Km": rows[r][5], "expectedHrKm": rows[r][6]} for r in range(21, 29)]


def cell(lat, lon):
    lon360 = lon % 360
    r = min(int(np.floor((90 - lat) / STEP + 1e-9)), 119)
    c = min(int(np.floor(lon360 / STEP + 1e-9)), 239)
    return r, c


tiles = []
for s in sites:
    r, c = cell(s["lat"], s["lon"])
    tiles.append({"latStartDeg": 90 - r * STEP, "lonStartDeg": c * STEP, "rows": 2, "cols": 2, "values": [float(x) for x in a[r:r + 2, c:c + 2].ravel()]})


def ref(lat, lon):
    r, c = cell(lat, lon)
    lats = np.array([90 - (r + 1) * STEP, 90 - r * STEP]); lons = np.array([c * STEP, (c + 1) * STEP])
    sub = a[r:r + 2, c:c + 2][::-1, :]
    return float(RegularGridInterpolator((lats, lons), sub)([lat, lon % 360])[0])


probes = [{"siteIndex": i, "lat": s["lat"] + dl, "lon": s["lon"] + dn, "expected": ref(s["lat"] + dl, s["lon"] + dn)}
          for i, s in enumerate(sites) for dl, dn in [(0.1, 0.1), (-0.2, 0.3)] if cell(s["lat"] + dl, s["lon"] + dn) == cell(s["lat"], s["lon"])]
json.dump({"source": "Digital map h0.txt of Recommendation ITU-R P.839-4 (09/2013) supplement: only the 2 x 2 cells around each test site are kept",
           "workbook": "SG3 ValEx CG-3M3J-13 rev 8.3.0, sheet P.839-4 Rain_Height, rows 22 to 29", "sites": sites, "tiles": tiles, "probes": probes},
          open(out, "w"), separators=(",", ":"))
print(len(sites), len(probes))
