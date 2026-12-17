"""References for test/bessel-numerics.test.ts: Bessel low-pass response at orders 1 to 20 in all three normalisations.
Writes bessel-mpmath-reference.json.

Run (pinned environment plus mpmath):
    python -I validation/reference/bessel-mpmath.py

Nothing here imports or calls rftk and no polynomial roots are used. H(s) = theta_n(0) / theta_n(f s) with the reverse Bessel
polynomial theta_n(s) = sum_k a_k s^k, a_k = (2n - k)! / (2^(n - k) k! (n - k)!) (Thomson 1949; Analog Devices, Basic Linear
Design, ch. 8), evaluated directly at s = j f w in 60-digit mpmath arithmetic:
    power  |H|^2 = a_0^2 / |theta_n(j f w)|^2
    phase  -arg theta_n(j f w)   (stored as cos and sin, so no 2 pi branch is compared)
    delay  -d(phase)/dw = f Re(theta_n'(j f w) / theta_n(j f w))   in 1 / (rad/s) of the corner
with the normalisation factor f: 'delay' f = 1; 'phase' f = a_0^(1/n) (Thomson's asymptotic Butterworth match); 'magnitude'
f solves |theta_n(j f)|^2 = 2 a_0^2 (3 dB down at the corner, bisection at 60 digits).
"""
import json
import os

import mpmath as mp

mp.mp.dps = 60

WS = ["0", "1e-6", "0.01", "0.1", "0.3", "0.7", "1", "1.5", "3", "8", "20"]


def coeffs(n):
    return [mp.factorial(2 * n - k) / (mp.mpf(2) ** (n - k) * mp.factorial(k) * mp.factorial(n - k)) for k in range(n + 1)]


def theta(a, s):
    v = mp.mpc(0)
    for c in reversed(a):
        v = v * s + c
    return v


def dtheta(a, s):
    v = mp.mpc(0)
    for k in range(len(a) - 1, 0, -1):
        v = v * s + k * a[k]
    return v


def factor(a, n, norm):
    if norm == "delay":
        return mp.mpf(1)
    if norm == "phase":
        return a[0] ** (mp.mpf(1) / n)
    lo, hi = mp.mpf(0), mp.mpf(1)
    while abs(theta(a, 1j * hi)) ** 2 < 2 * a[0] ** 2:
        hi *= 2
    for _ in range(220):
        mid = (lo + hi) / 2
        if abs(theta(a, 1j * mid)) ** 2 < 2 * a[0] ** 2:
            lo = mid
        else:
            hi = mid
    return (lo + hi) / 2


out = []
for n in range(1, 21):
    a = coeffs(n)
    for norm in ("delay", "phase", "magnitude"):
        f = factor(a, n, norm)
        rows = []
        for ws in WS:
            w = mp.mpf(ws)
            s = 1j * f * w
            t = theta(a, s)
            rows.append({
                "w": float(w),
                "p": float(a[0] ** 2 / abs(t) ** 2),
                "c": float((t.real) / abs(t)),
                "s": float(-t.imag / abs(t)),
                "tau": float(f * (dtheta(a, s) / t).real),
            })
        out.append({"n": n, "norm": norm, "rows": rows})

here = os.path.dirname(os.path.abspath(__file__))
with open(os.path.join(here, "bessel-mpmath-reference.json"), "w") as fh:
    json.dump(out, fh)
