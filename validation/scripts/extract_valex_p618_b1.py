"""Extract the P.618-14 total attenuation, cross-polarization and deep-fading vectors from the ITU-R SG3 workbook.

Usage (run with python -I so nothing is imported from the workbook folder):
    python -I validation/scripts/extract_valex_p618_b1.py <path-to-CG-3M3J-13-ValEx-Rev8.3.0.xlsx> <out-dir>

Same conventions as extract_valex.py: every value keeps its worksheet, Excel column and row, the workbook SHA-256 is
recorded, values are the cached cell results at full double precision and nothing is recomputed here.
"""

import hashlib
import json
import os
import sys

import openpyxl

SCRIPT_VERSION = "1.0.0"
SOURCE_ID = "itu-r-sg3-valex-8.3.0"
EDITION = "CG-3M3J-13-ValEx-Rev8.3.0"


def sha256(path):
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def table(ws, first_row, last_row, columns, key_col):
    rows = []
    for r in range(first_row, last_row + 1):
        if ws[f"{key_col}{r}"].value is None:
            continue
        values = {}
        for key, _unit, col in columns:
            v = ws[f"{col}{r}"].value
            if not isinstance(v, (int, float)) or isinstance(v, bool):
                raise ValueError(f"{ws.title}!{col}{r} is not numeric: {v!r}")
            values[key] = float(v)
        rows.append({"sourceRow": r, "values": values})
    return rows


def write(out_dir, name, meta, columns, rows, digest):
    doc = {
        "schema": "rftk-fixture/1",
        "meta": {
            "sourceId": SOURCE_ID,
            "edition": EDITION,
            "sha256": digest,
            "extractor": f"validation/scripts/extract_valex_p618_b1.py@{SCRIPT_VERSION}",
            "expectedRowCount": len(rows),
            **meta,
        },
        "columns": [{"key": k, "unit": u, "column": c} for k, u, c in columns],
        "rows": rows,
    }
    with open(os.path.join(out_dir, name), "w", encoding="utf-8", newline="\n") as f:
        json.dump(doc, f, indent=1)
        f.write("\n")
    print(name, len(rows))


def main():
    src, out_dir = sys.argv[1], sys.argv[2]
    os.makedirs(out_dir, exist_ok=True)
    digest = sha256(src)
    wb = openpyxl.load_workbook(src, data_only=True)

    ws = wb["P.618-14 Att_Tot"]
    cols = [("lat", "deg", "C"), ("f", "GHz", "G"), ("el", "deg", "H"), ("D", "m", "I"), ("eta", "1", "J"),
            ("p", "%", "L"), ("AG", "dB", "O"), ("AC", "dB", "P"), ("AR", "dB", "Q"), ("AS", "dB", "R"),
            ("AT", "dB", "S")]
    write(out_dir, "p618-14-total-attenuation.json",
          {"model": "PROP-TOTAL-P618", "method": "ITU-R P.618-14 section 2.5 eq. 65", "sheet": ws.title,
           "edition_match": "same-edition", "inputs": ["p", "AG", "AC", "AR", "AS"], "outputs": ["AT"],
           "note": "Rows 26-73, annual statistics at several sites; AG, AC, AR, AS are the sheet's component values."},
          cols, table(ws, 26, 73, cols, "G"), digest)

    cols = [("p", "%", "C"), ("AS", "dB", "F"), ("AR", "dB", "G"), ("AC", "dB", "H"), ("AG", "dB", "I"),
            ("AT", "dB", "K")]
    write(out_dir, "p618-14-total-attenuation-sweep.json",
          {"model": "PROP-TOTAL-P618", "method": "ITU-R P.618-14 section 2.5 eq. 65 and 66", "sheet": ws.title,
           "edition_match": "same-edition", "inputs": ["p", "AG", "AC", "AR", "AS"], "outputs": ["AT"],
           "note": "Rows 88-107, p from 50 to 0.001 % at one site (Geneva, 19.5 GHz); p > 5 uses eq. 66, p <= 5 uses eq. 65."},
          cols, table(ws, 88, 107, cols, "C"), digest)

    ws = wb["P.618-14 XPD"]
    cols = [("lat", "deg", "C"), ("p", "%", "G"), ("f", "GHz", "H"), ("el", "deg", "I"), ("tau", "deg", "J"),
            ("Ap", "dB", "K"), ("Cf", "dB", "L"), ("Vf", "1", "M"), ("CA", "dB", "N"), ("Ctau", "dB", "O"),
            ("Ctheta", "dB", "P"), ("Csigma", "dB", "Q"), ("XPDrain", "dB", "R"), ("Cice", "dB", "S"),
            ("XPDp", "dB", "T")]
    write(out_dir, "p618-14-xpd.json",
          {"model": "PROP-DEPOL-P618", "method": "ITU-R P.618-14 section 4.1 eq. 71-78", "sheet": ws.title,
           "edition_match": "same-edition", "inputs": ["p", "f", "el", "tau", "Ap"],
           "outputs": ["Cf", "Vf", "CA", "Ctau", "Ctheta", "Csigma", "XPDrain", "Cice", "XPDp"],
           "note": "Ap is the sheet's co-polar rain attenuation at the same p."},
          cols, table(ws, 21, 84, cols, "H"), digest)

    ws = wb["P.618-14 A_scint_Deep"]
    cols = [("lat", "deg", "C"), ("pL", "%", "E"), ("f", "GHz", "G"), ("p", "%", "I"), ("theta", "deg", "J"),
            ("thetaMrad", "mrad", "K"), ("nu", "dB", "L"), ("C0", "1", "M"), ("Kw", "1", "N"), ("As", "dB", "O")]
    write(out_dir, "p618-14-scintillation-deep.json",
          {"model": "PROP-SCINT-DEEP-P618", "method": "ITU-R P.618-14 section 2.4.2 eq. 50-55", "sheet": ws.title,
           "edition_match": "same-edition", "inputs": ["lat", "pL", "f", "p", "thetaMrad", "C0"],
           "outputs": ["nu", "Kw", "As"],
           "note": "Average-year equation 54; the apparent elevation (P.834) and pL (P.453) are the sheet's inputs."},
          cols, table(ws, 23, ws.max_row, cols, "G"), digest)


if __name__ == "__main__":
    main()
