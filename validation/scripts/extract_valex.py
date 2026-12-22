"""Extract numerical validation vectors from the ITU-R SG3 validation workbook.

Usage (run with python -I so nothing is imported from the workbook folder):
    python -I validation/scripts/extract_valex.py <path-to-CG-3M3J-13-ValEx-Rev8.3.0.xlsx> <out-dir>

Each output JSON keeps the worksheet name, Excel column letter and row number of every value,
the workbook SHA-256 and this script's version, so a reviewer can find every expected value in the
source. Values are the cached cell results (openpyxl data_only) at full double precision; nothing is
recomputed here. Expected values are never produced by rftk code.
"""

import hashlib
import json
import os
import sys

import openpyxl

SCRIPT_VERSION = "1.1.0"
SOURCE_ID = "itu-r-sg3-valex-8.3.0"
EDITION = "CG-3M3J-13-ValEx-Rev8.3.0"


def sha256(path):
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def table(ws, first_row, last_row, columns, key_col):
    """columns: list of (key, unit, excel_col). Rows where key_col is empty are skipped."""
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
            "extractor": f"validation/scripts/extract_valex.py@{SCRIPT_VERSION}",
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

    ws = wb["P.838-3 Sp.Att"]
    cols = [("lat", "deg", "C"), ("lon", "deg", "D"), ("el", "deg", "F"), ("f", "GHz", "G"), ("R", "mm/h", "H"),
            ("tau", "deg", "I"), ("kH", "1", "J"), ("kV", "1", "K"), ("alphaH", "1", "L"), ("alphaV", "1", "M"),
            ("k", "1", "N"), ("alpha", "1", "O"), ("gammaR", "dB/km", "P")]
    write(out_dir, "p838-3-specific-attenuation.json",
          {"model": "PROP-RAIN-P838", "method": "ITU-R P.838-3 eq. 1-5", "sheet": ws.title,
           "edition_match": "same-edition", "inputs": ["el", "f", "R", "tau"],
           "outputs": ["kH", "kV", "alphaH", "alphaV", "k", "alpha", "gammaR"]},
          cols, table(ws, 20, ws.max_row, cols, "G"), digest)

    ws = wb["P.618-14 A_Rain"]
    cols = [("lat", "deg", "C"), ("lon", "deg", "D"), ("hs", "km", "F"), ("f", "GHz", "G"), ("el", "deg", "H"),
            ("tau", "deg", "I"), ("p", "%", "J"), ("hR", "km", "K"), ("R001", "mm/h", "L"), ("Ls", "km", "M"),
            ("LG", "km", "N"), ("gammaR", "dB/km", "O"), ("r001", "1", "P"), ("nu001", "1", "Q"), ("LE", "km", "R"),
            ("A001", "dB", "S"), ("beta", "1", "T"), ("Ap", "dB", "U")]
    write(out_dir, "p618-14-rain-attenuation.json",
          {"model": "PROP-RAIN-P618", "method": "ITU-R P.618-14 section 2.2.1.1 with P.838-3", "sheet": ws.title,
           "edition_match": "same-edition", "inputs": ["lat", "hs", "f", "el", "tau", "p", "hR", "R001"],
           "outputs": ["Ls", "LG", "gammaR", "r001", "nu001", "LE", "A001", "beta", "Ap"],
           "note": "hR is mean rain height above mean sea level (km), R001 is the P.837 rate supplied by the sheet."},
          cols, table(ws, 23, ws.max_row, cols, "G"), digest)

    ws = wb["P.618-14 A_Scint"]
    cols = [("lat", "deg", "C"), ("hs", "km", "E"), ("f", "GHz", "G"), ("el", "deg", "H"), ("D", "m", "I"),
            ("eta", "1", "J"), ("p", "%", "K"), ("Nwet", "1", "L"), ("sigmaRef", "dB", "M"), ("L", "m", "N"),
            ("x", "1", "O"), ("gx", "1", "P"), ("sigma", "dB", "Q"), ("As", "dB", "R")]
    write(out_dir, "p618-14-scintillation.json",
          {"model": "PROP-SCINT-P618", "method": "ITU-R P.618-14 section 2.4.1", "sheet": ws.title,
           "edition_match": "same-edition", "inputs": ["f", "el", "D", "eta", "p", "Nwet"],
           "outputs": ["sigmaRef", "L", "x", "gx", "sigma", "As"],
           "note": "Nwet is the P.453 median wet refractivity supplied by the sheet."},
          cols, table(ws, 21, ws.max_row, cols, "G"), digest)

    ws = wb["P.676-13 SpAtt"]
    cols = [("f", "GHz", "C"), ("gammaO", "dB/km", "D"), ("gammaW", "dB/km", "E"), ("gamma", "dB/km", "F")]
    cond = {k: ws[c].value for k, c in (("p_dry_hPa", "E20"), ("e_hPa", "E21"), ("T_K", "E22"), ("rho_gm3", "E23"))}
    write(out_dir, "p676-13-specific-attenuation-sweep.json",
          {"model": "PROP-GAS-P676-SPECIFIC", "method": "ITU-R P.676-13 Annex 1 eq. 1-9", "sheet": ws.title,
           "edition_match": "same-edition", "conditions": cond, "inputs": ["f"],
           "outputs": ["gammaO", "gammaW", "gamma"],
           "note": "Sheet rows 20-23: p is DRY-air pressure (hPa), e the vapour pressure from rho*T/216.7, rho in g/m3."},
          cols, table(ws, 34, 383, cols, "C"), digest)

    # Five-frequency block with intermediate d and N'' (rows 19-28).
    rows = []
    for ocol, wcol in zip("EFGHI", "NOPQR"):
        rows.append({"sourceRow": 19, "column": ocol, "values": {
            "f": float(str(ws[f"{ocol}19"].value).split()[0]),
            "p_dry": float(ws[f"{ocol}20"].value), "e": float(ws[f"{ocol}21"].value),
            "T": float(ws[f"{ocol}22"].value), "rho": float(ws[f"{ocol}23"].value),
            "d": float(ws[f"{ocol}26"].value), "NppOxygen": float(ws[f"{ocol}27"].value),
            "gammaO": float(ws[f"{ocol}28"].value), "NppWater": float(ws[f"{wcol}27"].value),
            "gammaW": float(ws[f"{wcol}28"].value)}})
    write(out_dir, "p676-13-specific-attenuation-intermediates.json",
          {"model": "PROP-GAS-P676-SPECIFIC", "method": "ITU-R P.676-13 Annex 1 eq. 1-9", "sheet": ws.title,
           "edition_match": "same-edition", "inputs": ["f", "p_dry", "T", "rho"],
           "outputs": ["e", "d", "NppOxygen", "gammaO", "NppWater", "gammaW"]},
          [("f", "GHz", "row19"), ("p_dry", "hPa", "row20"), ("e", "hPa", "row21"), ("T", "K", "row22"),
           ("rho", "g/m3", "row23"), ("d", "GHz", "row26"), ("NppOxygen", "1", "row27"), ("gammaO", "dB/km", "row28"),
           ("NppWater", "1", "row27"), ("gammaW", "dB/km", "row28")], rows, digest)

    ws = wb["P.676-13 A_Gas_A2_INST"]
    cols = [("Ps", "hPa", "C"), ("RHs", "%", "D"), ("Ts", "K", "E"), ("f", "GHz", "F"), ("es", "hPa", "G"),
            ("ps", "hPa", "H"), ("rhoWs", "g/m3", "I"), ("el", "deg", "J"), ("gammaO", "dB/km", "K"),
            ("a0", "km", "L"), ("b0", "km/K", "M"), ("c0", "km/hPa", "N"), ("d0", "km/(g/m3)", "O"),
            ("hO", "km", "P"), ("AOzenith", "dB", "Q"), ("AOslant", "dB", "R"), ("gammaW", "dB/km", "AB"),
            ("hW", "km", "AC"), ("AWzenith", "dB", "AD"), ("AWslant", "dB", "AE"), ("Agas", "dB", "AG")]
    write(out_dir, "p676-13-annex2-instantaneous.json",
          {"model": "PROP-GAS-P676-A2-INST", "method": "ITU-R P.676-13 Annex 2 sections 1.1 and 2.1", "sheet": ws.title,
           "edition_match": "same-edition", "inputs": ["Ps", "Ts", "f", "rhoWs", "el"],
           "outputs": ["es", "ps", "gammaO", "hO", "AOzenith", "AOslant", "gammaW", "hW", "AWzenith", "AWslant", "Agas"],
           "note": "ps (column H) is DRY-air pressure Ps - es. Ps is total surface pressure."},
          cols, table(ws, 24, ws.max_row, cols, "F"), digest)

    # Annex 1 slant path: example results plus per-layer atmosphere and specific attenuation.
    ws = wb["P.676-13 A_Gas_A1_2.2.1a"]
    lay = [("i", "1", "G"), ("d", "km", "H"), ("r", "km", "I"), ("h", "km", "K"), ("hMid", "km", "L"),
           ("P", "hPa", "M"), ("T", "K", "N"), ("rho", "g/m3", "O"), ("p_dry", "hPa", "P"), ("e", "hPa", "Q"),
           ("n", "1", "R"), ("beta", "rad", "S"), ("alpha", "rad", "T"), ("a", "km", "U"),
           ("gammaO", "dB/km", "W"), ("gammaW", "dB/km", "X"), ("gamma", "dB/km", "Y")]
    write(out_dir, "p676-13-annex1-slant-a-layers.json",
          {"model": "PROP-GAS-P676-A1-SLANT", "method": "ITU-R P.676-13 Annex 1 section 2.2.1 eq. 13-19, P.835-6 mean annual global profile, P.453",
           "sheet": ws.title, "edition_match": "same-edition",
           "example": {"f_GHz": ws["C23"].value, "h_km": ws["D23"].value, "el_deg": ws["E23"].value,
                       "bending_rad": ws["AA23"].value, "Agas_dB": ws["AB23"].value, "resultCells": "AA23,AB23"},
           "inputs": ["hMid"], "outputs": ["P", "T", "rho", "p_dry", "e", "n", "gammaO", "gammaW", "gamma"]},
          lay, table(ws, 23, ws.max_row, lay, "G"), digest)

    ws = wb["P.676-13 A_Gas_A1_2.2.1b"]
    ex = []
    for fc, lo, hi, elc, bc, ac, il, iu, mc, row in (("C", "D", "E", "F", "AE", "AF", "H", "I", "J", 24),
                                                     ("AI", "AJ", "AK", "AL", "BK", "BL", "AN", "AO", "AP", 24)):
        ex.append({"iLower": ws[f"{il}{row}"].value, "iUpper": ws[f"{iu}{row}"].value, "m": ws[f"{mc}{row}"].value,"f_GHz": ws[f"{fc}{row}"].value, "hLower_km": ws[f"{lo}{row}"].value, "hUpper_km": ws[f"{hi}{row}"].value,
                   "el_deg": ws[f"{elc}{row}"].value, "bending_rad": ws[f"{bc}{row}"].value, "Agas_dB": ws[f"{ac}{row}"].value,
                   "resultCells": f"{bc}{row},{ac}{row}"})
    write(out_dir, "p676-13-annex1-slant-b-examples.json",
          {"model": "PROP-GAS-P676-A1-SLANT", "method": "ITU-R P.676-13 Annex 1 section 2.2.1 eq. 16a-d", "sheet": ws.title,
           "edition_match": "same-edition", "inputs": ["f_GHz", "hLower_km", "hUpper_km", "el_deg"], "outputs": ["iLower", "iUpper", "m", "bending_rad", "Agas_dB"]},
          [("iLower", "1", "H|AN"), ("iUpper", "1", "I|AO"), ("m", "km", "J|AP"), ("f_GHz", "GHz", "-"), ("hLower_km", "km", "-"), ("hUpper_km", "km", "-"), ("el_deg", "deg", "-"),
           ("bending_rad", "rad", "-"), ("Agas_dB", "dB", "-")],
          [{"sourceRow": 24, "values": {k: float(v) for k, v in e.items() if k != "resultCells"}, "cells": e["resultCells"]} for e in ex],
          digest)


if __name__ == "__main__":
    main()
