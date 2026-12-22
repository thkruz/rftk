"""References for test/analyzer-averaging-an1.test.ts. Writes analyzer-averaging-an1-reference.json.

Run (pinned environment: validation/requirements.txt):
    python -I validation/reference/analyzer-averaging-an1.py

Nothing here imports or calls rftk.
 - Variance ratio of log averaging to power averaging of exponential (Rayleigh-envelope) noise power: var(ln x) / var(x)
   with x ~ Exp(1) is polygamma(1, 1) / 1 = pi^2 / 6 (Keysight 5966-4008E p. 20 prints 1.64).
 - Exact standard deviation in dB of the mean of N independent unit exponentials: (10 / ln 10) sqrt(polygamma(1, N)),
   which tends to (10 / ln 10) / sqrt(N), the first-order value the function returns, as N grows.
 - Preamplifier plus analyzer displayed noise (Keysight AN 150 p. 78 to 79): linear-unit Friis cascade,
   F = F_pre + (F_sa - 1) / G_pre, then kTB at 290 K with k = 1.380649e-23 and the log-detector correction (-2.507 dB from
   the Euler-Mascheroni constant, scipy.special.digamma(1) = -gamma).
 - Trace averaging by repeated recursion A_n = A_n/n + (n-1)/n A_prior is compared with numpy.mean.
"""
import json
import math
import os

import numpy as np
from scipy import special

K = 1.380649e-23
T0 = 290.0
dbpn = 10 / math.log(10)

out = {"ratio": float(special.polygamma(1, 1)), "std": [], "preamp": [], "trace": []}
for n in (1, 2, 5, 10, 100, 1000, 10000):
    out["std"].append({"n": n, "first": dbpn / math.sqrt(n), "exact": dbpn * math.sqrt(float(special.polygamma(1, n)))})
bias = dbpn * float(special.digamma(1))
for nf_pre, g_pre, nf_sa, nbw in ((8, 36, 24, 10.0e3 * 10 ** 0.02), (3, 20, 30, 1e3), (1.5, 10, 12, 3e6), (8, 36, 54, 1e4), (0.5, 40, 20, 100)):
    f = 10 ** (nf_pre / 10) + (10 ** (nf_sa / 10) - 1) / 10 ** (g_pre / 10)
    nf_sys = 10 * math.log10(f)
    floor = 10 * math.log10(K * T0 * nbw * f) + 30
    out["preamp"].append({"nfPre": nf_pre, "gPre": g_pre, "nfSa": nf_sa, "nbw": nbw, "nfSys": nf_sys,
                          "floorDbm": floor, "logDbm": floor + bias})
rng = np.random.default_rng(1)
for n in (1, 2, 7, 50):
    a = rng.normal(size=n)
    out["trace"].append({"values": a.tolist(), "mean": float(np.mean(a))})
with open(os.path.join(os.path.dirname(__file__), "analyzer-averaging-an1-reference.json"), "w") as fh:
    json.dump(out, fh)
print(out["ratio"], bias)
