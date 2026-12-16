"""References for test/chebyshev-an1.test.ts (Chebyshev type I power ratio, phase, group delay, Table 2.5.1 frequencies).
Writes chebyshev-an1-reference.json.

Run (pinned environment: validation/requirements.txt):
    python -I validation/reference/chebyshev-an1.py

Nothing here imports or calls rftk. The prototype comes from scipy.signal.cheby1(analog=True, output='zpk') (pass-band
edge at 1 rad/s where the response is down by the ripple, the normalisation of Steer sec. 2.5), the band-pass from
scipy.signal.lp2bp_zpk, the response from scipy.signal.freqs_zpk. Group delay is the analytic pole/zero sum of the
SciPy zpk form. The Table 2.5.1 frequencies are found by a bracketed root search (scipy.optimize.brentq) on the
SciPy response, so they are an independent check of the printed table.
"""
import json
import math
import os

import numpy as np
from scipy import optimize, signal

out = {"lowpass": [], "bandpass": [], "down": []}


def delay_zpk(z, p, w):
    # -d arg H(jw) / dw for H = k prod(s - z) / prod(s - p), s = jw
    d = 0.0
    for q in p:
        d += -q.real / ((w - q.imag) ** 2 + q.real**2)
    for q in z:
        d -= -q.real / ((w - q.imag) ** 2 + q.real**2)
    return d


for n in (1, 2, 3, 4, 5, 7):
    for rp in (0.01, 0.1, 0.5, 1.0, 3.0):
        z, p, k = signal.cheby1(n, rp, 1.0, analog=True, output="zpk")
        for w in (0.0, 0.1, 0.5, 0.9, 1.0, 1.1, 1.5, 2.5):
            _, h = signal.freqs_zpk(z, p, k, [w if w > 0 else 1e-300])
            out["lowpass"].append({"n": n, "rp": rp, "w": w, "p": float(abs(h[0]) ** 2), "c": float(np.cos(np.angle(h[0]))),
                                    "s": float(np.sin(np.angle(h[0]))), "tau": float(delay_zpk(z, p, w))})

for n in (1, 2, 3, 4, 6):
    for rp in (0.1, 1.0, 3.0):
        for f0, bw in ((10.0, 1.0), (10.0, 6.0), (1.0, 1.5)):
            z, p, k = signal.cheby1(n, rp, 1.0, analog=True, output="zpk")
            zb, pb, kb = signal.lp2bp_zpk(z, p, k, wo=f0, bw=bw)
            for r in (0.4, 0.8, 0.95, 1.0, 1.05, 1.3, 2.0):
                f = f0 * r
                _, h = signal.freqs_zpk(zb, pb, kb, [f])
                out["bandpass"].append({"n": n, "rp": rp, "f0": f0, "bw": bw, "f": f, "p": float(abs(h[0]) ** 2),
                                         "c": float(np.cos(np.angle(h[0]))), "s": float(np.sin(np.angle(h[0]))),
                                         "tau": float(delay_zpk(zb, pb, f) / (2 * math.pi))})

# Table 2.5.1 columns: root search of the SciPy response for the frequency where it is down by `down` dB from its maximum
for down in (1.0, 10 * math.log10(2)):  # Table 2.5.1 '3 dB down' is the half-power point
    for rp in (0.01, 0.1, 0.2, 1.0, 3.0):
        for n in (3, 5, 7, 9):
            if down < rp - 1e-12:
                continue
            z, p, k = signal.cheby1(n, rp, 1.0, analog=True, output="zpk")

            def loss(w):
                _, h = signal.freqs_zpk(z, p, k, [w])
                return -10 * math.log10(abs(h[0]) ** 2) - down

            # first crossing beyond the corner (loss increases monotonically for w >= 1)
            w = 1.0 if abs(loss(1.0)) < 1e-12 else optimize.brentq(loss, 1.0, 10.0, xtol=1e-14)
            out["down"].append({"n": n, "rp": rp, "down": down, "w": w})

with open(os.path.join(os.path.dirname(__file__), "chebyshev-an1-reference.json"), "w") as f:
    json.dump(out, f)
print({k: len(v) for k, v in out.items()})
