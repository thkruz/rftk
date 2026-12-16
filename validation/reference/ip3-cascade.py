"""Independent references for test/ip3-cascade.test.ts. Writes ip3-cascade-reference.json next to this file.

Run (pinned environment: validation/requirements.txt; mpmath 1.3.0):
    python -I validation/reference/ip3-cascade.py

Nothing here imports or calls rftk. Source: Agilent Technologies, R. VanDyke, "Practical Intercept Measurements and
Cascaded Intermod Equations" (2007), page 2, "Cascaded Intermod Equations". Written from the printed equations:

  coherent       1/ITOI = 1/ITOI_1 + 1/(ITOI_2/G_1) + ... + 1/(ITOI_n/(G_1 G_2 ... G_(n-1)))
  non-coherent   1/ITOI^2 = 1/ITOI_1^2 + 1/(ITOI_2/G_1)^2 + ... + 1/(ITOI_n/(G_1 G_2 ... G_(n-1)))^2

ITOI is the numeric stage input third-order intercept and G the numeric stage gain (linear, powers in mW).
"""
import json
import os

from mpmath import mp, mpf, log10, sqrt

mp.dps = 60
OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "ip3-cascade-reference.json")


def mw(dbm):
    return mpf(10) ** (mpf(dbm) / 10)


def dbm(p_mw):
    return 10 * log10(p_mw)


def run(stages):
    """stages: list of (gain dB, stage input IP3 dBm)."""
    coh = mpf(0)
    inc = mpf(0)
    cum = mpf(1)  # G_1 ... G_(i-1)
    for g, ip in stages:
        term = 1 / (mw(ip) / cum)  # 1 / (ITOI_i / (G_1 ... G_(i-1)))
        coh += term
        inc += term**2
        cum *= mpf(10) ** (mpf(g) / 10)
    iip3_coh = 1 / coh
    iip3_inc = 1 / sqrt(inc)
    return {
        "stages": [[float(g), float(i)] for g, i in stages],
        "gainDb": float(dbm(cum)),
        "coherentIip3Dbm": float(dbm(iip3_coh)),
        "coherentOip3Dbm": float(dbm(iip3_coh * cum)),
        "incoherentIip3Dbm": float(dbm(iip3_inc)),
        "incoherentOip3Dbm": float(dbm(iip3_inc * cum)),
    }


cases = [
    [(10, 0), (10, 10)],  # regression case: IIP3 0 and 10 dBm, first-stage gain 10 dB
    [(15, 10)],  # single stage returns itself
    [(-3, 30), (20, -5), (10, 5)],  # lossy front end, LNA, mixer-like stage
    [(10, 10), (10, 10), (10, 10), (10, 10)],  # identical stages
    [(25, 10), (-6, 26), (18, 10), (12, 21), (-1.5, 40)],  # five stages, mixed gain and loss
    [(0, 10), (0, 10)],  # unity gains: equal intercepts
    [(30, 10), (30, -20)],  # high gain ahead of a weak stage
]
out = {"cases": [run(c) for c in cases]}
reg = out["cases"][0]
# Closed form for the regression case: terms 1 and 10/10 = 1 (mW^-1) so coherent IIP3 = 1/2 mW, incoherent 1/sqrt(2) mW.
assert abs(reg["coherentIip3Dbm"] - (-3.010300)) < 5e-7, reg
assert abs(reg["incoherentIip3Dbm"] - (-1.505150)) < 5e-7, reg
out["regression"] = {
    "stages": reg["stages"],
    "coherentIip3Dbm": -3.0103,
    "incoherentIip3Dbm": -1.50515,
    "computedCoherentIip3Dbm": reg["coherentIip3Dbm"],
    "computedIncoherentIip3Dbm": reg["incoherentIip3Dbm"],
}
with open(OUT, "w") as f:
    json.dump(out, f, indent=1)
print("wrote", OUT)
print(out["regression"])
