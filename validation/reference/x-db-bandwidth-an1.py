"""References for test/x-db-bandwidth-an1.test.ts (ITU-R SM.328-12 section 1.8, x dB bandwidth).
Writes x-db-bandwidth-an1-reference.json.

Run (pinned environment: validation/requirements.txt):
    python -I validation/reference/x-db-bandwidth-an1.py

Nothing here imports or calls rftk. Written from the definition: the band is such that beyond its lower and upper limits
everything is at least x dB below the reference. Cells are the bins; cell i spans [i, i + 1) bin widths. The band is the
smallest interval of whole cells that contains every cell above (reference - x): the lowest and highest such cells are found
with numpy.flatnonzero, and the width is the distance between their outer edges. Random multi-peak traces are checked
against a brute-force search for the narrowest interval of cells beyond which no cell is above the threshold.
"""
import json
import os

import numpy as np

rng = np.random.default_rng(20261216)
cases = []
for k in range(40):
    n = int(rng.integers(5, 400))
    # a few Gaussian-shaped peaks of random level plus a noise floor, in dBm
    x = np.arange(n) + 0.5
    lin = np.full(n, 10 ** (-90 / 10))
    for _ in range(int(rng.integers(1, 4))):
        c = rng.uniform(0, n)
        s = rng.uniform(0.5, n / 6)
        lin += 10 ** (rng.uniform(-60, -20) / 10) * np.exp(-0.5 * ((x - c) / s) ** 2)
    p = 10 * np.log10(lin)
    xdb = float(rng.choice([3.0, 6.0, 10.0, 20.0, 26.0, 40.0]))
    spacing = float(rng.choice([1.0, 12.5, 1.0e3]))
    use_ref = bool(rng.integers(0, 2))
    ref = float(p.max() - rng.uniform(-3, 3)) if use_ref else None
    thr = (ref if use_ref else p.max()) - xdb
    idx = np.flatnonzero(p > thr)
    if idx.size == 0:
        continue
    width = (idx[-1] - idx[0] + 1) * spacing
    # brute force: narrowest run of cells [a, b] with no cell above thr outside it
    best = None
    for a in range(n):
        for b in range(a, n):
            if (p[:a] > thr).any() or (p[b + 1 :] > thr).any():
                continue
            if best is None or b - a + 1 < best:
                best = b - a + 1
    assert best * spacing == width, (best, width)
    cases.append({"p": p.tolist(), "spacing": spacing, "xdb": xdb, "ref": ref, "width": float(width)})
with open(os.path.join(os.path.dirname(__file__), "x-db-bandwidth-an1-reference.json"), "w") as f:
    json.dump(cases, f)
print(len(cases))
