"""Extract the batch-B2 validation vectors from the ITU-R SG3 validation workbook (P.840-9, P.837-7, P.839-4,
P.676-13 Annex 2 statistical and Weibull sheets).

Usage (run with python -I so nothing is imported from the workbook folder):
    python -I validation/scripts/extract_valex_b2.py <path-to-CG-3M3J-13-ValEx-Rev8.3.1.xlsx> <out-dir>

Same rules as extract_valex.py: cached cell results at full double precision, sheet, column letter and row number
kept per value, nothing recomputed. Expected values are never produced by rftk code. The workbook revision 8.3.1
is used here; every cell this script reads equals revision 8.3.0 (checked cell by cell when this script was written).
"""

import hashlib
import json
import os
import sys

import openpyxl

SCRIPT_VERSION = "1.0.0"
SOURCE_ID = "itu-r-sg3-valex-8.3.1"
EDITION = "CG-3M3J-13-ValEx-Rev8.3.1"


def sha256(path):
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def table(ws, rows, columns):
    """Rows whose every requested cell is numeric; returns (rows, skipped row numbers)."""
    out, skipped = [], []
    for r in rows:
        values = {}
        ok = True
        for key, _unit, col in columns:
            v = ws[f"{col}{r}"].value
            if not isinstance(v, (int, float)) or isinstance(v, bool):
                ok = False
                break
            values[key] = float(v)
        if ok:
            out.append({"sourceRow": r, "values": values})
        elif ws[f"C{r}"].value is not None:
            skipped.append(r)
    return out, skipped


def write(out_dir, name, digest, meta, columns, rows, skipped):
    doc = {
        "schema": "rftk-fixture/1",
        "meta": {
            "sourceId": SOURCE_ID,
            "edition": EDITION,
            "sha256": digest,
            "extractor": f"validation/scripts/extract_valex_b2.py@{SCRIPT_VERSION}",
            "expectedRowCount": len(rows),
            "skippedRows": skipped,
            **meta,
        },
        "columns": [{"key": k, "unit": u, "column": c} for k, u, c in columns],
        "rows": rows,
    }
    with open(os.path.join(out_dir, name), "w", encoding="utf-8", newline="\n") as f:
        json.dump(doc, f, indent=1)
        f.write("\n")
    print(name, len(rows), "skipped", skipped)


def main():
    src, out_dir = sys.argv[1], sys.argv[2]
    os.makedirs(out_dir, exist_ok=True)
    digest = sha256(src)
    wb = openpyxl.load_workbook(src, data_only=True)

    # P.840-9: instantaneous / statistical (C..M) and log-normal (O..Z) tables share rows 21-52.
    ws = wb["P.840-9 A_Clouds"]
    cols = [("lat", "deg", "C"), ("lon", "deg", "D"), ("p", "%", "E"), ("f", "GHz", "F"), ("el", "deg", "G"),
            ("epsRe", "1", "H"), ("epsIm", "1", "I"), ("eta", "1", "J"), ("KL", "dB/(kg/m2)", "K"),
            ("Lred", "kg/m2", "L"), ("Ac", "dB", "M")]
    rows, sk = table(ws, range(21, 53), cols)
    write(out_dir, "p840-9-cloud-statistical.json", digest,
          {"model": "PROP-CLOUD-P840", "method": "ITU-R P.840-9 Annex 1 section 2, 3.2 eq 2-14", "sheet": ws.title,
           "edition_match": "same-edition", "inputs": ["f", "el", "Lred"], "outputs": ["epsRe", "epsIm", "eta", "KL", "Ac"],
           "note": "Lred is the P.840 integrated reduced cloud liquid water content L_red(p), supplied by the sheet "
                   "(from the P.840 digital map in the sheet). Columns H, I, J are at T = 273.75 K."},
          cols, rows, sk)
    cols = [("lat", "deg", "O"), ("lon", "deg", "P"), ("p", "%", "Q"), ("f", "GHz", "R"), ("el", "deg", "S"),
            ("KL", "dB/(kg/m2)", "T"), ("mL", "1", "U"), ("sL", "1", "V"), ("pL", "%", "W"), ("lnTerm", "1", "X"),
            ("AcZenith", "dB", "Y"), ("Ac", "dB", "Z")]
    rows, sk = table(ws, range(21, 53), cols)
    write(out_dir, "p840-9-cloud-lognormal.json", digest,
          {"model": "PROP-CLOUD-P840-LN", "method": "ITU-R P.840-9 Annex 1 section 3.3 eq 15-16", "sheet": ws.title,
           "edition_match": "same-edition", "inputs": ["f", "el", "p", "mL", "sL", "pL"],
           "outputs": ["KL", "lnTerm", "AcZenith", "Ac"],
           "note": "mL, sL, pL are the P.840 log-normal map parameters at the site, supplied by the sheet."},
          cols, rows, sk)

    # P.837-7 Rp: Annex 1 with monthly totals and temperatures given.
    ws = wb["P.837-7 Rp"]
    mt_cols = list("FGHIJKLMNOPQ")
    t_cols = ["R", "S", "T", "U", "V", "W", "X", "Y", "Z", "AA", "AB", "AC"]
    cols = [("lat", "deg", "C"), ("lon", "deg", "D"), ("p", "%", "E")]
    cols += [(f"mt{i + 1:02d}", "mm", c) for i, c in enumerate(mt_cols)]
    cols += [(f"t{i + 1:02d}", "degC", c) for i, c in enumerate(t_cols)]
    cols += [("P0annual", "%", "AP"), ("Rp", "mm/h", "AQ"), ("actualP", "%", "AR"), ("relErr", "%", "AS")]
    rows, sk = table(ws, range(22, ws.max_row + 1), cols)
    write(out_dir, "p837-7-rainfall-rate.json", digest,
          {"model": "PROP-RAIN-P837", "method": "ITU-R P.837-7 Annex 1 steps 1-8 (same equations as P.837-8 Annex 1 steps 5-8b)",
           "sheet": ws.title, "edition_match": "cross-edition", "inputs": ["p"] + [c[0] for c in cols[3:27]],
           "outputs": ["P0annual", "Rp"],
           "note": "Monthly mean total rainfall MT_ii and monthly mean surface temperature T_ii (degrees Celsius) are sheet inputs. "
                   "Rp was obtained by the sheet author with a bisection stopped at |relErr| < 0.001 percent of P."},
          cols, rows, sk)

    # P.839-4 rain height.
    ws = wb["P.839-4 Rain_Height"]
    cols = [("lat", "deg", "C"), ("lon", "deg", "D"), ("h0", "km", "F"), ("hR", "km", "G")]
    rows, sk = table(ws, range(22, ws.max_row + 1), cols)
    write(out_dir, "p839-4-rain-height.json", digest,
          {"model": "PROP-RAIN-P839", "method": "ITU-R P.839-4 recommends 2: hR = h0 + 0.36 km", "sheet": ws.title,
           "edition_match": "same-edition", "inputs": ["h0"], "outputs": ["hR"],
           "note": "h0 is the interpolated map value printed by the sheet."},
          cols, rows, sk)

    # P.676-13 Annex 2 statistical, oxygen and water vapour; case 1 rows 24-105, case 2 rows 111-187 (columns from
    # the period F onward are shifted by one in case 2 because of the month column).
    ws = wb["P.676-13 A_Gas_A2_STAT"]
    c1 = [("f", "GHz", "G"), ("Pmean", "hPa", "H"), ("el", "deg", "I"), ("rhoMean", "g/m3", "J"), ("Tmean", "K", "K"),
          ("p", "%", "N"), ("Pp", "hPa", "O"), ("Tp", "K", "P"), ("rhoP", "g/m3", "Q"), ("gammaO", "dB/km", "R"),
          ("a0", "1", "S"), ("b0", "1", "T"), ("c0", "1", "U"), ("d0", "1", "V"), ("h0", "km", "W"),
          ("AoZenith", "dB", "X"), ("Ao", "dB", "Y"),
          ("Vp", "kg/m2", "AF"), ("av", "1", "AH"), ("bv", "1", "AI"), ("cv", "1", "AJ"), ("dv", "1", "AK"),
          ("Kv", "dB/(kg/m2)", "AL"), ("AwZenith", "dB", "AM"), ("Aw", "dB", "AN"), ("Agas", "dB", "AP")]
    rows, sk = table(ws, range(24, 106), c1)
    write(out_dir, "p676-13-annex2-stat-case1.json", digest,
          {"model": "PROP-GAS-P676-A2-STAT", "method": "ITU-R P.676-13 Annex 2 sections 1.2 (eq 32-34) and 2.3 (eq 40-41)",
           "sheet": ws.title, "edition_match": "same-edition", "case": "annual statistics",
           "inputs": ["f", "Pmean", "el", "rhoMean", "Tmean", "p", "Pp", "Tp", "rhoP", "Vp", "av", "bv", "cv", "dv"],
           "outputs": ["gammaO", "h0", "AoZenith", "Ao", "Kv", "AwZenith", "Aw", "Agas"],
           "note": "a0..d0 and av..dv are the Part 1 and Part 2 data-file coefficients at f, printed by the sheet. "
                   "Non-numeric elevation rows (NON-GEO) are skipped (see skippedRows)."},
          c1, rows, sk)
    c2 = [("f", "GHz", "G"), ("Pmean", "hPa", "I"), ("el", "deg", "J"), ("rhoMean", "g/m3", "K"), ("Tmean", "K", "L"),
          ("p", "%", "O"), ("Pp", "hPa", "P"), ("Tp", "K", "Q"), ("rhoP", "g/m3", "R"), ("gammaO", "dB/km", "S"),
          ("a0", "1", "T"), ("b0", "1", "U"), ("c0", "1", "V"), ("d0", "1", "W"), ("h0", "km", "X"),
          ("AoZenith", "dB", "Y"), ("Ao", "dB", "Z"),
          ("Vp", "kg/m2", "AG"), ("av", "1", "AI"), ("bv", "1", "AJ"), ("cv", "1", "AK"), ("dv", "1", "AL"),
          ("Kv", "dB/(kg/m2)", "AM"), ("AwZenith", "dB", "AN"), ("Aw", "dB", "AO"), ("Agas", "dB", "AQ")]
    rows, sk = table(ws, range(111, ws.max_row + 1), c2)
    write(out_dir, "p676-13-annex2-stat-case2.json", digest,
          {"model": "PROP-GAS-P676-A2-STAT", "method": "ITU-R P.676-13 Annex 2 sections 1.2 (eq 32-34) and 2.3 (eq 40-41)",
           "sheet": ws.title, "edition_match": "same-edition", "case": "monthly statistics",
           "inputs": ["f", "Pmean", "el", "rhoMean", "Tmean", "p", "Pp", "Tp", "rhoP", "Vp", "av", "bv", "cv", "dv"],
           "outputs": ["gammaO", "h0", "AoZenith", "Ao", "Kv", "AwZenith", "Aw", "Agas"],
           "note": "Same quantities as case 1; the sheet has a month column H, so the letters differ."},
          c2, rows, sk)

    # Weibull water vapour approximation.
    ws = wb["P.676-13 A_Gas_A2_Weib"]
    cw = [("f", "GHz", "H"), ("Pmean", "hPa", "I"), ("Tmean", "K", "J"), ("rhoMean", "g/m3", "K"), ("p", "%", "F"),
          ("el", "deg", "G"), ("lambda", "kg/m2", "L"), ("kappa", "1", "M"), ("av", "1", "N"), ("bv", "1", "O"),
          ("cv", "1", "P"), ("dv", "1", "Q"), ("Kv", "dB/(kg/m2)", "R"), ("AwZenith", "dB", "S"), ("Aw", "dB", "T")]
    rows, sk = table(ws, range(21, ws.max_row + 1), cw)
    write(out_dir, "p676-13-annex2-weibull.json", digest,
          {"model": "PROP-GAS-P676-A2-WEIB", "method": "ITU-R P.676-13 Annex 2 section 2.4 eq 42-43", "sheet": ws.title,
           "edition_match": "same-edition",
           "inputs": ["f", "Pmean", "Tmean", "rhoMean", "p", "el", "lambda", "kappa", "av", "bv", "cv", "dv"],
           "outputs": ["Kv", "AwZenith", "Aw"],
           "note": "lambda is the Weibull scale and kappa the Weibull shape of integrated water vapour; "
                   "av..dv are the Part 2 data-file coefficients at f, printed by the sheet."},
          cw, rows, sk)


if __name__ == "__main__":
    main()
