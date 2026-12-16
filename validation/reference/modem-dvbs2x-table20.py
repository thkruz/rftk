"""Independent reference for test/matrix-mc-dvbs2x-modcod.test.ts. Writes modem-dvbs2x-table20-reference.json.

Parses the printed Tables 20a, 20b and 20c of ETSI EN 302 307-2 V1.4.1 (2024-08), clause 6, from the text layer of the
standard's PDF, extracted with `pdftotext -table -f 53 -l 54 <pdf> <text>` (xpdf). Nothing here reads rftk.

Run:
    python -I validation/reference/modem-dvbs2x-table20.py <text-file>

Column read: "Ideal Es/N0 [dB] (AWGN Linear Channel)". Decimal commas become points; "(note n)" markers are dropped and
kept as a per-entry note number. Printed decimals are two, except the four one-decimal entries of table 20c (BPSK-S 1/5,
BPSK-S 11/45, BPSK 1/5, BPSK 4/15) and the one-decimal Csat column, which this reference does not read.
"""
import json
import os
import re
import sys

OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "modem-dvbs2x-table20-reference.json")
NAME = r"((?:BPSK-S|BPSK|QPSK|8PSK|8APSK|16APSK|32APSK|64APSK|128APSK|256APSK) \d+/\d+(?:-L)?)"
NUM = r"(-?\d+,\d+)"

lines = [ln.rstrip() for ln in open(sys.argv[1], encoding="utf-8")]
tables = {"normal": {}, "medium": {}, "short": {}}
current = None
for ln in lines:
    if re.search(r"Table\s+20a", ln):
        current = "normal"
    elif re.search(r"Table\s+20b", ln):
        current = "medium"
    elif re.search(r"Table\s+20c", ln):
        current = "short"
    if current is None:
        continue
    if current == "normal":
        m = re.match(r"\s*" + NAME + r"\s+(\d,\d{6})\s+" + NUM + r"(?:\s+\(note\s+(\d)\))?", ln)
        if m:
            tables[current][m.group(1)] = {"esN0Db": float(m.group(3).replace(",", ".")), "printedDecimals": 2,
                                           "spectralEfficiency": float(m.group(2).replace(",", "."))}
    else:
        m = re.match(r"\s*" + NAME + r"\s+" + NUM + r"(?:\s+\(note\s+(\d)\))?", ln)
        if m:
            txt = m.group(2)
            tables[current][m.group(1)] = {"esN0Db": float(txt.replace(",", ".")), "printedDecimals": len(txt.split(",")[1])}
tables["normal"]["QPSK 2/9"]["note"] = 3  # "-2,85 (note 3)": the text layer splits the marker over the row
counts = {k: len(v) for k, v in tables.items()}
assert counts == {"normal": 39, "medium": 3, "short": 22}, counts
with open(OUT, "w", encoding="utf-8") as fh:
    json.dump({"source": "ETSI EN 302 307-2 V1.4.1 (2024-08) Tables 20a, 20b, 20c, clause 6", "tables": tables}, fh, indent=1, sort_keys=True)
    fh.write("\n")
print("wrote", OUT, counts)
