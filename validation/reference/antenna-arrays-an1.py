"""References for test/antenna-arrays-an1.test.ts (array factor of arbitrary elements, rectangular array, dipole array).
Writes antenna-arrays-an1-reference.json.

Run (pinned environment: validation/requirements.txt):
    python -I validation/reference/antenna-arrays-an1.py

Nothing here imports or calls rftk. Written from the printed text of Staelin, Electromagnetics and Applications
(MIT 6.013), eq. 10.4.5: field = element factor x sum_i I_i exp(-j k r_i), r_i the distance from element i to the
observer. The sum uses the exact distance to an observer at R = 1e12 wavelengths (mpmath, 40 digits), so the far-field
approximation r_i = r - rhat.p_i of the implementation is not used here. The dipole element factor is the radiation
integral of the sinusoidal current distribution (scipy.integrate.quad), not a closed form.
"""
import json
import os
import random

from mpmath import mp, mpf, mpc, cos, sin, sqrt, pi, exp
from scipy import integrate
import math

mp.dps = 40
R = mpf(10) ** 12


def factor(elements, theta_deg, phi_deg):
    t, f = mpf(theta_deg) * pi / 180, mpf(phi_deg) * pi / 180
    ox, oy, oz = R * sin(t) * cos(f), R * sin(t) * sin(f), R * cos(t)
    total = mpc(0)
    for (x, y, z, a, ph) in elements:
        ri = sqrt((ox - mpf(x)) ** 2 + (oy - mpf(y)) ** 2 + (oz - mpf(z)) ** 2)
        total += mpf(a) * exp(mpc(0, 1) * (mpf(ph) - 2 * pi * (ri - R)))  # common exp(-j k R) divided out
    return total


def dipole_eta(L, theta_deg):
    th = math.radians(theta_deg)
    s = math.sin(th)
    if abs(s) < 1e-12:
        return 0.0
    h = L / 2
    k = 2 * math.pi
    # radiation integral of I(z) = sin(k (h - |z|)); normalised so that the half-wave dipole peaks at 1 (value 2 / k at theta = 90 deg)
    val, _ = integrate.quad(lambda z: math.sin(k * (h - abs(z))) * math.cos(k * z * math.cos(th)), -h, h, epsabs=1e-14, epsrel=1e-14, limit=400)
    return abs((k / 2) * s * val)


rng = random.Random(1311)
out = {"general": [], "rect": [], "dipole": []}

for case in range(6):
    n = rng.choice([2, 3, 5, 7])
    els = [
        (rng.uniform(-1.5, 1.5), rng.uniform(-1.5, 1.5), rng.uniform(-1.5, 1.5), rng.uniform(0.1, 2), rng.uniform(-3, 3))
        for _ in range(n)
    ]
    for _ in range(6):
        th, ph = rng.uniform(1, 179), rng.uniform(-180, 180)
        v = factor(els, th, ph)
        out["general"].append({"elements": els, "theta": th, "phi": ph, "re": float(v.real), "im": float(v.imag)})

for (nx, ny, dx, dy, ax, ay) in [(4, 3, 0.5, 0.5, 0.0, 0.0), (6, 6, 0.6, 0.45, 0.7, -1.1), (1, 5, 0.5, 0.7, 0.0, 0.9), (3, 8, 1.1, 0.5, -0.4, 0.3)]:
    els = []
    for i in range(nx):
        for j in range(ny):
            els.append((i * dx, j * dy, 0.0, 1.0, i * ax + j * ay))
    for _ in range(12):
        th, ph = rng.uniform(1, 179), rng.uniform(-180, 180)
        v = factor(els, th, ph)
        out["rect"].append(
            {"nx": nx, "ny": ny, "dx": dx, "dy": dy, "ax": ax, "ay": ay, "theta": th, "phi": ph, "p": float(abs(v) ** 2 / mpf(nx * ny) ** 2)}
        )

# Yagi-like and dipole arrays: z-directed dipoles along the x axis (boom), caller-supplied currents
for (L, els) in [
    (0.5, [(-0.15, 0, 0, 0.8, math.pi), (0, 0, 0, 1.0, 0.0), (0.2, 0, 0, 0.7, -2.4), (0.45, 0, 0, 0.55, -2.9), (0.7, 0, 0, 0.4, -3.4)]),
    (0.45, [(0, 0, 0, 1.0, 0.0), (0, 0.5, 0, 1.0, 0.6), (0.3, 0.25, 0.0, 0.5, -1.0)]),
]:
    for _ in range(14):
        th, ph = rng.uniform(1, 179), rng.uniform(-180, 180)
        v = factor(els, th, ph)
        eta = dipole_eta(L, th)
        out["dipole"].append({"L": L, "elements": els, "theta": th, "phi": ph, "p": float(eta ** 2 * abs(v) ** 2)})

path = os.path.join(os.path.dirname(os.path.abspath(__file__)), "antenna-arrays-an1-reference.json")
with open(path, "w") as fh:
    json.dump(out, fh, indent=1)
print(len(out["general"]), len(out["rect"]), len(out["dipole"]))
