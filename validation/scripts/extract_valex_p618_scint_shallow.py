"""Extract the P.618-14 shallow-fading scintillation vectors from the ITU-R SG3 workbook.

Usage (run with python -I so nothing is imported from the workbook folder):
    python -I validation/scripts/extract_valex_p618_scint_shallow.py <path-to-CG-3M3J-13-ValEx-Rev8.3.0.xlsx> <out-dir>

Same conventions as extract_valex_p618_b1.py: every value keeps its worksheet, Excel column and row, the workbook
SHA-256 is recorded, values are the cached cell results at full double precision and nothing is recomputed here.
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


def main():
    src, out_dir = sys.argv[1], sys.argv[2]
    os.makedirs(out_dir, exist_ok=True)
    digest = sha256(src)
    ws = openpyxl.load_workbook(src, data_only=True)["P.618-14 A_Scint_Shallow"]
    cols = [("lat", "deg", "D"), ("pL", "%", "F"), ("f", "GHz", "H"), ("el0", "deg", "I"), ("p", "%", "J"),
            ("D", "m", "K"), ("eta", "1", "L"), ("theta", "deg", "M"), ("thetaMrad", "mrad", "N"), ("C0", "1", "O"),
            ("theta1", "mrad", "P"), ("A1p", "dB/mrad", "Q"), ("A2", "dB", "R"), ("A2p", "dB/mrad", "S"),
            ("gNum", "1", "T"), ("gDen", "1", "U"), ("dxdtheta", "1/rad", "V"), ("theta2", "mrad", "W"),
            ("alpha", "1/mrad", "X"), ("beta", "1/mrad2", "Y"), ("gamma", "1/mrad3", "Z"), ("As", "dB", "AA")]
    rows = []
    for r in range(28, ws.max_row + 1):
        if ws[f"H{r}"].value is None:
            continue
        values = {}
        for key, _unit, col in cols:
            v = ws[f"{col}{r}"].value
            if not isinstance(v, (int, float)) or isinstance(v, bool):
                raise ValueError(f"{ws.title}!{col}{r} is not numeric: {v!r}")
            values[key] = float(v)
        rows.append({"sourceRow": r, "values": values})
    doc = {
        "schema": "rftk-fixture/1",
        "meta": {
            "sourceId": SOURCE_ID,
            "edition": EDITION,
            "sha256": digest,
            "extractor": f"validation/scripts/extract_valex_p618_scint_shallow.py@{SCRIPT_VERSION}",
            "expectedRowCount": len(rows),
            "model": "PROP-SCINT-SHALLOW-P618",
            "method": "ITU-R P.618-14 section 2.4.3 eq. 57-64 with P.834-9 section 4.3",
            "sheet": ws.title,
            "edition_match": "same-edition",
            "inputs": ["lat", "pL", "f", "el0", "p", "D", "eta", "C0"],
            "outputs": ["thetaMrad", "theta1", "A1p", "A2", "A2p", "theta2", "alpha", "beta", "gamma", "As"],
            "note": "Average-year form (eq 54/55 branch of eq 57 and 58). gNum and gDen are the numerator and denominator of eq 61, not g'(x) and g(x). Station height and N_wet are not tabulated in the sheet.",
        },
        "columns": [{"key": k, "unit": u, "column": c} for k, u, c in cols],
        "rows": rows,
    }
    with open(os.path.join(out_dir, "p618-14-scintillation-shallow.json"), "w", encoding="utf-8", newline="\n") as f:
        json.dump(doc, f, indent=1)
        f.write("\n")
    print("p618-14-scintillation-shallow.json", len(rows))


if __name__ == "__main__":
    main()
