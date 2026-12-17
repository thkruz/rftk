"""Sensitivity of the printed SciPy 1.15.3 Chebyshev II band-stop coefficients (docs/validation/derivations.md#bandstop-response-conditioning).

Run: python -I validation/reference/bandstop-conditioning.py   (mpmath, numpy)
Perturbs every printed coefficient by a random relative 1e-16 and reports the change of the power; nothing here calls rftk.
"""
import os
import random
import importlib.util
HERE = os.path.dirname(os.path.abspath(__file__))
spec = importlib.util.spec_from_file_location("bs", os.path.join(HERE, "bandstop-response.py")); bs = importlib.util.module_from_spec(spec); spec.loader.exec_module(bs)
from mpmath import mp, mpf, j, polyval
import numpy as np
mp.dps = 60
b = [mpf(x) for x in bs.PUB["chebyshev2"]["b"]]; a = [mpf(x) for x in bs.PUB["chebyshev2"]["a"]]
for w in (2010, 2100, 2030):
    z = j * mpf(w)
    base = abs(polyval(b, z) / polyval(a, z)) ** 2
    d = np.polyval([float(x) for x in b], 1j * w); e = np.polyval([float(x) for x in a], 1j * w)
    dbl = abs(d / e) ** 2
    worst = 0
    random.seed(1)
    for _ in range(200):
        bb = [x * (1 + mpf(random.uniform(-1, 1)) * mpf("1e-16")) for x in b]
        aa = [x * (1 + mpf(random.uniform(-1, 1)) * mpf("1e-16")) for x in a]
        worst = max(worst, abs(abs(polyval(bb, z) / polyval(aa, z)) ** 2 - base))
    print(w, "mp-published", float(base), "double polyval", dbl, "max change from 1e-16 relative coefficient perturbation", float(worst))
