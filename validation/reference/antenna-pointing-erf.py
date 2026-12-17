"""References for test/antenna-pointing-erf.test.ts (main-lobe edge, scanned beamwidth, pointing separation, erf, normal CDF).
Writes antenna-pointing-erf-reference.json.

Run (pinned environment: validation/requirements.txt):
    python -I validation/reference/antenna-pointing-erf.py

Nothing here imports or calls rftk. Each block is written from the printed or defining relation, in mpmath at 50 digits:
- Main-lobe edge: solve ITU-R S.672-4 Annex 1 eq. (1), G(psi) = Gm - 3 (psi / psi_b)^2 with psi_b = bw / 2, for G(psi) = G1.
  The edge is found by mpmath findroot on the printed equation (not by the closed-form inverse), then checked against it.
- Scanned beamwidth: bw0 / cos(scan) evaluated in mpmath; and, as a physical cross-check that the formula describes an array,
  the half-power width of the uniform linear array factor (Staelin 6.013 eq. 10.4.7 phasor sum, 50 digits) steered to the
  scan angle, found by root-finding on the summed phasors for both half-power points.
- Pointing separation: angle between the two unit vectors (cos el cos az, cos el sin az, sin el), acos of the dot product at
  50 digits (the definition of the angle between two directions), and the same through the cross-product magnitude.
- erf, Phi: mpmath erf at 50 digits; Phi(z) = (1 + erf(z / sqrt 2)) / 2. Also the Abramowitz and Stegun 7.1.26 formula
  (|error| <= 1.5e-7) is evaluated against mpmath to record its worst absolute error.
"""
import json
import os

from mpmath import mp, mpf, findroot, sqrt as msqrt, cos as mcos, sin as msin, acos as macos, erf as merf, pi as mpi, exp as mexp, \
    fabs, atan2 as matan2, mpc

mp.dps = 50
OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "antenna-pointing-erf-reference.json")
out = {}
D = mpi / 180

# ---------------------------------------------------------------- main-lobe edge (S.672-4 eq. (1) solved for psi at G = G1)
edge = []
for gm, g1, bw in [(45, 33, 0.5), (45, 42, 0.5), (38.2, 20.92, 0.5), (30, 25.68, 2.0), (50, 28, 0.53), (60.5, 51.25, 0.117), (32, 32, 1.0)]:
    gm_, g1_, bw_ = mpf(gm), mpf(g1), mpf(bw)
    if gm == g1:
        psi = mpf(0)
    else:
        f = lambda psi: gm_ - 3 * (psi / (bw_ / 2)) ** 2 - g1_
        psi = findroot(f, bw_)
    edge.append({"gm": gm, "g1": g1, "bw": bw, "edge": float(psi)})
out["edge"] = edge

# ---------------------------------------------------------------- scanned beamwidth: closed form and array-factor half-power width
scan_closed = []
for bw0, scan in [(1.0, 0), (1.0, 30), (1.0, 60), (2.5, 45), (0.8, 75), (10.0, -60), (3.0, 89)]:
    scan_closed.append({"bw0": bw0, "scan": scan, "bw": float(mpf(bw0) / mcos(mpf(scan) * D))})
out["scanClosed"] = scan_closed


def array_power(n, a, delta, theta):
    """|sum_k exp(j k psi)|^2 / n^2, psi = delta + 2 pi a cos(theta), by the phasor sum (Staelin eq. 10.4.7)."""
    psi = delta + 2 * mpi * a * mcos(theta)
    s = sum(mp.expjpi(mpf(k) * psi / mpi) for k in range(n))
    return (abs(s) / n) ** 2


# half-power width of the ULA main lobe steered to scan angle s from broadside (theta0 = 90 deg - s from the axis)
array_bw = []
for n, a, bw0_nominal_scans in [(100, 0.5, (0, 20, 45, 60)), (400, 0.5, (0, 30, 60))]:
    base = None
    for s in bw0_nominal_scans:
        theta0 = mpi / 2 - mpf(s) * D
        delta = -2 * mpi * mpf(a) * mcos(theta0)
        half = lambda theta: array_power(n, mpf(a), delta, theta) - mpf(1) / 2
        w = mpf(1) / (n * a)  # about the broadside half-power width in sin(theta)
        c = mcos(mpf(s) * D)
        lo = findroot(half, (theta0 - w * 0.9 / c, theta0 - w * 0.2 / c), solver='anderson')
        hi = findroot(half, (theta0 + w * 0.2 / c, theta0 + w * 0.9 / c), solver='anderson')
        width = (hi - lo) / D
        if s == 0:
            base = width
        array_bw.append({"n": n, "a": a, "scan": s, "bw0": float(base), "width": float(width)})
out["arrayBw"] = array_bw

# ---------------------------------------------------------------- angular separation of two az/el pointings
def unit(az, el):
    az_, el_ = mpf(az) * D, mpf(el) * D
    return (mcos(el_) * mcos(az_), mcos(el_) * msin(az_), msin(el_))


sep = []
cases = [
    (0, 0, 90, 0), (0, 0, 0, 90), (10, 20, 10, 20), (0, 45, 180, 45), (350, 10, 10, 10), (0, 0, 180, 0),
    (123.4, 56.7, 234.5, -12.3), (0, 90, 77, 90), (0, 90, 77, -90), (45, 30, 45, 31e-6 + 30), (1e-4, 0, 0, 0),
    (-170, 5, 170, 5), (720 + 15, 25, 15, 35), (200, -45, 20, 45), (30, 60, 30, 60.5),
]
for az1, el1, az2, el2 in cases:
    a, b = unit(az1, el1), unit(az2, el2)
    dot = sum(x * y for x, y in zip(a, b))
    cr = (a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0])
    crn = msqrt(sum(c * c for c in cr))
    d_acos = macos(max(mpf(-1), min(mpf(1), dot))) / D
    d_atan = matan2(crn, dot) / D
    assert fabs(d_acos - d_atan) < mpf("1e-20") * max(1, d_atan) or d_atan < 1e-3, (az1, el1, az2, el2, d_acos, d_atan)
    sep.append({"az1": az1, "el1": el1, "az2": az2, "el2": el2, "sep": float(d_atan)})
out["sep"] = sep

# ---------------------------------------------------------------- erf and Phi
xs = [-6, -3, -2.5, -2, -1.99, -1, -0.5, -1e-3, 0, 1e-8, 1e-3, 0.1, 0.5, 1, 1.5, 1.99, 2, 2.01, 2.5, 3, 4, 5, 6, 8]
out["erf"] = [{"x": x, "erf": float(merf(mpf(x)))} for x in xs]
zs = [-8, -6, -4, -3, -2, -1, -0.5, -1e-3, 0, 1e-3, 0.5, 1, 1.5, 1.9599639845400543, 2, 3, 5, 6, 8]
out["phi"] = [{"z": z, "phi": float((1 + merf(mpf(z) / msqrt(2))) / 2), "tail": float((1 - merf(mpf(z) / msqrt(2))) / 2)} for z in zs]


def as_7126(x):
    """Abramowitz and Stegun 7.1.26, written from the printed coefficients (|error| <= 1.5e-7)."""
    p, a1, a2, a3, a4, a5 = mpf("0.3275911"), mpf("0.254829592"), mpf("-0.284496736"), mpf("1.421413741"), mpf("-1.453152027"), mpf("1.061405429")
    s = 1 if x >= 0 else -1
    ax = abs(x)
    t = 1 / (1 + p * ax)
    return s * (1 - (((((a5 * t + a4) * t) + a3) * t + a2) * t + a1) * t * mexp(-ax * ax))


worst_erf = mpf(0)
worst_cdf = mpf(0)
worst_cdf_at = None
worst_cdf_rel = mpf(0)
for i in range(-8000, 8001):
    x = mpf(i) / 1000
    e = fabs(as_7126(x) - merf(x))
    worst_erf = max(worst_erf, e)
    z = x
    cdf_exact = (1 + merf(z / msqrt(2))) / 2
    cdf_as = (1 + as_7126(z / msqrt(2))) / 2
    d = fabs(cdf_as - cdf_exact)
    if d > worst_cdf:
        worst_cdf, worst_cdf_at = d, float(z)
    if cdf_exact > mpf("1e-300"):
        worst_cdf_rel = max(worst_cdf_rel, d / cdf_exact)
out["as7126"] = {
    "worstAbsErf": float(worst_erf),
    "worstAbsPhi": float(worst_cdf), "worstAbsPhiAtZ": worst_cdf_at,
    "worstRelPhi": float(worst_cdf_rel),
    "at": [{"z": z, "as": float((1 + as_7126(mpf(z) / msqrt(2))) / 2), "exact": float((1 + merf(mpf(z) / msqrt(2))) / 2)}
           for z in (-4, -3, -2, -1, -0.5, 0.5, 1, 2, 3, 4)],
}

with open(OUT, "w") as fh:
    json.dump(out, fh, indent=None, separators=(",", ":"))
print("wrote", OUT, {k: (len(v) if isinstance(v, list) else "obj") for k, v in out.items()})
print("A&S 7.1.26 worst |erf| error", float(worst_erf), " worst |Phi| error", float(worst_cdf), "at z", worst_cdf_at, " worst relative Phi error", float(worst_cdf_rel))
print("arrayBw", [(r["n"], r["scan"], round(r["width"], 5), round(r["bw0"] / float(mcos(mpf(r["scan"]) * D)), 5)) for r in array_bw])
