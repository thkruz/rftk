"""Independent references for test/ip3-cascade.test.ts. Writes ip3-cascade-reference.json next to this file.

Run (pinned environment: validation/requirements.txt; mpmath 1.3.0):
    python -I validation/reference/ip3-cascade.py

Nothing here imports or calls rftk. Source: M. Steer, Microwave and RF Design IV: Modules, section 7.2
"Nonlinear Distortion of a Cascaded System".

  organized    eq. (7.2.13), the input-referred form: (1/IIP3_T)^(1/2) = (1/IIP3_1)^(1/2) + (G_1/IIP3_2)^(1/2) + ...
               + (G_(m-1) ... G_1 / IIP3_m)^(1/2). rftk uses the output-referred form (7.2.12); this script takes the
               other route (IIP3_i = OIP3_i / G_i, powers in mW) so a slip in either form shows up.
  unorganized  eq. (7.2.16), the input-referred form: 1/IIP3_T = 1/IIP3_1 + G_1/IIP3_2 + ... + G_(m-1) ... G_1 / IIP3_m.
  example      Steer Example 7.2.3 prints OIP3_T = 5772 mW = 37.6 dBm (organized) and 9091 mW = 39.6 dBm (unorganized) for
               G1 = G2 = 20 dB, OIP3_1 = 30 dBm, OIP3_2 = 40 dBm.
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
    """stages: list of (gain dB, OIP3 dBm). Returns total gain dB and both models, input- and output-referred."""
    gains = [mpf(10) ** (mpf(g) / 10) for g, _ in stages]
    iip3 = [mw(o) / g for (_, o), g in zip(stages, gains)]  # IIP3_i = OIP3_i / G_i, mW
    cum = mpf(1)
    org = mpf(0)
    unorg = mpf(0)
    for g, ip in zip(gains, iip3):
        org += sqrt(cum / ip)
        unorg += cum / ip
        cum *= g
    iip3_org = 1 / org**2
    iip3_unorg = 1 / unorg
    return {
        "stages": [[float(g), float(o)] for g, o in stages],
        "gainDb": float(dbm(cum)),
        "organizedIip3Dbm": float(dbm(iip3_org)),
        "organizedOip3Dbm": float(dbm(iip3_org * cum)),
        "unorganizedIip3Dbm": float(dbm(iip3_unorg)),
        "unorganizedOip3Dbm": float(dbm(iip3_unorg * cum)),
    }


cases = [
    [(20, 30), (20, 40)],  # Steer Example 7.2.3
    [(15, 25)],  # single stage returns itself
    [(-3, 100), (20, 15), (10, 30)],  # lossy front end, LNA, mixer-like stage
    [(10, 20), (10, 20), (10, 20), (10, 20)],  # identical stages
    [(25, 35), (-6, 20), (18, 28), (12, 33), (-1.5, 45)],  # five stages, mixed gain and loss
    [(0, 10), (0, 10)],  # unity gains: equal OIP3
    [(30, 40), (30, 10)],  # high gain ahead of a weak stage
]
out = {"cases": [run(c) for c in cases]}
ex = run([(20, 30), (20, 40)])
out["example"] = {
    "stages": ex["stages"],
    "printedOrganizedOip3Mw": 5772,
    "printedOrganizedOip3Dbm": 37.6,
    "printedUnorganizedOip3Mw": 9091,
    "printedUnorganizedOip3Dbm": 39.6,
    "computedOrganizedOip3Mw": float(mw(ex["organizedOip3Dbm"])),
    "computedUnorganizedOip3Mw": float(mw(ex["unorganizedOip3Dbm"])),
}
with open(OUT, "w") as f:
    json.dump(out, f, indent=1)
print("wrote", OUT)
print(out["example"])
