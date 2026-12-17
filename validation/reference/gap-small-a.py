"""References for test/gap-small-a.test.ts (wire resonance, series RLC impedance, line loss split). Writes gap-small-a-reference.json.

Run (pinned environment: validation/requirements.txt):
    python -I validation/reference/gap-small-a.py

Nothing here imports or calls rftk. All at 50 digits in mpmath.
- Dipole resonance: f0 = k c / (2 L) with c = 299 792 458 m/s (ARRL end-effect factor k; Balanis sec. 4.6 for k = 1).
- Series RLC: Z = R + j w L + 1/(j w C) built from element values L = Q R / w0 and C = 1 / (w0^2 L)  (Pozar, Microwave
  Engineering 4th ed., sec. 6.1, Q0 = w0 L / R), not from the closed form X = R Q (f/f0 - f0/f).
- Line loss split: the RLGC coaxial model of Steer ch. 2 (R = Rs/(2 pi) (1/a + 1/b), G = w C tan(delta), low-loss terms
  R/(2 Z0) and G Z0/2) evaluated at three frequencies; the sums at two of them are the inputs, the term at the first is
  the expected split and the sum at the third is the expected prediction.
"""
import json
import os

from mpmath import mp, mpf, mpc, log, pi, sqrt, log10

mp.dps = 50
OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "gap-small-a-reference.json")
C0 = mpf(299792458)
out = {}

out["dipole"] = [
    {"L": L, "k": k, "f0": float(mpf(k) * C0 / (2 * mpf(L)))}
    for L in (0.5, 1.0, 2.0, 10.0, 20.0, 143.0 / 150.0 * 1.0)
    for k in (1.0, 0.95, 0.953, 0.9)
]

rlc = []
for R in (5, 50, 73.1):
    for f0 in (7.1e6, 146.55e6, 1.0e9):
        for Q in (1, 8, 40):
            w0 = 2 * pi * mpf(f0)
            Lh = mpf(Q) * mpf(R) / w0
            Ch = 1 / (w0 ** 2 * Lh)
            for ratio in (0.5, 0.9, 0.99, 1.0, 1.03, 1.2, 3.0):
                f = mpf(f0) * mpf(ratio)
                w = 2 * pi * f
                z = mpc(R, 0) + mpc(0, w * Lh) + 1 / mpc(0, w * Ch)
                rlc.append({"R": R, "f0": f0, "Q": Q, "f": float(f), "re": float(z.real), "im": float(z.imag)})
out["rlc"] = rlc

mu0 = 4 * pi * mpf("1e-7")
eps0 = mpf("8.8541878128e-12")


def coax_terms(f, d, D, er, tand, sigma):
    f, d, D, er, tand, sigma = (mpf(v) for v in (f, d, D, er, tand, sigma))
    a, b = d / 2, D / 2
    w = 2 * pi * f
    rs = sqrt(pi * f * mu0 / sigma)
    R = rs / (2 * pi) * (1 / a + 1 / b)
    Lh = mu0 / (2 * pi) * log(b / a)
    Cc = 2 * pi * eps0 * er / log(b / a)
    G = w * Cc * tand
    z0 = sqrt(Lh / Cc)
    db = 20 / log(10)
    return R / (2 * z0) * db, G * z0 / 2 * db  # dB per m


split = []
for geo in ((0.9e-3, 3.0e-3, 2.1, 5e-4, 5.8e7), (2.7e-3, 9.5e-3, 1.5, 2e-4, 5.0e7), (1.0e-3, 7.0e-3, 2.3, 1e-3, 4.0e7)):
    for f1, f2, f3 in ((150e6, 450e6, 1e9), (150e6, 450e6, 50e6), (144e6, 1296e6, 10e9), (30e6, 300e6, 3e9), (450e6, 150e6, 900e6)):
        c1, d1 = coax_terms(f1, *geo)
        c2, d2 = coax_terms(f2, *geo)
        c3, d3 = coax_terms(f3, *geo)
        split.append({
            "f1": f1, "f2": f2, "f3": f3, "loss1": float(c1 + d1), "loss2": float(c2 + d2),
            "cond1": float(c1), "diel1": float(d1), "loss3": float(c3 + d3),
        })
out["split"] = split

with open(OUT, "w") as fh:
    json.dump(out, fh, indent=None, separators=(",", ":"))
print("wrote", OUT, {k: len(v) for k, v in out.items()})
