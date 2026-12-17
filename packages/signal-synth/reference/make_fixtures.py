"""Independent reference for @rftk/signal-synth. numpy and scipy only; nothing here is ported from the TypeScript.

Run from packages/signal-synth: python -I reference/make_fixtures.py

Writes test/vectors/cases.json. Every sample is computed directly from the definition
    phase(n) = 2 pi offset n / fs + beta sin(2 pi tone n / fs),  sample = amplitude exp(j phase)
with n * offset and n * tone reduced modulo fs in exact Python integers before any float is formed. There is no step
grid and no recurrence. Spectrum expectations come from the Bessel functions (scipy.special.jv).
"""

import json
import math
import os

import numpy as np
from scipy.special import jv

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, "..", "test", "vectors", "cases.json")
BLOCK = 131072
RUN = 64

CASES = [
    # name, fs, offset, deviation, tone, amplitude, start
    ("fm75-fs8m-plus500k", 8_000_000, 500_000, 75_000, 1_000, 0.5, 0),
    ("fm2500-fs8m-minus1234567", 8_000_000, -1_234_567, 2_500, 1_000, 1.0, 16),
    ("cw-fs8m-zero-offset", 8_000_000, 0, 0, 400, 0.25, 5),
    ("fm22500-fs2m-tone15k-large-n", 2_000_000, 100_000, 22_500, 15_000, 0.8, 10**12 + 12345),
    ("fm22500-fs8m-plus500k", 8_000_000, 500_000, 22_500, 1_000, 1.0, 16),
    ("fm75-fs2m-tone400", 2_000_000, 0, 75_000, 400, 0.7, 0),
]


def samples(fs, off, dev, tone, amp, n0, count):
    beta = dev / tone
    c = np.array([((n0 + i) * off) % fs for i in range(count)], dtype=np.float64)
    m = np.array([((n0 + i) * tone) % fs for i in range(count)], dtype=np.float64)
    phase = 2 * math.pi * c / fs + beta * np.sin(2 * math.pi * m / fs)
    z = amp * np.exp(1j * phase)
    return [float(v) for v in z.real], [float(v) for v in z.imag]


def main():
    cases = []
    for name, fs, off, dev, tone, amp, start in CASES:
        beta = dev / tone
        first_i, first_q = samples(fs, off, dev, tone, amp, start, RUN)
        mid_i, mid_q = samples(fs, off, dev, tone, amp, start + BLOCK // 2, RUN)
        lines = {str(k): float(abs(jv(k, beta))) for k in range(-3, 4)}
        # Far line: first multiple-of-tone index beyond the band where |J| is below 1e-6.
        far = int(math.ceil(beta)) + 6
        while abs(jv(far, beta)) > 1e-6:
            far += 1
        kc = int(math.floor((dev + tone) / tone))
        carson_frac = float(sum(jv(k, beta) ** 2 for k in range(-kc, kc + 1)))
        kh = int(math.floor((dev / 2) / tone))
        half_frac = float(sum(jv(k, beta) ** 2 for k in range(-kh, kh + 1))) if dev > 0 else None
        cases.append(
            {
                "name": name,
                "fs": fs,
                "offsetHz": off,
                "deviationHz": dev,
                "toneHz": tone,
                "amplitude": amp,
                "start": str(start),
                "beta": beta,
                "first": {"i": first_i, "q": first_q},
                "mid": {"index": BLOCK // 2, "i": mid_i, "q": mid_q},
                "lines": lines,
                "farLine": far,
                "farLineBessel": float(abs(jv(far, beta))),
                "carsonK": kc,
                "carsonFraction": carson_frac,
                "halfDeviationK": kh,
                "halfDeviationFraction": half_frac,
            }
        )
    with open(OUT, "w", encoding="utf-8", newline="\n") as f:
        json.dump({"block": BLOCK, "run": RUN, "cases": cases}, f, separators=(",", ":"))
        f.write("\n")
    print("wrote", os.path.getsize(OUT), "bytes,", len(cases), "cases")


if __name__ == "__main__":
    main()
