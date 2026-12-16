"""Build the P.2145-0 gas-attenuation map fixture: 2 x 2 grid cells around each ValEx test location.

Usage (run with python -I so nothing is imported from the data folders):
    python -I validation/scripts/extract_p2145_tiles.py <ValEx-Rev8.3.0.xlsx> <p2145-0 folder of inner zips> <out.json>

Inputs: the SG3 validation workbook (sheet "P.2145 CLIMATIC_MAPS_GAS_ATT", case 1, annual statistics, rows 23 to 101)
and the folder holding the P.2145-0 supplement archives (P_Annual.zip, T_Annual.zip, RHO_Annual.zip, V_Annual.zip).
The maps are 721 x 1441, -90 to 90 N and -180 to 180 E, 0.25 degree. Only the cell around each location is kept:
the exceedance levels that bracket each case's p for the four quantities, the means, the three scale-height maps and
Z_ground. Nothing else of the maps is written. Expected values are the cached cells of the workbook.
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
LEVELS = [0.01, 0.02, 0.03, 0.05, 0.1, 0.2, 0.3, 0.5, 1, 2, 3, 5, 10, 20, 30, 50, 60, 70, 80, 90, 95, 99]
STEMS = {0.01: "001", 0.02: "002", 0.03: "003", 0.05: "005", 0.1: "01", 0.2: "02", 0.3: "03", 0.5: "05"}
# quantity key: (archive, file prefix, workbook mean column, workbook p-value column), 0-based columns of the sheet
QUANT = {
    "waterVapourDensity": ("RHO_Annual.zip", "RHO", 6, 10),
    "pressure": ("P_Annual.zip", "P", 7, 11),
    "temperature": ("T_Annual.zip", "T", 8, 12),
    "integratedWaterVapour": ("V_Annual.zip", "V", 9, 13),
}
SCALE = {"pressure": ("P_Annual.zip", "PSCH.TXT"), "temperature": ("T_Annual.zip", "TSCH.TXT"),
         "waterVapourDensity": ("RHO_Annual.zip", "VSCH.TXT"), "integratedWaterVapour": ("V_Annual.zip", "VSCH.TXT")}


def sha256(path):
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def stem(p):
    return STEMS.get(p, str(int(p)))


def bracket(p):
    """Tabulated levels used for p (P.2145-0 2.1 step b): p itself when tabulated, else the two neighbours."""
    if p in LEVELS:
        return [p]
    hi = next(l for l in LEVELS if l > p)
    lo = max(l for l in LEVELS if l < p)
    return [lo, hi]


class Maps:
    def __init__(self, folder):
        self.folder = folder
        self.zips = {}

    def cell(self, archive, name, r0, c0):
        z = self.zips.setdefault(archive, zipfile.ZipFile(f"{self.folder}/{archive}"))
        out = []
        with z.open(name) as f:
            for i, line in enumerate(f):
                if i == r0:
                    out.extend(float(v) for v in line.split()[c0 : c0 + 2])
                elif i == r0 + 1:
                    out.extend(float(v) for v in line.split()[c0 : c0 + 2])
                    break
        assert len(out) == 4
        return out


def main():
    xlsx, folder, out_path = sys.argv[1:4]
    wb = openpyxl.load_workbook(xlsx, data_only=True, read_only=True)
    ws = wb[SHEET]
    cases = []
    for n, r in enumerate(ws.iter_rows(min_row=FIRST_ROW, max_row=LAST_ROW, values_only=True), start=FIRST_ROW):
        if not isinstance(r[2], (int, float)):
            continue
        cases.append({
            "sheetRow": n, "lat": r[2], "lon": r[3], "heightKm": r[4], "percent": r[5],
            "expected": {
                "mean": {k: r[v[2]] for k, v in QUANT.items()},
                "exceeded": {k: r[v[3]] for k, v in QUANT.items()},
            },
        })
    maps = Maps(folder)
    sites = {}
    for c in cases:
        key = (c["lat"], c["lon"])
        s = sites.setdefault(key, {"lat": c["lat"], "lon": c["lon"], "percents": set()})
        s["percents"].add(c["percent"])
    out_sites = []
    n_values = 0
    for (lat, lon), s in sites.items():
        r0 = min(max(math.floor((lat - LAT0) / STEP), 0), ROWS - 2)
        c0 = min(max(math.floor((lon - LON0) / STEP), 0), COLS - 2)
        site = {"lat": lat, "lon": lon, "latStartDeg": LAT0 + r0 * STEP, "lonStartDeg": LON0 + c0 * STEP}
        site["groundHeightKm"] = maps.cell("P_Annual.zip", "Z_ground.TXT", r0, c0)
        site["scaleHeight"] = {q: maps.cell(a, f, r0, c0) for q, (a, f) in SCALE.items()}
        site["mean"] = {q: maps.cell(a, f"{pre}_mean.TXT", r0, c0) for q, (a, pre, _, _) in QUANT.items()}
        needed = sorted({lv for p in s["percents"] for lv in bracket(p)})
        site["levels"] = {
            q: [{"percent": lv, "values": maps.cell(a, f"{pre}_{stem(lv)}.TXT", r0, c0)} for lv in needed]
            for q, (a, pre, _, _) in QUANT.items()
        }
        n_values += 4 * (1 + 4 + 4) + 4 * 4 * len(needed)
        out_sites.append(site)
    doc = {
        "source": "Digital maps of Recommendation ITU-R P.2145-0 (08/2022), annual supplement files: only the 2 x 2 cells "
                  "around each test location are kept (0.25 degree grid, -90 to 90 N, -180 to 180 E)",
        "workbook": f"SG3 ValEx CG-3M3J-13-ValEx-Rev8.3.0 (sha256 {sha256(xlsx)}), sheet {SHEET}, case 1, rows {FIRST_ROW} to {LAST_ROW}",
        "extractor": "validation/scripts/extract_p2145_tiles.py@1.0.0",
        "levelFilePattern": "P_<stem>.TXT, T_, RHO_, V_ with stem 001 002 003 005 01 02 03 05 1 2 3 5 10 20 30 50 60 70 80 90 95 99",
        "scaleHeightUnits": {"pressure": "km", "temperature": "K/km", "waterVapourDensity": "km", "integratedWaterVapour": "km"},
        "mapValueCount": n_values,
        "sites": out_sites,
        "cases": cases,
    }
    with open(out_path, "w", encoding="utf8", newline="\n") as f:
        json.dump(doc, f, indent=1)
        f.write("\n")
    print("sites", len(out_sites), "cases", len(cases), "map values", n_values)


main()
