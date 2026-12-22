"""References for test/analog-prototypes-pf1.test.ts (Chebyshev II, Bessel and elliptic analog low-pass prototypes).
Writes analog-prototypes-pf1-reference.json.

Run (pinned environment: validation/requirements.txt, plus mpmath for the elliptic degree equation):
    python -I validation/reference/analog-prototypes-pf1.py

Nothing here imports or calls rftk. Responses come from scipy.signal.cheby2 / bessel / ellip (analog=True, output='zpk')
and scipy.signal.freqs_zpk, which are SciPy's implementations of the same filters (different code from rftk: Cephes
elliptic functions, Aberth iteration on the modified Bessel function K_(n+1/2)). Group delay is the pole sum of the SciPy
zpk form (zeros on the imaginary axis add none). The elliptic stop-band edge 1 / k is found independently with mpmath at
40 digits: solve n K'(m) / K(m) = K'(k1^2) / K(k1^2) for m by bisection on mpmath.ellipk, then 1 / sqrt(m).
The 2nd-order Bessel values 3 / sqrt 13 and 1 / sqrt 2 are the hand-calculable checks of the guide.
"""
import json
import math
import os

import mpmath as mp
import numpy as np
from scipy import signal

mp.mp.dps = 40


def delay_zpk(p, w):
    return float(sum(-q.real / ((w - q.imag) ** 2 + q.real**2) for q in p))


def sample(z, p, k, ws):
    rows = []
    for w in ws:
        _, h = signal.freqs_zpk(z, p, k, [w if w > 0 else 1e-300])
        rows.append({"w": w, "p": float(abs(h[0]) ** 2), "c": float(np.cos(np.angle(h[0]))), "s": float(np.sin(np.angle(h[0]))),
                     "tau": delay_zpk(p, w)})
    return rows


out = {"cheb2": [], "bessel": [], "ellip": [], "ellip_edge": [], "bessel_hand": {}}

for n in (1, 2, 3, 4, 5, 6, 7, 8):
    for rs in (20.0, 40.0, 60.0):
        z, p, k = signal.cheby2(n, rs, 1.0, analog=True, output="zpk")
        out["cheb2"].append({"n": n, "rs": rs, "zeros": sorted(float(abs(q.imag)) for q in z if q.imag > 0),
                             "rows": sample(z, p, k, [0.0, 0.2, 0.5, 0.8, 0.95, 1.0, 1.05, 1.3, 2.0, 5.0])})

for n in (1, 2, 3, 4, 5, 6, 8, 10, 12):
    for norm in ("delay", "phase", "mag"):
        z, p, k = signal.bessel(n, 1.0, analog=True, output="zpk", norm=norm)
        out["bessel"].append({"n": n, "norm": norm, "rows": sample(z, p, k, [0.0, 0.3, 0.7, 1.0, 1.5, 3.0, 8.0])})

# elliptic: (n, rp, rs); odd and even orders, small and large ripple
for n, rp, rs in ((1, 1.0, 30.0), (2, 1.0, 30.0), (3, 0.5, 40.0), (4, 0.5, 40.0), (5, 0.1, 60.0), (6, 1.0, 50.0),
                  (7, 0.01, 70.0), (8, 3.0, 45.0), (9, 0.25, 80.0), (10, 0.1, 35.0)):
    z, p, k = signal.ellip(n, rp, rs, 1.0, analog=True, output="zpk")
    out["ellip"].append({"n": n, "rp": rp, "rs": rs, "zeros": sorted(float(q.imag) for q in z if q.imag > 0),
                         "rows": sample(z, p, k, [0.0, 0.3, 0.7, 0.95, 1.0, 1.02, 1.2, 1.5, 3.0, 10.0])})
    if n >= 2:
        eps2 = mp.mpf(10) ** (mp.mpf(rp) / 10) - 1
        k1sq = eps2 / (mp.mpf(10) ** (mp.mpf(rs) / 10) - 1)
        ratio = mp.ellipk(1 - k1sq) / mp.ellipk(k1sq)
        f = lambda m: n * mp.ellipk(1 - m) / mp.ellipk(m) - ratio
        # n K'/K is decreasing in m
        lo, hi = mp.mpf(10) ** -30, 1 - mp.mpf(10) ** -30
        for _ in range(200):
            mid = (lo + hi) / 2
            if f(mid) > 0:
                lo = mid
            else:
                hi = mid
        m = (lo + hi) / 2  # bisection to the working precision
        out["ellip_edge"].append({"n": n, "rp": rp, "rs": rs, "edge": float(1 / mp.sqrt(m))})

out["bessel_hand"] = {"delay_n2_w1": 3 / math.sqrt(13), "mag_n2_w1": 1 / math.sqrt(2)}

path = os.path.join(os.path.dirname(os.path.abspath(__file__)), "analog-prototypes-pf1-reference.json")
with open(path, "w") as fh:
    json.dump(out, fh)
print("wrote", os.path.basename(path))
