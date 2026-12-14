"""Independent references for test/filters.test.ts. Writes filters-reference.json next to this file.

Run (SciPy 1.13.1 and NumPy 1.26 tested; SciPy 1.12 with NumPy 2 does not import):
    python -I validation/reference/filters.py

Nothing here imports or calls rftk. Expected values come from scipy.signal on the analog transfer functions.

Butterworth band-pass. rftk's centreHz c is the midpoint of the -3 dB edges and bandwidthHz W their spacing, so the
edges are f1 = c - W/2 and f2 = c + W/2. The reference is the SciPy analog design
    zpk = scipy.signal.butter(n, [w1, w2], 'bandpass', analog=True, output='zpk'),  H = scipy.signal.freqs_zpk
SciPy builds it by lp2bp_zpk, the exact low-pass to band-pass substitution
    s -> (s^2 + w0^2) / (s BW),  w0 = sqrt(w1 w2) (geometric centre),  BW = w2 - w1
(SciPy lp2bp_zpk documentation, Notes). Frequencies are in units of c (scale invariant). zpk is used rather than
(b, a) because (b, a) is ill-conditioned for narrow bands. Sources: docs/validation/filters-notes.md.
"""
import json
import math
import os

import numpy as np
import scipy.signal as sg
from scipy.integrate import quad
from mpmath import mp, mpf, sin as msin, pi as mpi, quad as mquad, inf as minf

mp.dps = 30
OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "filters-reference.json")


def bp_power(n, frac, f):
    f1, f2 = 1 - frac / 2, 1 + frac / 2
    z, p, k = sg.butter(n, [f1, f2], "bandpass", analog=True, output="zpk")
    _, h = sg.freqs_zpk(z, p, k, np.atleast_1d(np.asarray(f, dtype=float)))
    return np.abs(h) ** 2


def bp_power_mp(n, frac, f):
    """Cross-check only: |H|^2 = 1/(1+Omega^2n) in 30 digits (written from the lp2bp definition, not from rftk)."""
    f1, f2 = 1 - mpf(frac) / 2, 1 + mpf(frac) / 2
    om = abs((mpf(f) ** 2 - f1 * f2) / ((f2 - f1) * mpf(f)))
    return 1 / (1 + om ** (2 * n))


FRACS = [0.01, 0.024, 0.05, 0.2, 0.6, 1.0, 1.6]  # 0.024 = 36 MHz at 1.5 GHz
ORDERS = [1, 2, 3, 4, 6, 8]
RATIOS = [1.003, 1.02, 1.1, 1.5, 3.0]
LOW = [1e-3, 1e-2, 0.1]
HIGH = [3.0, 10.0, 100.0]

cases = []
worst = 0.0
for frac in FRACS:
    f1, f2 = 1 - frac / 2, 1 + frac / 2
    f0 = math.sqrt(f1 * f2)
    for n in ORDERS:
        pts = {"edge_low": f1, "edge_high": f2, "arith_centre": 1.0, "geo_centre": f0, "x3_above": 1 + 1.5 * frac}
        for r in RATIOS:
            pts[f"geo_up_{r}"] = f0 * r
            pts[f"geo_down_{r}"] = f0 / r
        for v in LOW:
            pts[f"low_{v}"] = v
        for v in HIGH:
            pts[f"high_{v}"] = v
        names = list(pts)
        fs = [pts[k] for k in names]
        pw = bp_power(n, frac, fs)
        for k, f, p in zip(names, fs, pw):
            ref = float(bp_power_mp(n, frac, f))
            worst = max(worst, abs(p - ref) / ref)
        cases.append({"order": n, "fraction": frac, "points": [{"name": k, "f": f, "power": float(p)} for k, f, p in zip(names, fs, pw)]})
print("max relative SciPy vs 30-digit lp2bp check:", worst)
assert worst < 1e-9

# Equivalent noise bandwidth: integrate the SciPy |H|^2 over f in (0, inf), in units of W = frac.
enbw = []
for frac in [0.01, 0.2, 1.0, 1.6]:
    for n in [1, 2, 4, 6]:
        f1, f2 = 1 - frac / 2, 1 + frac / 2
        f0 = math.sqrt(f1 * f2)
        g = lambda f: float(bp_power(n, frac, f)[0])
        edges = [0.0, f1 * 0.5, f1, f0, f2, 2 * f2, 20 * f2]
        total = 0.0
        for a, b in zip(edges[:-1], edges[1:]):
            total += quad(g, a, b, epsabs=0, epsrel=1e-11, limit=400)[0]
        # tail: |H|^2 ~ 1/(1 + (f/B)^2n): integrate on the substitution f = 20 f2 / u
        tail = quad(lambda u: g(20 * f2 / u) * 20 * f2 / u**2, 0, 1, epsabs=0, epsrel=1e-11, limit=400)[0]
        total += tail
        # Cross-check by mpmath on the analytic form.
        mpv = mquad(lambda f: bp_power_mp(n, frac, f), [0, f1, f0, f2, 2, minf])
        assert abs(total - float(mpv)) / total < 1e-8, (frac, n, total, mpv)
        enbw.append({"order": n, "fraction": frac, "enbw_over_centre": total, "enbw_over_bandwidth": total / frac})
        print("ENBW", frac, n, total / frac, "formula", float((mpi / (2 * n)) / msin(mpi / (2 * n))))


with open(OUT, "w", newline="\n") as fh:
    json.dump(
        {"scipy": __import__("scipy").__version__, "numpy": np.__version__, "bandpass": cases, "enbw": enbw},
        fh,
        indent=1,
    )
print("wrote", OUT)
