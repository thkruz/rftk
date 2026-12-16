"""References for test/antenna-matrix-d.test.ts (matrix batch D: antenna patterns, arrays, polarization, feed line).
Writes antenna-matrix-d-reference.json.

Run (pinned environment: validation/requirements.txt):
    python -I validation/reference/antenna-matrix-d.py

Nothing here imports or calls rftk. Each block is written from the printed text of its source, not from the implementation:
- S.672-4 recommends 1 and S.1528-1 recommends 1.2: equations (1) to (4b) and Table 1, literally, in mpmath at 50 digits.
- S.1528-1 recommends 1.3: Y, Z and the three-piece mask, literally, in mpmath.
- S.1528-1 recommends 1.4: Taylor illumination pattern with scipy.special.jv and scipy.special.jn_zeros.
- S.1428-1 recommends 1: the printed piecewise earth-station pattern, literally, in mpmath.
- Dipole: the radiation integral of the sinusoidal current distribution by scipy.integrate.quad (Staelin 6.013 eq. 11.2.6
  form), not the closed form 11.2.7.
- Linear array: the complex phasor sum of N elements (Staelin 6.013 eq. 10.4.7), a dense scan for lobe positions and a
  count of visible lobes either side of the grating-lobe spacing limit.
- Polarization: unit Jones vectors of two ellipses, |e1^H e2|^2; coherent coupling c = cos(psi) + sqrt(L) sin(psi) e^(j phi).
- Coaxial line: the RLGC model with the complex square root at 40 digits in mpmath.
"""
import json
import math
import os

import numpy as np
from mpmath import mp, mpf, mpc, log10 as mlog10, sqrt as msqrt, acosh as macosh, pi as mpi
from scipy import integrate, special

mp.dps = 50
OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "antenna-matrix-d-reference.json")
out = {}


# ---------------------------------------------------------------- S.672-4 / S.1528-1 recommends 1.2
def single_beam(gm, psib, ln, z, a, b, alpha, psi):
    gm, psib, ln, z, a, b, alpha, psi = (mpf(v) for v in (gm, psib, ln, z, a, b, alpha, psi))
    lf = mpf(0)
    lb = max(15 + ln + gm / 4 + 5 * mlog10(z), mpf(0))
    x = gm + ln + 25 * mlog10(b * psib)
    y = b * psib * mpf(10) ** (mpf("0.04") * (gm + ln - lf))
    if psi <= a * psib:
        return gm - 3 * (psi / psib) ** alpha
    if psi <= b * psib / 2:
        return gm + ln + 20 * mlog10(z)
    if psi <= b * psib:
        return gm + ln
    if psi <= y:
        return x - 25 * mlog10(psi)
    if psi <= 90:
        return lf
    return lb


def angle_grid(psib, ln, gm, a, b, z=1.0):
    psib = mpf(psib)
    y = b * psib * mpf(10) ** (mpf("0.04") * (gm + ln))
    pts = {0.0, 0.1 * float(psib), float(psib), 90.0, 180.0, 89.999, 90.001, 45.0, 120.0}
    # the Table 1 edge a psi_b is a step of the printed pattern (a = 2.58 is not exactly continuous), so its exact value is
    # left out: which side it falls on depends on rounding of the product
    pts.update({float(a * psib) * (1 - 1e-9), float(a * psib) * (1 + 1e-9)})
    # exact edge values are also left out where the printed pattern steps: at b psi_b / 2 when z differs from 1 (the
    # 20 log z term of (2a)) and at Y when Y exceeds 90 deg (the pattern jumps from (3) to (4b))
    for edge, steps in ((b * psib / 2, z != 1.0), (b * psib, False), (y, float(y) >= 90)):
        e = float(edge)
        pts.update({e * (1 - 1e-9), e * (1 + 1e-9), e * 0.9, e * 1.1})
        if not steps:
            pts.add(e)
    pts.update(float(psib) * 10 ** (k / 10) for k in range(0, 30))
    return sorted(p for p in pts if 0 <= p <= 180)


s672 = []
for gm in (28.0, 35.0, 46.5):
    for psib in (0.35, 1.6, 2.4):
        for ln, a in ((-20, 2.58), (-25, 2.58), (-25, 2.887)):
            for psi in angle_grid(psib, ln, gm, a, 6.32):
                v = single_beam(gm, psib, ln, 1, a, 6.32, 2, psi)
                s672.append({"gm": gm, "psib": psib, "ln": ln, "a": a, "psi": psi, "g": float(v)})
out["s672"] = s672

s1528 = []
K = {-15: 1.4, -20: 1.0, -25: 0.6, -30: 0.4}
for gm in (30.0, 42.0):
    for psib in (0.5, 1.6):
        for ln in (-15, -20, -25, -30):
            for z in (1.0, 1.5, 2.0, 3.0):
                a = mpf("2.58") * msqrt(1 - mpf(K[ln]) * mlog10(mpf(z)))
                for psi in angle_grid(psib, ln, gm, a, 6.32, z):
                    v = single_beam(gm, psib, ln, z, a, 6.32, mpf("1.5"), psi)
                    s1528.append({"gm": gm, "psib": psib, "ln": ln, "z": z, "psi": psi, "g": float(v)})
out["s1528"] = s1528

# ---------------------------------------------------------------- S.1528-1 recommends 1.3
mask = []
for orbit, ls in (("MEO", mpf(-12)), ("LEO", mpf("-6.75"))):
    for gm in (35.0, 40.0):
        for lf in (0.0, 3.0, 5.0):
            for psib in (1.6, 0.8):
                y = mpf(psib) * msqrt(-ls / 3)
                zz = y * mpf(10) ** (mpf("0.04") * (mpf(gm) + ls - mpf(lf)))
                pts = {0.0, psib, float(y), float(zz), 180.0, float(y) * (1 - 1e-9), float(y) * (1 + 1e-9), float(zz) * (1 - 1e-9), float(zz) * (1 + 1e-9)}
                pts.update(psib * 10 ** (k / 8) for k in range(0, 20))
                for psi in sorted(p for p in pts if 0 <= p <= 180):
                    p = mpf(psi)
                    if p <= y:
                        g = mpf(gm) - 3 * (p / mpf(psib)) ** 2
                    elif p <= zz:
                        g = mpf(gm) + ls - 25 * mlog10(p / y)
                    else:
                        g = mpf(lf)
                    mask.append({"orbit": orbit, "gm": gm, "lf": lf, "psib": psib, "psi": psi, "g": float(g), "y": float(y), "z": float(zz)})
out["s1528mask"] = mask

# ---------------------------------------------------------------- S.1528-1 recommends 1.4
taylor = []
for slr, l in ((20.0, 4), (25.0, 6), (30.0, 5), (17.5, 3)):
    mu = special.jn_zeros(1, l) / math.pi
    a = math.acosh(10 ** (slr / 20)) / math.pi
    sigma = mu[l - 1] / math.sqrt(a * a + (l - 0.5) ** 2)
    us = [1e-6, 0.3, 1.0, 2.5, 3.8317, 5.0, 8.0, 12.0, 20.0, 35.5, 60.0, 150.25]
    vals = []
    for u in us:
        num = 2 * special.jv(1, u) / u
        for i in range(1, l):
            num *= 1 - u**2 / (math.pi**2 * sigma**2 * (a * a + (i - 0.5) ** 2))
            num /= 1 - (u / (math.pi * mu[i - 1])) ** 2
        vals.append({"u": u, "dbRelative": 20 * math.log10(abs(num))})
    taylor.append({"slr": slr, "l": l, "a": a, "sigma": sigma, "mu": list(mu), "values": vals})
out["taylor"] = taylor

# ---------------------------------------------------------------- S.1428-1 recommends 1
def s1428(dl, psi):
    dl = mpf(dl)
    psi = mpf(psi)
    if dl <= 100:
        gmax = 20 * mlog10(dl) + mpf("7.7")
        g1 = 29 - 25 * mlog10(95 / dl)
        psim = 20 / dl * msqrt(gmax - g1)
        if psi < psim:
            return gmax - mpf("2.5e-3") * (dl * psi) ** 2
        if psi < 95 / dl:
            return g1
        if psi < mpf("33.1"):
            return 29 - 25 * mlog10(psi)
        if psi <= 80:
            return mpf(-9)
        if dl <= 25:
            return mpf(-5)
        if psi <= 120:
            return mpf(-4)
        return mpf(-9)
    gmax = 20 * mlog10(dl) + mpf("8.4")
    g1 = -1 + 15 * mlog10(dl)
    psim = 20 / dl * msqrt(gmax - g1)
    psir = mpf("15.85") * dl ** mpf("-0.6")
    if psi < psim:
        return gmax - mpf("2.5e-3") * (dl * psi) ** 2
    if psi < psir:
        return g1
    if psi < 10:
        return 29 - 25 * mlog10(psi)
    if psi < mpf("34.1"):
        return 34 - 30 * mlog10(psi)
    if psi < 80:
        return mpf(-12)
    if psi < 120:
        return mpf(-7)
    return mpf(-12)


s1428c = []
for dl in (20, 22.5, 25, 25.0001, 60, 100, 100.0001, 150, 400, 1000):
    pts = {0.0, 0.2, 0.5, 1, 2, 3, 5, 7, 10, 15, 20, 30, 33.1, 34.1, 45, 80, 100, 120, 150, 180}
    pts.update({33.1 - 1e-9, 33.1 + 1e-9, 34.1 - 1e-9, 34.1 + 1e-9, 80 - 1e-9, 80 + 1e-9, 120 - 1e-9, 120 + 1e-9, 10 - 1e-9, 10 + 1e-9})
    if dl <= 100:
        gmax = 20 * math.log10(dl) + 7.7
        g1 = 29 - 25 * math.log10(95 / dl)
        pts.update({20 / dl * math.sqrt(gmax - g1), 95 / dl})
        pts.update({20 / dl * math.sqrt(gmax - g1) * (1 + e) for e in (-1e-9, 1e-9)})
    else:
        gmax = 20 * math.log10(dl) + 8.4
        g1 = -1 + 15 * math.log10(dl)
        pm = 20 / dl * math.sqrt(gmax - g1)
        pr = 15.85 * dl**-0.6
        pts.update({pm, pr, pm * (1 - 1e-9), pm * (1 + 1e-9), pr * (1 - 1e-9), pr * (1 + 1e-9)})
    for psi in sorted(p for p in pts if 0 <= p <= 180):
        s1428c.append({"dl": dl, "psi": psi, "g": float(s1428(dl, psi))})
out["s1428"] = s1428c

# ---------------------------------------------------------------- dipole: radiation integral of the sinusoidal current
dip = []
for L in (0.05, 0.25, 0.5, 0.75, 1.0, 1.25, 1.5, 2.0):
    k = 2 * math.pi
    h = L / 2
    for th in (1, 10, 25, 45, 60, 75, 89, 90, 91, 120, 150, 170, 179):
        c = math.cos(math.radians(th))
        s = math.sin(math.radians(th))
        # F = (k / 2) sin(theta) * integral_{-h}^{h} sin(k (h - |z|)) cos(k z cos theta) dz, z in wavelengths
        f = lambda z: math.sin(k * (h - abs(z))) * math.cos(k * z * c)
        v = 2 * integrate.quad(f, 0, h, epsabs=1e-14, epsrel=1e-14, limit=400)[0]
        dip.append({"L": L, "theta": th, "f": abs(0.5 * k * s * v)})
out["dipole"] = dip

# ---------------------------------------------------------------- uniform linear array
ula = []
rng = np.random.default_rng(20261216)
cases = [(6, 0.5, 0.0), (6, 0.5, 1.0), (10, 0.5, -1.7), (8, 1.0, 0.0), (100, 2.0, 0.0), (4, 0.75, 2.2), (16, 0.6, -0.3), (1, 0.5, 0.0)]
for n, d, delta in cases:
    for th in list(np.linspace(0.5, 179.5, 24)) + list(rng.uniform(0, 180, 6)):
        k = 2 * math.pi
        el = np.arange(n)
        s = np.sum(np.exp(1j * el * (delta + k * d * math.cos(math.radians(th)))))
        ula.append({"n": n, "d": d, "delta": delta, "theta": float(th), "p": float(abs(s) ** 2 / n**2)})
out["ula"] = ula


def lobes_by_scan(n, d, delta):
    th = np.linspace(0, 180, 720001)
    psi = delta + 2 * math.pi * d * np.cos(np.radians(th))
    el = np.arange(n)
    p = np.empty(th.size)
    for i in range(0, th.size, 100000):
        p[i : i + 100000] = np.abs(np.exp(1j * np.outer(psi[i : i + 100000], el)).sum(axis=1)) / n
    idx = np.nonzero(p >= 1 - 1e-7)[0]
    groups = []
    for i in idx:
        if groups and i - groups[-1][-1] <= 2:
            groups[-1].append(int(i))
        else:
            groups.append([int(i)])
    res = []
    for g in groups:
        if g[0] == 0:
            res.append(0.0)
        elif g[-1] == th.size - 1:
            res.append(180.0)
        else:
            res.append(float(th[int(round(np.mean(g)))]))
    return res


lobe_cases = []
for n, d, delta in ((6, 0.5, 0.0), (6, 1.0, 0.0), (10, 2.0, 0.0), (8, 0.75, 1.3), (12, 1.5, -2.0)):
    lobe_cases.append({"n": n, "d": d, "delta": delta, "lobes": lobes_by_scan(n, d, delta)})
out["lobes"] = lobe_cases

grating = []
for scan in (0.0, 15.0, 30.0, 45.0, 60.0, 75.0):
    lim = 1 / (1 + math.sin(math.radians(scan)))
    row = {"scan": scan, "limit": lim}
    for tag, d in (("below", 0.995 * lim), ("above", 1.005 * lim)):
        n = 12
        delta = -2 * math.pi * d * math.sin(math.radians(scan))
        # visible lobes: count full-strength lobes with the brute-force scan, including the end-fire samples
        row[tag] = len(lobes_by_scan(n, d, delta))
    grating.append(row)
out["grating"] = grating

# ---------------------------------------------------------------- polarization: Jones vectors
def jones(r, tau_deg, hand):
    eps = math.atan(1 / r) if np.isfinite(r) else 0.0
    sgn = 1.0 if hand == "left" else -1.0
    t = math.radians(tau_deg)
    base = np.array([math.cos(eps), 1j * sgn * math.sin(eps)])
    rot = np.array([[math.cos(t), -math.sin(t)], [math.sin(t), math.cos(t)]])
    return rot @ base


pol = []
for _ in range(400):
    r1 = float(np.exp(rng.uniform(0, 3)))
    r2 = float(np.exp(rng.uniform(0, 3)))
    t1, t2 = (float(v) for v in rng.uniform(-90, 90, 2))
    h1, h2 = (str(v) for v in rng.choice(["left", "right"], 2))
    e1, e2 = jones(r1, t1, h1), jones(r2, t2, h2)
    pol.append({"r1": r1, "t1": t1, "h1": h1, "r2": r2, "t2": t2, "h2": h2, "rho": float(abs(np.vdot(e1, e2)) ** 2)})
special_pol = []
for (r1, t1, h1, r2, t2, h2) in [
    (1.0, 0, "left", 1.0, 0, "left"), (1.0, 0, "left", 1.0, 0, "right"), (math.inf, 0, "left", math.inf, 90, "left"),
    (math.inf, 0, "left", 1.0, 0, "right"), (math.inf, 10, "left", math.inf, 55, "left"), (2.0, 30, "left", 2.0, 120, "right"),
    (3.0, 0, "left", 1.0, 0, "left"), (3.0, 0, "left", 1.0, 0, "right"),
]:
    e1, e2 = jones(r1, t1, h1), jones(r2, t2, h2)
    special_pol.append({"r1": None if math.isinf(r1) else r1, "t1": t1, "h1": h1, "r2": None if math.isinf(r2) else r2, "t2": t2, "h2": h2, "rho": float(abs(np.vdot(e1, e2)) ** 2)})
out["pol"] = pol
out["polSpecial"] = special_pol

xpd = []
for psi in (0, 10, 30, 45, 60, 80, 89, 90, 120, -35):
    for x in (0, 10, 25, 40):
        for phi in (0, 45, 90, 135, 180, 270):
            L = 10 ** (-x / 10)
            c = math.cos(math.radians(psi)) + math.sqrt(L) * math.sin(math.radians(psi)) * np.exp(1j * math.radians(phi))
            p = abs(c) ** 2
            xpd.append({"psi": psi, "xpd": x, "phi": phi, "loss": None if p < 1e-20 else float(-10 * math.log10(p))})
out["xpd"] = xpd

# ---------------------------------------------------------------- coaxial line, RLGC model at 40 digits
mp.dps = 40
C0 = mpf(299792458)
MU0 = 4 * mpi * mpf("1e-7")
EPS0 = 1 / (MU0 * C0**2)
coax = []
for f, d, D, er, tand, sigma in [
    (1e8, 0.9e-3, 3.0e-3, 2.1, 2e-4, 5.8e7),
    (1e9, 0.9e-3, 3.0e-3, 2.1, 2e-4, 5.8e7),
    (1e10, 0.9e-3, 3.0e-3, 2.1, 2e-4, 5.8e7),
    (2.4e9, 2.74e-3, 9.5e-3, 1.0, 0.0, 5.8e7),
    (4e9, 1.12e-3, 3.6e-3, 2.3, 1e-3, 3.5e7),
    (3e7, 7.25e-3, 24.6e-3, 2.25, 4e-4, 5.8e7),
    (1e6, 1e-3, 3.5e-3, 1.5, 0.05, 1e6),
]:
    f_, a_, b_ = mpf(f), mpf(d) / 2, mpf(D) / 2
    w = 2 * mpi * f_
    rs = msqrt(mpi * f_ * MU0 / mpf(sigma))
    R = rs / (2 * mpi) * (1 / a_ + 1 / b_)
    ln = mp.log(b_ / a_)
    Lh = MU0 / (2 * mpi) * ln
    Cc = 2 * mpi * EPS0 * mpf(er) / ln
    G = w * Cc * mpf(tand)
    gamma = msqrt(mpc(R, w * Lh) * mpc(G, w * Cc))
    z0 = msqrt(Lh / Cc)
    coax.append({
        "f": f, "d": d, "D": D, "er": er, "tand": tand, "sigma": sigma,
        "alpha": float(gamma.real), "z0": float(z0), "ac": float(R / (2 * z0)), "ad": float(G * z0 / 2),
    })
out["coax"] = coax

# ---------------------------------------------------------------- scan loss, 50 digits
mp.dps = 50
scan = []
for th in (0, 10, 30, 45, 60, 75, 85, 89.9):
    for n in (0, 1, 1.5, 2.3):
        scan.append({"theta": th, "n": n, "loss": float(-10 * mpf(n) * mlog10(mp.cos(mpf(th) * mpi / 180)))})
out["scan"] = scan

with open(OUT, "w") as fh:
    json.dump(out, fh, indent=None, separators=(",", ":"))
print("wrote", OUT, {k: len(v) for k, v in out.items()})
