"""Builds (private data, relative to RFTK_PRIVATE_DATA) validation/fixtures/itu-maps/p837-8-tiles.json for test/itu-maps-p837.test.ts.

Run (pinned environment: validation/requirements.txt, plus openpyxl):
    python -I validation/reference/itu-maps-p837.py <mt_dir> <r001_dir> <valex.xlsx> <out.json>

mt_dir holds MT_Month01.TXT .. MT_Month12.TXT (722 x 1442, -90.125..90.125 N, -180.125..180.125 E, 0.25 degree, mm) and r001_dir
holds R001.TXT (1441 x 2881, -90..90 N, -180..180 E, 0.125 degree, mm/h) from the ITU-R P.837-8 supplement (readme Files
P.837_MT_Maps and P.837_R001_Maps). The workbook is CG-3M3J-13-ValEx-Rev8.3.0.xlsx, sheet "P.837-7 Rp": for each of eight sites the
monthly totals MT_ii (columns F to Q) and R_p (column AQ) at p = 0.01 %, rows 22, 27, 32, 37, 42, 47, 52, 57. Nothing here imports
or calls rftk. Output: 2 x 2 cells around each site for all twelve MT maps and for R001, the workbook values, and off-node probes
evaluated with scipy RegularGridInterpolator on the same cells.
"""
import json
import sys

import numpy as np
import openpyxl
from scipy.interpolate import RegularGridInterpolator

mt_dir, r_dir, xlsx, out = sys.argv[1:5]
ws = openpyxl.load_workbook(xlsx, data_only=True, read_only=True)["P.837-7 Rp"]
rows = list(ws.iter_rows(values_only=True))
sites = [{"sheetRow": r + 1, "lat": rows[r][2], "lon": rows[r][3], "mt": [rows[r][5 + k] for k in range(12)], "rp001": rows[r][42]}
         for r in (21, 26, 31, 36, 41, 46, 51, 56)]
SPECS = {"mt": (-90.125, -180.125, 0.25, 722, 1442), "r001": (-90.0, -180.0, 0.125, 1441, 2881)}


def cell(spec, lat, lon):
    lat0, lon0, st, nr, nc = spec
    r = min(int(np.floor((lat - lat0) / st + 1e-9)), nr - 2)
    c = min(int(np.floor((lon - lon0) / st + 1e-9)), nc - 2)
    return r, c


def tile(a, spec, lat, lon):
    lat0, lon0, st, _, _ = spec
    r, c = cell(spec, lat, lon)
    return {"latStartDeg": lat0 + r * st, "lonStartDeg": lon0 + c * st, "rows": 2, "cols": 2, "values": [float(x) for x in a[r:r + 2, c:c + 2].ravel()]}


def ref(a, spec, lat, lon):
    lat0, lon0, st, _, _ = spec
    r, c = cell(spec, lat, lon)
    return float(RegularGridInterpolator((lat0 + (r + np.arange(2)) * st, lon0 + (c + np.arange(2)) * st), a[r:r + 2, c:c + 2])([lat, lon])[0])


mt = [np.loadtxt(f"{mt_dir}/MT_Month{m:02d}.TXT") for m in range(1, 13)]
r001 = np.loadtxt(f"{r_dir}/R001.TXT")
assert mt[0].shape == (722, 1442) and r001.shape == (1441, 2881)
mt_tiles = [[tile(mt[m], SPECS["mt"], s["lat"], s["lon"]) for s in sites] for m in range(12)]
r_tiles = [tile(r001, SPECS["r001"], s["lat"], s["lon"]) for s in sites]
probes = []
for i, s in enumerate(sites):
    for dl, dn, kind in [(0.07, 0.11, "mt"), (0.03, 0.05, "r001")]:
        lat, lon = s["lat"] + dl, s["lon"] + dn
        if cell(SPECS[kind], lat, lon) != cell(SPECS[kind], s["lat"], s["lon"]):
            continue
        if kind == "mt":
            probes.append({"kind": kind, "siteIndex": i, "lat": lat, "lon": lon, "month": 5, "expected": ref(mt[4], SPECS["mt"], lat, lon)})
        else:
            probes.append({"kind": kind, "siteIndex": i, "lat": lat, "lon": lon, "expected": ref(r001, SPECS["r001"], lat, lon)})
json.dump({"source": "Digital maps MT_Month01..12.TXT and R001.TXT of the Recommendation ITU-R P.837-8 (09/2025) supplement: only the 2 x 2 cells around each test site are kept",
           "workbook": "SG3 ValEx CG-3M3J-13 rev 8.3.0, sheet P.837-7 Rp, rows 22, 27, 32, 37, 42, 47, 52, 57",
           "sites": sites, "mtTiles": mt_tiles, "r001Tiles": r_tiles, "probes": probes}, open(out, "w"), separators=(",", ":"))
print(len(probes))
