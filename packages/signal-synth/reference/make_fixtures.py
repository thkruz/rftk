"""Independent reference for @rftk/signal-synth. numpy and scipy only; nothing here is ported from the TypeScript.

Run from the rftk root, naming what to write (nothing is written without an argument):
    python -I packages/signal-synth/reference/make_fixtures.py tone    # test/vectors/cases.json
    python -I packages/signal-synth/reference/make_fixtures.py audio   # test/vectors/audio-cases.json

The tone fixtures: test/vectors/cases.json. Every sample is computed directly from the definition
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


AUDIO_OUT = os.path.join(HERE, "..", "test", "vectors", "audio-cases.json")


def audio_clip(n, fa):
    """Deterministic three-tone clip stored as float32 (what the TypeScript receives)."""
    t = np.arange(n) / fa
    x = 0.4 * np.sin(2 * math.pi * 440 * t) + 0.3 * np.sin(2 * math.pi * 1000 * t + 1.0) + 0.2 * np.sin(2 * math.pi * 3300 * t + 2.0)
    return x.astype(np.float32).astype(np.float64)


def audio_phase_fn(x, fa, dev, tau, loop):
    """Returns phase_audio(k, f) for audio sample index k (any integer) and fraction f, from the definition.

    Pre-emphasis y[j] = x[j] + tau fa (x[j] - x[j-1]); Catmull-Rom cubic through y; phase = 2 pi dev integral.
    The cumulative table is an unwrapped numpy cumsum of exact per-segment integrals.
    """
    n = len(x)
    c = tau * fa
    prev = np.concatenate(([x[-1] if loop else 0.0], x[:-1]))
    y = x + c * (x - prev)

    def ypad(j):
        if 0 <= j < n:
            return y[j]
        return y[j % n] if loop else 0.0

    def coef(k):
        x0, x1, x2, x3 = (ypad(k + d) for d in (-1, 0, 1, 2))
        return x1, 0.5 * (x2 - x0), x0 - 2.5 * x1 + 2 * x2 - 0.5 * x3, -0.5 * x0 + 1.5 * x1 - 1.5 * x2 + 0.5 * x3

    seg = np.array([a + b / 2 + cc / 3 + d / 4 for a, b, cc, d in (coef(k) for k in range(n))])
    cum = np.concatenate(([0.0], np.cumsum(seg)))
    w = 2 * math.pi * dev / fa

    def ph(k, f):
        if k < 0:
            return 0.0  # before audio sample 0 the carrier is unmodulated, looping or not
        m, kk = (k // n, k % n) if loop else (0, k)
        if not loop and kk >= n:
            return w * cum[n]
        a, b, cc, d = coef(kk)
        return w * (cum[kk] + m * cum[n] + a * f + b * f**2 / 2 + cc * f**3 / 3 + d * f**4 / 4)

    # Largest rate of change of the audio (per second) on a fine grid, for the step-grid bound.
    fine = np.array([a + b * f + cc * f * f + d * f**3 for k in range(n) for (a, b, cc, d) in [coef(k)] for f in np.linspace(0, 1, 9)])
    slope = float(np.max(np.abs(np.diff(fine))) * fa * 8)
    return ph, slope, abs(float(y[0]))


def audio_main():
    fs, fa, off, dev, amp = 8_000_000, 48_000, 500_000, 75_000, 0.5
    n = 2400
    x = audio_clip(n, fa)
    start = 1000
    span = start + n * (fs // fa) * 5 + 5000
    rng = np.random.default_rng(12345)
    cases = []
    for name, tau, loop, hi in [
        ("noemph-once", 0.0, False, start + n * fs // fa + 20000),
        ("emph75-once", 75e-6, False, start + n * fs // fa + 20000),
        ("emph75-loop", 75e-6, True, span),
    ]:
        ph, slope, y0 = audio_phase_fn(x, fa, dev, tau, loop)
        idx = sorted(set(int(v) for v in rng.integers(0, hi, 1500)) | {0, start - 1, start, start + 1, hi - 1})
        i_out, q_out = [], []
        for nn in idx:
            num = (nn - start) * fa
            k, r = num // fs, num % fs
            p = 2 * math.pi * ((nn * off) % fs) / fs + ph(k, r / fs)
            i_out.append(amp * math.cos(p))
            q_out.append(amp * math.sin(p))
        cases.append({"name": name, "loop": loop, "preemphasisS": tau, "index": idx, "i": i_out, "q": q_out, "maxAudioSlope": slope, "startStep": y0})
    out = {"fs": fs, "audioRateHz": fa, "offsetHz": off, "deviationHz": dev, "amplitude": amp, "start": start,
           "audio": [float(v) for v in x], "cases": cases}
    with open(AUDIO_OUT, "w", encoding="utf-8", newline="\n") as f:
        json.dump(out, f, separators=(",", ":"))
        f.write("\n")
    print("wrote", os.path.getsize(AUDIO_OUT), "bytes,", len(cases), "audio cases")


if __name__ == "__main__":
    import sys

    what = set(sys.argv[1:])
    if not what or not what <= {"tone", "audio"}:
        sys.exit("usage: make_fixtures.py [tone] [audio]  (writes only the named vector files)")
    if "tone" in what:
        main()
    if "audio" in what:
        audio_main()
