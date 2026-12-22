"""References for test/analog-am-an1.test.ts (AM and DSB-SC powers). Writes analog-am-an1-reference.json.

Run (pinned environment: validation/requirements.txt):
    python -I validation/reference/analog-am-an1.py

Nothing here imports or calls rftk. The waveforms s(t) = (A + m(t)) cos(2 pi fc t) (AM) and s(t) = m(t) cos(2 pi fc t)
(DSB-SC) are built sample by sample over a whole number of periods of every tone; the average power is the time mean of
s(t)^2 / R, the carrier power the time mean of (A cos 2 pi fc t)^2 / R, and the peak envelope power the maximum of the
envelope squared over 2 R, with the envelope found as |A + m(t)| (AM) or |m(t)| (DSB-SC).
"""
import json
import os

import numpy as np

rng = np.random.default_rng(1216)
cases = []
for k in range(24):
    fm = 100.0
    fc = 10000.0
    ntones = int(rng.integers(1, 4))
    amps = rng.uniform(0.1, 2.0, ntones)
    harm = rng.integers(1, 6, ntones)
    phase = rng.uniform(0, 2 * np.pi, ntones)
    a = float(rng.uniform(2.0 * amps.sum() + 0.1, 10.0)) if k % 2 == 0 else float(rng.uniform(0.5, 3.0))
    r = float(rng.choice([1.0, 50.0, 75.0]))
    t = np.arange(0, 1.0, 1.0 / 2.0e6)  # 1 s = whole periods of fm = 100 Hz tones and of fc
    m = sum(ai * np.cos(2 * np.pi * fm * h * t + p) for ai, h, p in zip(amps, harm, phase))
    carrier = np.cos(2 * np.pi * fc * t)
    am_avg = float(np.mean(((a + m) * carrier) ** 2) / r)
    car = float(np.mean((a * carrier) ** 2) / r)
    dsb_avg = float(np.mean((m * carrier) ** 2) / r)
    ms = float(np.mean(m**2))
    mp = float(np.max(np.abs(m)))
    mpos = float(np.max(m))
    am_pep = float(np.max((a + m) ** 2) / (2 * r))
    dsb_pep = float(np.max(m**2) / (2 * r))
    cases.append({"a": a, "ms": ms, "mp": mp, "mpos": mpos, "r": r, "am_avg": am_avg, "car": car, "dsb_avg": dsb_avg,
                  "am_pep": am_pep, "dsb_pep": dsb_pep, "eta": (am_avg - car) / am_avg, "nonneg": bool(a + m.min() >= 0)})
with open(os.path.join(os.path.dirname(__file__), "analog-am-an1-reference.json"), "w") as f:
    json.dump(cases, f)
print(len(cases), sum(c["nonneg"] for c in cases))
