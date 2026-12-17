"""Independent reference for test/mean-radiating-temperature.test.ts. Writes p372-tmr-reference.json next to this file.

Run (pinned environment: validation/requirements.txt; mpmath):
    python -I validation/reference/p372-tmr.py <path to Tmr_approx.txt>

Reads the ITU-R P.372-18 data file directly (not the generated rftk table), checks its shape, records exact column sums
and every 10th row, and evaluates equation 11/13 with linear interpolation in frequency at 40 digits for off-grid
frequencies. Nothing here imports or calls rftk.
"""
import hashlib
import json
import os
import sys

from mpmath import mp, mpf, floor

mp.dps = 40
# The reference rows are ITU data: written to the private validation data (RFTK_PRIVATE_DATA), never to the public tree.
OUT = os.path.join(os.environ["RFTK_PRIVATE_DATA"], "validation", "reference", "p372-tmr-reference.json")
raw = open(sys.argv[1], "rb").read()
rows = [[mpf(x) for x in line.split()] for line in raw.decode("ascii").splitlines() if line.strip()]
assert len(rows) == 399 and rows[0][0] == 1 and rows[-1][0] == 200


def coef(f):
    f = mpf(f)
    i = int(floor((f - 1) / mpf("0.5")))
    i = min(i, len(rows) - 2)
    lo, hi = rows[i], rows[i + 1]
    w = (f - lo[0]) / (hi[0] - lo[0])
    return [lo[k] + w * (hi[k] - lo[k]) for k in (1, 2, 3, 4)]


def tmr(f, ts, ps, rho):
    a, b, c, d = coef(f)
    return a + b * mpf(ts) + c * mpf(ps) + d * mpf(rho)


cases = []
for f in (1, 1.25, 1.5, 2.2, 5.77, 10, 14.25, 22.235, 31.4, 55, 55.1, 90.33, 118.75, 183.31, 199.75, 200):
    for ts, ps, rho in ((288.15, 1013.25, 7.5), (260, 900, 0.5), (305, 1000, 25), (230, 600, 0)):
        cases.append({"f": f, "ts": ts, "ps": ps, "rho": rho, "tmr": float(tmr(f, ts, ps, rho))})
data = {
    "sha256": hashlib.sha256(raw).hexdigest(),
    "columnSums": [float(sum(r[k] for r in rows)) for k in range(5)],
    "everyTenthRow": [[float(x) for x in rows[i]] for i in range(0, 399, 10)],
    "cases": cases,
}
with open(OUT, "w", newline="\n") as fh:
    json.dump(data, fh, indent=1)
print("wrote p372-tmr-reference.json", len(cases))
