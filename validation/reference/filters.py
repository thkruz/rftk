"""Independent references for test/filters.test.ts. Writes filters-reference.json next to this file.

Run (pinned environment: validation/requirements.txt, SciPy 1.15.1 and NumPy 2.2.6):
    python -I validation/reference/filters.py

Nothing here imports or calls rftk. Expected values come from scipy.signal on the analog transfer functions.

Butterworth band-pass. rftk's centreHz f0 is the frequency of peak transmission, the geometric centre sqrt(f1 f2) of the
-3 dB edges, and bandwidthHz B their spacing f2 - f1, so the edges are f1,2 = (-/+ B + sqrt(B^2 + 4 f0^2)) / 2. Every case
here is defined by its two edges (f1, f2); f0 and B are derived with the independent Python functions edges_from() and
geo_from() below (not rftk). The reference is the SciPy analog design
    zpk = scipy.signal.butter(n, [w1, w2], 'bandpass', analog=True, output='zpk'),  H = scipy.signal.freqs_zpk
SciPy builds it by lp2bp_zpk, the exact low-pass to band-pass substitution
    s -> (s^2 + w0^2) / (s BW),  w0 = sqrt(w1 w2) (geometric centre),  BW = w2 - w1
(SciPy lp2bp_zpk documentation, Notes). Two families: "geometric" cases choose B/f0 (1 to 500 percent, so B > 2 f0 is
included) and get edges from the formula; "arith_converted" cases are the physical filters of the previous contract
(edges 1 -/+ frac/2, arithmetic centre 1) with their edges converted to (f0, B). Frequencies written to the JSON are in
units of f0. zpk is used rather than (b, a) because (b, a) is ill-conditioned for narrow bands.
Sources: docs/validation/filters-notes.md.

Notch. H(s) = (s^2 + (w0/Qz) s + w0^2) / (s^2 + (w0/Qp) s + w0^2), evaluated with scipy.signal.freqs on the
coefficient lists [1, 1/Qz, 1] and [1, 1/Qp, 1] (w0 = 1, frequencies in units of f0). Ideal notch: 1/Qz = 0 (RBJ audio
EQ cookbook, "notch" analog prototype, Q = f0/BW with BW the -3 dB bandwidth). Finite depth: the RBJ "peakingEQ"
prototype H(s) = (s^2 + s A/Q + 1) / (s^2 + s/(A Q) + 1) with A < 1 is the same family, Qz = Q/A, Qp = A Q, centre
power gain A^4 = (Qp/Qz)^2. rftk fixes the -3.0103 dB bandwidth BW instead of Q; solving |H|^2 = 1/2 gives (derivation
in docs/validation/filters-notes.md) Qp = (f0/BW) sqrt(1 - 2 * 10^(-D/10)), Qz = Qp 10^(D/20), valid for D > 3.0103 dB.
The script uses that formula only to choose the transfer function; the recorded edge values are SciPy evaluations at
the independent edge frequencies x = BW/(2 f0) +/- sqrt(1 + (BW/(2 f0))^2), which the test requires to be 1/2.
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


def edges_from(f0, bw):
    """f1,2 = (-/+ B + sqrt(B^2 + 4 f0^2)) / 2, evaluated in 30 digits (lower edge without cancellation)."""
    f0, bw = mpf(f0), mpf(bw)
    root = mp.sqrt(bw * bw + 4 * f0 * f0)
    return float(2 * f0 * f0 / (bw + root)), float((bw + root) / 2)


def geo_from(f1, f2):
    """Geometric centre and spacing of two edges, in 30 digits."""
    return float(mp.sqrt(mpf(f1) * mpf(f2))), float(mpf(f2) - mpf(f1))


def bp_power(n, f1, f2, f):
    z, p, k = sg.butter(n, [f1, f2], "bandpass", analog=True, output="zpk")
    _, h = sg.freqs_zpk(z, p, k, np.atleast_1d(np.asarray(f, dtype=float)))
    return np.abs(h) ** 2


def bp_power_mp(n, f1, f2, f):
    """Cross-check only: |H|^2 = 1/(1+Omega^2n) in 30 digits (written from the lp2bp definition, not from rftk)."""
    f1, f2 = mpf(f1), mpf(f2)
    om = abs((mpf(f) ** 2 - f1 * f2) / ((f2 - f1) * mpf(f)))
    return 1 / (1 + om ** (2 * n))


GEO_FRACS = [0.01, 0.024, 0.05, 0.2, 0.6, 1.0, 1.6, 2.0, 3.0, 5.0]  # B / f0; 0.024 = 36 MHz at 1.5 GHz
ARITH_FRACS = [0.01, 0.024, 0.05, 0.2, 0.6, 1.0, 1.6]  # W / c for the old arithmetic-centred physical filters
ORDERS = [1, 2, 3, 4, 6, 8]
RATIOS = [1.003, 1.02, 1.1, 1.5, 3.0]
LOW = [1e-3, 1e-2, 0.1]
HIGH = [3.0, 10.0, 100.0]

# (origin, B/f0 key, edges in arbitrary units)
defs = []
for frac in GEO_FRACS:
    f1, f2 = edges_from(1.0, frac)
    defs.append(("geometric", frac, f1, f2, None))
for afrac in ARITH_FRACS:
    f1, f2 = 1 - afrac / 2, 1 + afrac / 2
    f0, bw = geo_from(f1, f2)
    defs.append(("arith_converted", float(mpf(f2 - f1) / mp.sqrt(mpf(f1) * mpf(f2))), f1, f2, afrac))

cases = []
worst = 0.0
for origin, key, f1, f2, afrac in defs:
    f0, bw = geo_from(f1, f2)
    # all frequencies in units of f0
    e1, e2 = f1 / f0, f2 / f0
    for n in ORDERS:
        pts = {"centre": 1.0, "edge_low": e1, "edge_high": e2, "arith_mid": (e1 + e2) / 2, "x3_above": e2 + 1.5 * (e2 - e1)}
        for r in RATIOS:
            pts[f"geo_up_{r}"] = r
            pts[f"geo_down_{r}"] = 1 / r
        for v in LOW:
            pts[f"low_{v}"] = v
        for v in HIGH:
            pts[f"high_{v}"] = v
        names = list(pts)
        fs = [pts[k] for k in names]
        pw = bp_power(n, e1, e2, fs)
        for k, f, p in zip(names, fs, pw):
            ref = float(bp_power_mp(n, e1, e2, f))
            worst = max(worst, abs(p - ref) / ref)
        cases.append(
            {
                "order": n,
                "fraction": key,
                "origin": origin,
                "arithFraction": afrac,
                "points": [{"name": k, "f": f, "power": float(p)} for k, f, p in zip(names, fs, pw)],
            }
        )
print("max relative SciPy vs 30-digit lp2bp check:", worst)
assert worst < 1e-9

# Equivalent noise bandwidth: integrate the SciPy |H|^2 over f in (0, inf), in units of f0 = 1, B = frac.
enbw = []
for frac in [0.01, 0.2, 1.0, 1.6, 3.0, 5.0]:
    for n in [1, 2, 4, 6]:
        f1, f2 = edges_from(1.0, frac)
        g = lambda f: float(bp_power(n, f1, f2, f)[0])
        edges = [0.0, f1 * 0.5, f1, 1.0, f2, 2 * f2, 20 * f2]
        total = 0.0
        for a, b in zip(edges[:-1], edges[1:]):
            total += quad(g, a, b, epsabs=0, epsrel=1e-11, limit=400)[0]
        # tail: |H|^2 ~ 1/(1 + (f/B)^2n): integrate on the substitution f = 20 f2 / u
        tail = quad(lambda u: g(20 * f2 / u) * 20 * f2 / u**2, 0, 1, epsabs=0, epsrel=1e-11, limit=400)[0]
        total += tail
        # Cross-check by mpmath on the analytic form.
        mpv = mquad(lambda f: bp_power_mp(n, f1, f2, f), [0, f1, 1, f2, 2 * f2, minf])
        assert abs(total - float(mpv)) / total < 1e-8, (frac, n, total, mpv)
        enbw.append({"order": n, "fraction": frac, "enbw_over_centre": total, "enbw_over_bandwidth": total / frac})
        print("ENBW", frac, n, total / frac, "formula", float((mpi / (2 * n)) / msin(mpi / (2 * n))))

# Independent helper references (edges <-> centre/bandwidth), computed in 30 digits from the formulas.
edge_pairs = []
from_edge_pairs = []  # (f1, f2) as doubles -> exact centre and spacing of those doubles
for f0, bw in [(1.5e9, 36e6), (1.0, 0.01), (1.0, 1.0), (1.0, 2.0), (1.0, 3.0), (1.0, 5.0), (1.0, 20.0), (137e6, 5e3), (10e9, 30e9)]:
    f1, f2 = edges_from(f0, bw)
    edge_pairs.append({"centreHz": f0, "bandwidthHz": bw, "lowerHz": f1, "upperHz": f2})
for f1, f2 in [(1.0, 4.0), (2.0e9, 2.4e9), (1e3, 1e6), (100.0, 100.5)]:
    f0, bw = geo_from(f1, f2)
    edge_pairs.append({"centreHz": f0, "bandwidthHz": bw, "lowerHz": f1, "upperHz": f2})
for e in list(edge_pairs):
    c, b = geo_from(e["lowerHz"], e["upperHz"])
    from_edge_pairs.append({"lowerHz": e["lowerHz"], "upperHz": e["upperHz"], "centreHz": c, "bandwidthHz": b})


def notch_power(qz_inv, qp_inv, x):
    _, h = sg.freqs([1.0, qz_inv, 1.0], [1.0, qp_inv, 1.0], np.atleast_1d(np.asarray(x, dtype=float)))
    return np.abs(h) ** 2


notch = []
for bwf in [0.01, 0.1, 0.5, 1.0, 2.0]:  # BW / f0
    h = bwf / 2
    x_lo, x_hi = -h + math.sqrt(1 + h * h), h + math.sqrt(1 + h * h)  # independent -3 dB geometry, x = f/f0
    for depth in [None, 3.5, 10.0, 30.0, 60.0]:
        if depth is None:
            qp_inv = bwf
            qz_inv = 0.0
        else:
            qp_inv = bwf / math.sqrt(1 - 2 * 10 ** (-depth / 10))
            qz_inv = qp_inv * 10 ** (-depth / 20)
        pts = {"centre": 1.0, "edge_low": x_lo, "edge_high": x_hi}
        for r in [1.001, 1.01, 1.1, 1.5, 3.0]:
            pts[f"geo_up_{r}"] = r
            pts[f"geo_down_{r}"] = 1 / r
        pts.update({"low_0.001": 1e-3, "low_0.1": 0.1, "high_10": 10.0, "high_1000": 1000.0, "arith_up_0.2": 1.2, "arith_down_0.2": 0.8})
        names = list(pts)
        pw = notch_power(qz_inv, qp_inv, [pts[k] for k in names])
        notch.append(
            {
                "bandwidthOverCentre": bwf,
                "depthDb": depth,
                "points": [{"name": k, "f": pts[k], "power": float(p)} for k, p in zip(names, pw)],
            }
        )

with open(OUT, "w", newline="\n") as fh:
    json.dump(
        {"scipy": __import__("scipy").__version__, "numpy": np.__version__, "bandpass": cases, "enbw": enbw, "edges": edge_pairs, "fromEdges": from_edge_pairs, "notch": notch},
        fh,
        indent=1,
    )
print("wrote", OUT)
