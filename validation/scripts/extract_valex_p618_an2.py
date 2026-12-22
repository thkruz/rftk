"""Extract the P.618-14 frequency-scaling, site-diversity and non-GSO exceedance vectors from the ITU-R SG3 workbook.

Usage (run with python -I so nothing is imported from the workbook folder):
    python -I validation/scripts/extract_valex_p618_an2.py <path-to-CG-3M3J-13-ValEx-Rev8.3.0.xlsx> <out-dir>

Same conventions as extract_valex_p618_b1.py: every value keeps its worksheet, Excel column and row, the workbook
SHA-256 is recorded, values are the cached cell results at full double precision and nothing is recomputed here.
"""

import hashlib
import json
import os
import sys

import openpyxl
from openpyxl.utils import get_column_letter

SCRIPT_VERSION = "1.0.0"
SOURCE_ID = "itu-r-sg3-valex-8.3.0"
EDITION = "CG-3M3J-13-ValEx-Rev8.3.0"


def sha256(path):
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def num(ws, cell):
    v = ws[cell].value
    if not isinstance(v, (int, float)) or isinstance(v, bool):
        raise ValueError(f"{ws.title}!{cell} is not numeric: {v!r}")
    return float(v)


def table(ws, rows, columns):
    out = []
    for r in rows:
        out.append({"sourceRow": r, "values": {key: num(ws, f"{col}{r}") for key, _u, col in columns}})
    return out


def write(out_dir, name, meta, columns, rows, digest):
    doc = {
        "schema": "rftk-fixture/1",
        "meta": {
            "sourceId": SOURCE_ID,
            "edition": EDITION,
            "sha256": digest,
            "extractor": f"validation/scripts/extract_valex_p618_an2.py@{SCRIPT_VERSION}",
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


def grid(ws, row_axis_col, rows, col_axis_row, cols, row_key, col_key, val_key):
    out = []
    for r in rows:
        rv = num(ws, f"{row_axis_col}{r}")
        for c in cols:
            letter = get_column_letter(c)
            out.append({
                "sourceRow": r,
                "column": letter,
                "values": {row_key: rv, col_key: num(ws, f"{letter}{col_axis_row}"), val_key: num(ws, f"{letter}{r}")},
            })
    return out


def main():
    src, out_dir = sys.argv[1], sys.argv[2]
    os.makedirs(out_dir, exist_ok=True)
    digest = sha256(src)
    wb = openpyxl.load_workbook(src, data_only=True)

    ws = wb["P.618-14 SD-Gain"]
    cols = [("d", "km", "C"), ("A", "dB", "D"), ("f", "GHz", "E"), ("theta", "deg", "F"), ("psi", "deg", "G"),
            ("a", "1", "H"), ("b", "1", "I"), ("Gd", "1", "J"), ("Gf", "1", "K"), ("Gtheta", "1", "L"),
            ("Gpsi", "1", "M"), ("G", "dB", "N")]
    write(out_dir, "p618-14-site-diversity-gain.json",
          {"model": "PROP-RAIN-MISS-01", "method": "ITU-R P.618-14 section 2.2.4.2 eq. 37-41", "sheet": ws.title,
           "edition_match": "same-edition", "inputs": ["d", "A", "f", "theta", "psi"],
           "outputs": ["a", "b", "Gd", "Gf", "Gtheta", "Gpsi", "G"],
           "note": "Rows 21-41: three baseline angles and seven separations 1-20 km; G is the diversity gain in dB."},
          cols, table(ws, range(21, 42), cols), digest)

    ws = wb["P.618-14 SD-JP"]
    pairs = {"A-B": {"d": "J21", "p1": "G21", "p2": "G22"}, "C-D": {"d": "J24", "p1": "G24", "p2": "G25"}}
    jp_cols = [("a1", "dB", "D"), ("a2", "dB", "E"), ("rhoA", "1", "F"), ("rhoR", "1", "G"), ("R1", "1", "H"),
               ("R2", "1", "I"), ("sigma1", "1", "J"), ("sigma2", "1", "K"), ("m1", "1", "L"), ("m2", "1", "M"),
               ("Pr", "1", "N"), ("Pa", "1", "O"), ("Pjoint", "%", "P")]
    jp_rows = []
    for r in range(43, 55):
        pair = pairs["A-B"] if r <= 51 else pairs["C-D"]
        values = {key: num(ws, f"{col}{r}") for key, _u, col in jp_cols}
        values["d"] = num(ws, pair["d"])
        values["Prain1"] = num(ws, pair["p1"])
        values["Prain2"] = num(ws, pair["p2"])
        jp_rows.append({"sourceRow": r, "values": values})
    jp_cols += [("d", "km", "J21 (rows 43-51) or J24 (rows 52-54)"),
                ("Prain1", "%", "G21 (rows 43-51) or G24 (rows 52-54)"),
                ("Prain2", "%", "G22 (rows 43-51) or G25 (rows 52-54)")]
    write(out_dir, "p618-14-site-diversity-joint-probability.json",
          {"model": "PROP-RAIN-MISS-01", "method": "ITU-R P.618-14 section 2.2.4.1 eq. 27-33", "sheet": ws.title,
           "edition_match": "same-edition",
           "inputs": ["a1", "a2", "d", "Prain1", "Prain2", "sigma1", "sigma2", "m1", "m2"],
           "outputs": ["rhoA", "rhoR", "R1", "R2", "Pr", "Pa", "Pjoint"],
           "note": "Rows 43-54; sites A-B (rows 43-51, three frequencies) and C-D (rows 52-54, 29 GHz). sigma and m are "
                   "the sheet's log-normal fits of its own attenuation CDFs (inputs here); Pr and Pa are fractions, "
                   "Pjoint is eq. 27 in percent."},
          jp_cols, jp_rows, digest)

    ws = wb["P.618-14 Freq Scaling"]
    cols = [("P", "%", "D"), ("A1", "dB", "E"), ("q1", "1", "G"), ("P2", "%", "K"), ("A2", "dB", "L"), ("q2", "1", "N")]
    published = {"lat": num(ws, "D22"), "lon": num(ws, "E22"), "R001": num(ws, "H22"), "Prain": num(ws, "I22"),
                 "f1": num(ws, "D26"), "elevation": num(ws, "E26"), "f2": num(ws, "K26"),
                 "mu1": num(ws, "H27"), "sigma1": num(ws, "I27"), "mu2": num(ws, "O27"), "sigma2": num(ws, "P27"),
                 "xi": num(ws, "R27"), "sigma21": num(ws, "S27"), "example_a1": num(ws, "V28"),
                 "example_a2": num(ws, "V29"), "example_probability": num(ws, "V31")}
    write(out_dir, "p618-14-frequency-scaling-fit.json",
          {"model": "PROP-RAIN-MISS-01", "method": "ITU-R P.618-14 section 2.2.1.3.1 steps 2-5 and eq. 19-22", "sheet": ws.title,
           "edition_match": "same-edition", "inputs": ["P", "A1", "P2", "A2"], "outputs": ["q1", "q2"],
           "published": published,
           "publishedCells": "D22,E22,H22,I22 (site, R0.01, Prain); D26,E26,K26 (f1, theta, f2); H27,I27,O27,P27 "
                             "(fitted mu and sigma); R27,S27 (xi, sigma2/1); V28,V29,V31 (worked example)",
           "note": "Rows 29-40: P_i, A1 at 20 GHz, A2 at 30 GHz and the transformed abscissa Q^-1(P_i/Prain), "
                   "Prain is the workbook value at cell I22. Step 4 least-squares fits give the published mu and sigma."},
          cols, table(ws, range(29, 41), cols), digest)

    write(out_dir, "p618-14-frequency-scaling-conditional-probability.json",
          {"model": "PROP-RAIN-MISS-01", "method": "ITU-R P.618-14 section 2.2.1.3.1 eq. 22", "sheet": ws.title,
           "edition_match": "same-edition", "inputs": ["a1", "a2"], "outputs": ["prob"], "published": published,
           "note": "20 x 20 grid, rows 30-49 (a1 in column AB, 0.5 to 10 dB) by columns AC-AV (a2 in row 29): "
                   "P(A2 > a2 | A1 = a1), a fraction."},
          [("a1", "dB", "AB"), ("a2", "dB", "AC29:AV29"), ("prob", "1", "AC30:AV49")],
          grid(ws, "AB", range(30, 50), 29, range(29, 49), "a1", "a2", "prob"), digest)

    write(out_dir, "p618-14-frequency-scaling-a2-grid.json",
          {"model": "PROP-RAIN-MISS-01", "method": "ITU-R P.618-14 section 2.2.1.3.1 eq. 23", "sheet": ws.title,
           "edition_match": "same-edition", "inputs": ["P", "a1"], "outputs": ["a2"], "published": published,
           "note": "20 x 20 grid, rows 55-74 (conditional probability P as a fraction in column AB, 0.5 to 0.001) by "
                   "columns AC-AV (a1 in row 54, 0.5 to 10 dB): a2 in dB."},
          [("P", "1", "AB"), ("a1", "dB", "AC54:AV54"), ("a2", "dB", "AC55:AV74")],
          grid(ws, "AB", range(55, 75), 54, range(29, 49), "P", "a1", "a2"), digest)

    ws = wb["P.618-14 A_Rain (non-GSO)"]
    cols = [("el", "deg", "N"), ("visible", "%", "L"), ("exceed", "%", "Q"), ("product", "%", "R")]
    rows = [r for r in range(24, 125) if isinstance(ws[f"R{r}"].value, (int, float))]
    write(out_dir, "p618-14-non-gso-exceedance.json",
          {"model": "PROP-RAIN-MISS-01", "method": "ITU-R P.618-14 section 8 steps c-f", "sheet": ws.title,
           "edition_match": "same-edition", "inputs": ["visible", "exceed"], "outputs": ["product"],
           "totalExceedancePercent": num(ws, "S25"), "totalCell": "S25",
           "note": "Rows 30-114: the 1-degree elevation increments from 5 degrees up. visible is column L (percent of the "
                   "whole orbit time at that elevation), exceed is column Q (percent of time the target attenuation is "
                   "exceeded at the increment mid-point); product is R = L x Q / 100 and S25 is the sum of R."},
          cols, table(ws, rows, cols), digest)


if __name__ == "__main__":
    main()
