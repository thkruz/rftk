"""Builds (private data, relative to RFTK_PRIVATE_DATA) validation/fixtures/itu-maps/p1510-1-tiles.json for test/itu-maps-p1510.test.ts.

Run (pinned environment: validation/requirements.txt, plus openpyxl):
    python -I validation/reference/itu-maps-p1510.py <p1510_dir> <valex.xlsx> <out.json>

p1510_dir holds T_Annual.TXT and T_Month01.TXT .. T_Month12.TXT from the ITU-R P.1510-1 supplement (241 x 481, -90 to 90 N,
-180 to 180 E, 0.75 degree, K). The workbook is CG-3M3J-13-ValEx-Rev8.3.0.xlsx, sheet "P.1510 Surf_temp", rows 24 to 38 (annual
T in column E, monthly T_ii in columns F to Q) and sheet "P.837-7 Rp" (T_ii in degC, columns R to AC, rows 22, 27, 32, 37, 42,
47, 52, 57). Nothing here imports or calls rftk. Output: the 2 x 2 grid cells around each
workbook site for the annual and the twelve monthly maps, the workbook values, and off-node probes evaluated with scipy
RegularGridInterpolator on the same cells.
"""
import json
import sys

import numpy as np
import openpyxl
from scipy.interpolate import RegularGridInterpolator

d, xlsx, out = sys.argv[1:4]
ws = openpyxl.load_workbook(xlsx, data_only=True, read_only=True)["P.1510 Surf_temp"]
rows = list(ws.iter_rows(values_only=True))
sites = [{"sheetRow": r + 1, "lat": rows[r][2], "lon": rows[r][3], "annual": rows[r][4], "monthly": [rows[r][5 + k] for k in range(12)]}
         for r in range(23, 38)]
ws2 = openpyxl.load_workbook(xlsx, data_only=True, read_only=True)["P.837-7 Rp"]
rows2 = list(ws2.iter_rows(values_only=True))
# the eight P.837-7 Rp sites: temperatures T_ii in degC (columns R to AC) that the sheet feeds to the P.837 method
rainSites = [{"sheetRow": r + 1, "lat": rows2[r][2], "lon": rows2[r][3], "tiiC": [rows2[r][17 + k] for k in range(12)]} for r in (21, 26, 31, 36, 41, 46, 51, 56)]
assert len(sites) == 15 and sites[0]["sheetRow"] == 24
STEP = 0.75
LAT0, LON0, NR, NC = -90.0, -180.0, 241, 481
maps = [np.loadtxt(f"{d}/T_Annual.TXT")] + [np.loadtxt(f"{d}/T_Month{m:02d}.TXT") for m in range(1, 13)]
assert all(a.shape == (NR, NC) for a in maps)


def cell(lat, lon):
    r = min(int(np.floor((lat - LAT0) / STEP + 1e-9)), NR - 2)
    c = min(int(np.floor((lon - LON0) / STEP + 1e-9)), NC - 2)
    return r, c


def tile(a, lat, lon):
    r, c = cell(lat, lon)
    return {"latStartDeg": LAT0 + r * STEP, "lonStartDeg": LON0 + c * STEP, "rows": 2, "cols": 2, "values": [float(x) for x in a[r:r + 2, c:c + 2].ravel()]}


def ref(a, lat, lon):
    r, c = cell(lat, lon)
    return float(RegularGridInterpolator((LAT0 + (r + np.arange(2)) * STEP, LON0 + (c + np.arange(2)) * STEP), a[r:r + 2, c:c + 2])([lat, lon])[0])


rainTiles = [[tile(maps[m + 1], s["lat"], s["lon"]) for s in rainSites] for m in range(12)]
# index 0 = annual map, 1..12 = months
tiles = [[tile(a, s["lat"], s["lon"]) for s in sites] for a in maps]
probes = []
for i, s in enumerate(sites):
    lat, lon = s["lat"] + 0.13, s["lon"] + 0.21
    if abs(lat) < 89.9 and abs(lon) < 179.5 and cell(lat, lon) == cell(s["lat"], s["lon"]):
        probes.append({"siteIndex": i, "lat": lat, "lon": lon, "map": 5, "expected": ref(maps[5], lat, lon)})
        probes.append({"siteIndex": i, "lat": lat, "lon": lon, "map": 0, "expected": ref(maps[0], lat, lon)})
json.dump({"source": "Digital maps T_Annual.TXT and T_Month01..12.TXT of Recommendation ITU-R P.1510-1 (06/2017) supplement: only the 2 x 2 cells around each test site are kept",
           "workbook": "SG3 ValEx CG-3M3J-13 rev 8.3.0, sheet P.1510 Surf_temp, rows 24 to 38 and sheet P.837-7 Rp, rows 22, 27, 32, 37, 42, 47, 52, 57",
           "sites": sites, "tiles": tiles, "rainSites": rainSites, "rainTiles": rainTiles, "probes": probes}, open(out, "w"), separators=(",", ":"))
print(len(sites), len(probes))
