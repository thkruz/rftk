"""References for test/apsk-union-bound-an1.test.ts (union bound on the symbol error rate of APSK constellations).
Writes apsk-union-bound-an1-reference.json.

Run (pinned environment: validation/requirements.txt):
    python -I validation/reference/apsk-union-bound-an1.py

Nothing here imports or calls rftk. Constellations are built from the text and figures of ETSI EN 302 307-1 V1.4.1
5.4.3 and 5.4.4 (ring point counts 4/12 and 4/12/16, phases pi/4, pi/12 and 0, ring ratios of tables 9 and 10, normalised to
unit mean energy). Three quantities per case:
  union  - Gallager 6.450 sec. 8.4.1: (1/M) sum_j sum_{k != j} Q(d_jk / (2 sigma)), sigma^2 = 1 / (2 Es/N0), Q by scipy.stats.norm.sf.
  exact  - the exact ML symbol error rate by numerical integration: for each point the Voronoi cell is convex and contains the
           point, so in polar coordinates about it the error probability is (1 / 2 pi) integral over theta of
           exp(-r(theta)^2 / (2 sigma^2)), with r(theta) the distance to the nearest perpendicular bisector the ray crosses.
           Evaluated by 64-point Gauss-Legendre between the angles where r(theta) has a kink (no Monte Carlo, no rftk).
  closed - for QPSK and 16-QAM, the textbook closed form of the exact SER (2 p - p^2 = 1 - (1 - p)^2 with the per-axis PAM error p),
           which also checks the polar integral itself.
"""
import json
import math
import os

import numpy as np
from scipy.stats import norm


def apsk(counts, phases, ratios):
    radii = [1.0] + list(ratios)
    e = sum(c * r * r for c, r in zip(counts, radii)) / sum(counts)
    pts = []
    for c, r, ph in zip(counts, radii, phases):
        for k in range(c):
            a = ph + 2 * math.pi * k / c
            pts.append((r * math.cos(a) / math.sqrt(e), r * math.sin(a) / math.sqrt(e)))
    return np.array(pts)


def qam16():
    v = np.array([-3, -1, 1, 3], float)
    p = np.array([(x, y) for x in v for y in v])
    return p / math.sqrt((p**2).sum(1).mean())


def union(pts, snr):
    sigma = math.sqrt(1 / (2 * snr))
    s = 0.0
    m = len(pts)
    for j in range(m):
        for k in range(m):
            if j != k:
                s += norm.sf(np.hypot(*(pts[j] - pts[k])) / (2 * sigma))
    return s / m


_gx, _gw = np.polynomial.legendre.leggauss(64)


def exact(pts, snr):
    """Exact ML SER: polar integral about each point, Gauss-Legendre between the angles where r(theta) is not smooth
    (where a bisector starts to be crossed, proj = 0, or where two bisectors are crossed at the same distance)."""
    sigma2 = 1 / (2 * snr)
    m = len(pts)
    total = 0.0
    for j in range(m):
        oth = np.array([pts[k] - pts[j] for k in range(m) if k != j])
        d2 = (oth**2).sum(1)
        ang = [0.0, 2 * math.pi]
        n = len(oth)
        for a in range(n):
            t = math.atan2(oth[a][0], -oth[a][1])  # u perpendicular to o_a: proj_a = 0
            ang += [t % (2 * math.pi), (t + math.pi) % (2 * math.pi)]
            for b in range(a + 1, n):
                w = d2[a] * oth[b] - d2[b] * oth[a]  # u perpendicular to w: equal distance to both bisectors
                t = math.atan2(w[0], -w[1])
                ang += [t % (2 * math.pi), (t + math.pi) % (2 * math.pi)]
        ang = np.unique(np.round(np.array(ang), 14))
        lo, hi = ang[:-1], ang[1:]
        keep = hi - lo > 1e-12
        lo, hi = lo[keep], hi[keep]
        mid, half = (hi + lo) / 2, (hi - lo) / 2
        th = mid[:, None] + half[:, None] * _gx[None, :]
        u = np.stack([np.cos(th), np.sin(th)], -1)  # (intervals, nodes, 2)
        proj = u @ oth.T  # (intervals, nodes, n)
        with np.errstate(divide="ignore", invalid="ignore"):
            r = np.where(proj > 1e-15, d2[None, None, :] / (2 * proj), np.inf).min(-1)
        f = np.exp(-(r * r) / (2 * sigma2))
        total += ((f * _gw[None, :]).sum(1) * half).sum() / (2 * math.pi)
    return total / m


sets = {
    "QPSK": (apsk([4], [math.pi / 4], []), None),
    "16QAM": (qam16(), None),
}
for g in (3.15, 2.85, 2.75, 2.70, 2.60, 2.57):
    sets[f"16APSK g={g}"] = (apsk([4, 12], [math.pi / 4, math.pi / 12], [g]), ("16APSK", [g]))
for g1, g2 in ((2.84, 5.27), (2.72, 4.87), (2.64, 4.64), (2.54, 4.33), (2.53, 4.30)):
    sets[f"32APSK g={g1},{g2}"] = (apsk([4, 12, 16], [math.pi / 4, math.pi / 12, 0.0], [g1, g2]), ("32APSK", [g1, g2]))

out = []
for name, (pts, spec) in sets.items():
    assert abs((pts**2).sum(1).mean() - 1) < 1e-12
    for esn0_db in (4.0, 8.0, 12.0, 16.0, 20.0, 24.0):
        snr = 10 ** (esn0_db / 10)
        u = union(pts, snr)
        e = exact(pts, snr)
        c = None
        if name == "QPSK":
            q1 = norm.sf(math.sqrt(snr))
            c = 2 * q1 - q1 * q1
        if name == "16QAM":
            p = 2 * (1 - 1 / 4) * norm.sf(math.sqrt(3 * snr / 15))
            c = 2 * p - p * p
        if c is not None:
            assert abs(e - c) <= 1e-9 * c, (name, esn0_db, e, c)
        assert u >= e * (1 - 1e-9), (name, esn0_db, u, e)
        out.append({"name": name, "family": spec[0] if spec else None, "ratios": spec[1] if spec else None,
                    "points": pts.tolist(), "esn0Db": esn0_db, "union": u, "exact": e, "closed": c})
with open(os.path.join(os.path.dirname(__file__), "apsk-union-bound-an1-reference.json"), "w") as f:
    json.dump(out, f)
print(len(out))
for o in out:
    if o["esn0Db"] in (12.0, 24.0) and ("g=2.85" in o["name"] or "2.53" in o["name"] or o["name"] in ("QPSK", "16QAM")):
        print(o["name"], o["esn0Db"], o["union"], o["exact"], o["union"] / o["exact"])
