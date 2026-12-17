"""Independent reference for @rftk/signal-synth fm-stereo (stereoMultiplex). numpy and scipy only; nothing is ported
from the TypeScript.

Run from the rftk root (writes only test/vectors/stereo-cases.json):
    .venv-hw/Scripts/python.exe -I packages/signal-synth/reference/stereo_reference.py

Definition used, with m = (L + R) / 2, s = (L - R) / 2 after a 15 kHz low-pass and per-channel pre-emphasis:
    composite = (1 - p) (m + s sin(2 theta)) + p sin(theta),  theta = 2 pi 19000 n / outRate
The low-pass is a scipy.signal.firwin Kaiser design (70 dB, 15 to 18.5 kHz), applied with upfirdn and trimmed to be
zero-phase; pre-emphasis is scipy.signal.lfilter([1 + a, -a], [1]) with a = tau outRate. The phase is formed from
exact integer residues. The TypeScript uses its own filter design, so the comparison tolerance covers the two designs.
"""

import json
import os

import numpy as np
from scipy.signal import firwin, kaiserord, lfilter, upfirdn

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, "..", "test", "vectors", "stereo-cases.json")

FA = 48000
FS = 192000
LENGTH = 4800
TONES = {
    "left": [(1000.0, 0.4), (7000.0, 0.2)],
    "right": [(2500.0, 0.3), (11000.0, 0.15)],
}
CASES = [
    ("preemph75-pilot9", 75e-6, 0.09),
    ("no-preemph-pilot9", 0.0, 0.09),
    ("preemph50-pilot10", 50e-6, 0.10),
]


def audio(spec):
    j = np.arange(LENGTH)
    return sum(a * np.cos(2 * np.pi * hz * j / FA) for hz, a in spec)


def lowpass_up(x):
    up = FS // FA
    numtaps, beta = kaiserord(70.0, (18500.0 - 15000.0) / (FS / 2))
    numtaps |= 1
    h = firwin(numtaps, 16750.0, window=("kaiser", beta), fs=FS)
    y = upfirdn(h * up, x, up=up)
    d = (numtaps - 1) // 2
    return y[d : d + len(x) * up]


def composite(left, right, tau, p):
    l = lowpass_up(left)
    r = lowpass_up(right)
    if tau > 0:
        a = tau * FS
        l = lfilter([1 + a, -a], [1.0], l)
        r = lfilter([1 + a, -a], [1.0], r)
    n = np.arange(len(l), dtype=np.int64)
    theta = 2 * np.pi * ((n * 19000) % FS).astype(np.float64) / FS
    return (1 - p) * (0.5 * (l + r) + 0.5 * (l - r) * np.sin(2 * theta)) + p * np.sin(theta)


def main():
    left = audio(TONES["left"])
    right = audio(TONES["right"])
    rng = np.random.default_rng(20261217)
    cases = []
    for name, tau, p in CASES:
        comp = composite(left, right, tau, p)
        idx = np.sort(rng.choice(len(comp), size=1500, replace=False))
        cases.append(
            {
                "name": name,
                "preemphasisS": tau,
                "pilotInjection": p,
                "index": [int(i) for i in idx],
                "value": [round(float(comp[i]), 8) for i in idx],
            }
        )
    doc = {
        "audioRateHz": FA,
        "outputRateHz": FS,
        "length": LENGTH,
        "tones": {k: [list(t) for t in v] for k, v in TONES.items()},
        "cases": cases,
    }
    with open(OUT, "w", newline="\n") as f:
        json.dump(doc, f, separators=(",", ":"))
        f.write("\n")


if __name__ == "__main__":
    main()
