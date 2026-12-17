"""Build the P.2145-0 Weibull map fixture: 2 x 2 grid cells around each ValEx test location.

Usage (run with python -I so nothing is imported from the data folders):
    python -I validation/scripts/extract_p2145_weibull_tiles.py <ValEx-Rev8.3.1.xlsx> <p2145-0 folder of inner zips> <out.json>

Inputs: the SG3 validation workbook (sheet "P.2145 CLIMATIC_MAPS_GAS_ATT", case 2, rows 23 to 101: surface Weibull water
vapour shape k_V in column S and scale lambda_V in column T of the sheet, after Lat, Lon and height in P, Q, R) and the
folder holding Weibull_Annual.zip (kV.TXT, lambdaV.TXT, VSCH.TXT, Z_ground.TXT; 721 x 1441, -90 to 90 N and -180 to 180 E,
0.25 degree). Only the cell around each location is kept. Expected values are the cached cells of the workbook.
"""

import hashlib
import json
import math
import sys
import zipfile

import openpyxl

SHEET = "P.2145 CLIMATIC_MAPS_GAS_ATT"
FIRST_ROW, LAST_ROW = 23, 101
STEP = 0.25
LAT0, LON0 = -90.0, -180.0
ROWS, COLS = 721, 1441
ARCHIVE = "Weibull_Annual.zip"


def sha256(path):
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def cell(z, name, r0, c0):
    out = []
    with z.open(name) as f:
        for i, line in enumerate(f):
            if i == r0 or i == r0 + 1:
                out.extend(float(v) for v in line.split()[c0 : c0 + 2])
            if i == r0 + 1:
                break
    assert len(out) == 4
    return out


def main():
    xlsx, folder, out_path = sys.argv[1:4]
    wb = openpyxl.load_workbook(xlsx, data_only=True, read_only=True)
    ws = wb[SHEET]
    cases = []
    for n, r in enumerate(ws.iter_rows(min_row=FIRST_ROW, max_row=LAST_ROW, values_only=True), start=FIRST_ROW):
        if not isinstance(r[15], (int, float)):
            continue
        cases.append({"sheetRow": n, "lat": r[15], "lon": r[16], "heightKm": r[17],
                      "expected": {"shape": r[18], "scale": r[19]}})
    z = zipfile.ZipFile(f"{folder}/{ARCHIVE}")
    sites = {}
    for c in cases:
        if (c["lat"], c["lon"]) in sites:
            continue
        r0 = min(max(math.floor((c["lat"] - LAT0) / STEP), 0), ROWS - 2)
        c0 = min(max(math.floor((c["lon"] - LON0) / STEP), 0), COLS - 2)
        sites[(c["lat"], c["lon"])] = {
            "lat": c["lat"], "lon": c["lon"], "latStartDeg": LAT0 + r0 * STEP, "lonStartDeg": LON0 + c0 * STEP,
            "groundHeightKm": cell(z, "Z_ground.TXT", r0, c0), "scaleHeightKm": cell(z, "VSCH.TXT", r0, c0),
            "shape": cell(z, "kV.TXT", r0, c0), "scale": cell(z, "lambdaV.TXT", r0, c0)}
    doc = {
        "source": "Digital maps of Recommendation ITU-R P.2145-0 (08/2022), Weibull_Annual.zip: only the 2 x 2 cells around "
                  "each test location are kept (0.25 degree grid, -90 to 90 N, -180 to 180 E)",
        "workbook": f"SG3 ValEx CG-3M3J-13-ValEx-Rev8.3.1 (sha256 {sha256(xlsx)}), sheet {SHEET}, case 2, rows {FIRST_ROW} to {LAST_ROW}",
        "extractor": "validation/scripts/extract_p2145_weibull_tiles.py@1.0.0",
        "mapValueCount": 16 * len(sites),
        "sites": list(sites.values()),
        "cases": cases,
    }
    with open(out_path, "w", encoding="utf8", newline="\n") as f:
        json.dump(doc, f, indent=1)
        f.write("\n")
    print("sites", len(sites), "cases", len(cases))


main()
