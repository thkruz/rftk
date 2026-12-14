"""Independent references for test/p2modem-pulse-shaping.test.ts. Writes modem-pulse-shaping-p2-reference.json.

Run (pinned environment: validation/requirements.txt, SciPy 1.15.1, NumPy 2.2.6, mpmath 1.3.0):
    python -I validation/reference/modem-pulse-shaping-p2.py

Nothing here imports or calls rftk. The root-raised-cosine transfer function is the printed sine form of
ETSI EN 302 307-1 V1.4.1 (2014-11) clause 5.6 (page 35 of the PDF):
    H(f) = 1                                              f < fN (1 - a)
    H(f) = sqrt(1/2 + 1/2 sin[(pi / (2 fN)) (fN - f) / a])  fN (1 - a) <= f <= fN (1 + a)
    H(f) = 0                                              f > fN (1 + a),   fN = 1/(2 Ts) = Rs / 2
The raised cosine is H^2 and the unit-peak RRC amplitude is H. Everything else is derived from H in mpmath (60 digits):
inverse Fourier transforms for the impulses (docs/validation/modem-notes.md section 2), integrals for the noise
bandwidth and partial power. The dB relations of section 2 are evaluated with mpmath log10.
Sections: spectrum, impulse, integrals, db.
"""
import json
import os

from mpmath import mp, mpf, quad, sqrt as msqrt, sin as msin, pi as mpi, cos as mcos, log10 as mlog10

mp.dps = 60
OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "modem-pulse-shaping-p2-reference.json")
PRINTED = [0.35, 0.25, 0.2]  # the roll-offs the standard prints
ALL = [0.2, 0.25, 0.35, 0.5, 1.0]


def etsi_h(u, a):
    """H at f = u Rs (u = f / Rs, so fN = 1/2); even in u."""
    u = abs(mpf(u))
    a = mpf(a)
    if u < (1 - a) / 2:
        return mpf(1)
    if u > (1 + a) / 2:
        return mpf(0)
    return msqrt(mpf(1) / 2 + mpf(1) / 2 * msin(mpi / 2 * (mpf(1) / 2 - u) / (a / 2)))


def f(x):
    return float(x)


# ---- spectrum -----------------------------------------------------------------------------------------------------
OFFS = [0, 0.1, 0.2, 0.3, 0.325, 0.35, 0.4, 0.45, 0.5, 0.55, 0.6, 0.65, 0.675, 0.7, 0.75, 1.0]
spectrum = []
for a in ALL:
    spectrum.append({"rollOff": a, "u": OFFS, "h": [f(etsi_h(u, a)) for u in OFFS]})

# ---- impulse (Rs = 1): p(t) = int RC(u) cos(2 pi u t) du, h(t) = int H(u) cos(2 pi u t) du ------------------------------
def inv_ft(fun, a, t):
    t = mpf(t)
    edges = [0, (1 - mpf(a)) / 2, (1 + mpf(a)) / 2]
    edges = sorted(set(edges))
    return 2 * quad(lambda u: fun(u, a) * mcos(2 * mpi * u * t), edges)


T = [0, 1e-7, 0.1, 0.25, 0.5, 1, 1.5, 2, 3.3, 7, 12.5]
def pair(a, t):
    if a == 0:
        v = f(inv_ft(lambda u, aa: mpf(1) if abs(u) < mpf(1) / 2 else mpf(0), a, t))
        return v, v
    return f(inv_ft(lambda u, aa: etsi_h(u, aa) ** 2, a, t)), f(inv_ft(etsi_h, a, t))


impulse = []
for a in [0.0, 0.2, 0.25, 0.35, 0.5, 1.0]:
    ts = list(T)
    near = []
    if a > 0:
        ts += [1 / (2 * a), 1 / (4 * a)]  # the removable singularities themselves
        for d in (1e-6, 1e-7, 1e-8):  # within d symbol periods of a singularity (defect probe)
            near += [1 / (2 * a) + d, 1 / (2 * a) - d, 1 / (4 * a) + d, 1 / (4 * a) - d]
    vals = [pair(a, t) for t in ts]
    nvals = [pair(a, t) for t in near]
    impulse.append(
        {"rollOff": a, "t": ts, "rc": [v[0] for v in vals], "rrc": [v[1] for v in vals], "nearT": near, "nearRc": [v[0] for v in nvals], "nearRrc": [v[1] for v in nvals]}
    )

# ---- integrals of RC = H^2 (Rs = 1) -------------------------------------------------------------------------------------
PAIRS = [(-2, 2), (0, 0.5), (0.2, 0.4), (-0.4, 0.3), (0.325, 0.675), (0.5, 0.6), (0.7, 3), (-0.1, 0.1), (0.3, 0.3)]
integrals = []
for a in PRINTED + [0.5, 1.0]:
    vals = []
    for lo, hi in PAIRS:
        pts = sorted(set([mpf(lo), mpf(hi)] + [x for x in [-(1 + mpf(a)) / 2, -(1 - mpf(a)) / 2, (1 - mpf(a)) / 2, (1 + mpf(a)) / 2, mpf(0)] if mpf(lo) < x < mpf(hi)]))
        vals.append(f(quad(lambda u: etsi_h(u, a) ** 2, pts)) if lo != hi else 0.0)
    total = quad(lambda u: etsi_h(u, a) ** 2, [-(1 + mpf(a)) / 2, -(1 - mpf(a)) / 2, (1 - mpf(a)) / 2, (1 + mpf(a)) / 2])
    energy = quad(lambda u: etsi_h(u, a) ** 2, [-(1 + mpf(a)) / 2, -(1 - mpf(a)) / 2, (1 - mpf(a)) / 2, (1 + mpf(a)) / 2])
    integrals.append({"rollOff": a, "pairs": [list(p) for p in PAIRS], "value": vals, "total": f(total), "energy": f(energy)})

# ---- dB relations (derived, docs/validation/modem-notes.md section 2) ---------------------------------------------------
cn_cases = [(10, 36e6, 30e6), (-3.5, 1e6, 1e6), (7.25, 45e6, 27.5e6), (0, 5e6, 20e6), (25, 100e6, 0.5e6)]
db = {
    "esn0_from_cn": [{"cnDb": c, "bHz": b, "rsHz": r, "esN0Db": f(c + 10 * mlog10(mpf(b) / mpf(r)))} for c, b, r in cn_cases],
    "cn_from_esn0": [{"esN0Db": c, "bHz": b, "rsHz": r, "cnDb": f(c - 10 * mlog10(mpf(b) / mpf(r)))} for c, b, r in cn_cases],
    "esn0_from_power": [
        {"cDbw": c, "n0DbwHz": n, "rsHz": r, "esN0Db": f(mpf(c) - mpf(n) - 10 * mlog10(mpf(r)))}
        for c, n, r in [(-100, -200, 1e6), (-120.5, -204.0, 27.5e6), (-90, -198.6, 3e6), (-150, -205.2, 1e5)]
    ],
    "eb_from_es": [
        {"esN0Db": e, "bits": b, "codeRate": r, "ebN0Db": f(mpf(e) - 10 * mlog10(mpf(b) * mpf(r)))}
        for e, b, r in [(10, 2, 0.5), (4.03, 2, 0.75), (6.62, 3, 2 / 3), (13.13, 4, 0.9), (16.05, 5, 0.9), (-2.35, 2, 0.25)]
    ],
    "es_from_eb": [
        {"ebN0Db": e, "bits": b, "codeRate": r, "esN0Db": f(mpf(e) + 10 * mlog10(mpf(b) * mpf(r)))}
        for e, b, r in [(10, 2, 0.5), (4.03, 2, 0.75), (6.62, 3, 2 / 3), (13.13, 4, 0.9), (16.05, 5, 0.9), (-2.35, 2, 0.25)]
    ],
    "info_rate": [
        {"rsHz": r, "bits": b, "codeRate": c, "bps": f(mpf(r) * b * mpf(c))}
        for r, b, c in [(27.5e6, 2, 0.5), (30e6, 3, 2 / 3), (1e6, 4, 0.9), (4.5e6, 5, 0.8), (0, 2, 0.5)]
    ],
}

out = {"spectrum": spectrum, "impulse": impulse, "integrals": integrals, "db": db}
with open(OUT, "w", encoding="utf-8") as fh:
    json.dump(out, fh, indent=1, sort_keys=True)
    fh.write("\n")
print("wrote", OUT)
