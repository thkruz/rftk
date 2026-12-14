"""Independent references for test/p2modem-dvbs2-modcod.test.ts. Writes modem-dvbs2-p2-reference.json.

Run (pinned environment: validation/requirements.txt, mpmath 1.3.0):
    python -I validation/reference/modem-dvbs2-p2.py

The Table 13 values are typed in the test from the printed table (ETSI EN 302 307-1 V1.4.1, read 2026-12-14); this script
supplies the numbers that are computed, not printed: correctly rounded code-rate ratios (exact fractions converted to
double) and required C/N = Es/N0 - 10 log10(B/Rs) at 60 digits (docs/validation/modem-notes.md section 3).
"""
import json
import os
from fractions import Fraction

from mpmath import mp, mpf, log10

mp.dps = 60
OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "modem-dvbs2-p2-reference.json")
RATES = ["1/4", "1/3", "2/5", "1/2", "3/5", "2/3", "3/4", "4/5", "5/6", "8/9", "9/10"]
rate_values = {r: float(Fraction(r)) for r in RATES}
cases = [(4.03, 36e6, 30e6), (-2.35, 27.5e6, 27.5e6), (16.05, 36e6, 30e6), (10.21, 1e6, 0.8e6), (6.42, 100e6, 20e6), (1.0, 33e6, 27.5e6)]
cn = [{"esN0Db": e, "bHz": b, "rsHz": r, "cnDb": float(mpf(e) - 10 * log10(mpf(b) / mpf(r)))} for e, b, r in cases]
with open(OUT, "w", encoding="utf-8") as fh:
    json.dump({"rateValues": rate_values, "requiredCn": cn}, fh, indent=1, sort_keys=True)
    fh.write("\n")
print("wrote", OUT)
