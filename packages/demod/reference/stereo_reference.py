"""Independent reference for @rftk/demod StereoDecoder. numpy and scipy only; nothing is ported from the TypeScript.

Run from the rftk root (writes only test/vectors/stereo-cases.json):
    .venv-hw/Scripts/python.exe -I packages/demod/reference/stereo_reference.py

For a composite built from the definition
    composite = (1 - p) (m + s sin(2 theta)) + p sin(theta),  m = (L + R) / 2, s = (L - R) / 2,
a decoder that locks theta, demodulates and applies a pre-warped single-pole de-emphasis (bilinear transform of
1 / (1 + s tau), pre-warped to match the analog response at 3 kHz, derived here with scipy.signal.bilinear and
evaluated with scipy.signal.freqz) returns, for each left or right tone of unit amplitude at f, a tone at the
complex gain H(f) of that filter and no component in the other channel. This script writes H(f) as magnitude and
phase for each tone and case; the test adds the known linear-phase delay of the decoder's own audio filter.
"""

import json
import math
import os

import numpy as np
from scipy.signal import bilinear, freqz

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, "..", "test", "vectors", "stereo-cases.json")

LEFT = [(1000.0, 0.4), (6000.0, 0.15)]
RIGHT = [(2500.0, 0.3), (12000.0, 0.1)]
PILOT = 0.09
CASES = [
    # name, input rate, audio rate, tau
    ("192k-48k-75us", 192000, 48000, 75e-6),
    ("250k-50k-75us", 250000, 50000, 75e-6),
    ("240k-48k-50us", 240000, 48000, 50e-6),
    ("228k-38k-0", 228000, 38000, 0.0),
]


def deemphasis_gain(fs, tau, f):
    if tau == 0.0:
        return 1.0 + 0.0j
    w0 = 2 * math.pi * 3000.0
    k = w0 / math.tan(w0 / (2 * fs))
    b, a = bilinear([1.0], [tau, 1.0], fs=k / 2)
    _, h = freqz(b, a, worN=[2 * math.pi * f / fs])
    return complex(h[0])


def main():
    cases = []
    for name, fs, fa, tau in CASES:
        tones = []
        for ch, spec in (("left", LEFT), ("right", RIGHT)):
            for f, a in spec:
                h = deemphasis_gain(fs, tau, f)
                tones.append(
                    {
                        "channel": ch,
                        "hz": f,
                        "amplitude": a,
                        "expectedAmplitude": float(a * abs(h)),
                        "expectedPhase": float(np.angle(h)),
                    }
                )
        cases.append({"name": name, "inputRateHz": fs, "audioRateHz": fa, "deemphasisS": tau, "tones": tones})
    doc = {"pilotInjection": PILOT, "cases": cases}
    with open(OUT, "w", newline="\n") as f:
        json.dump(doc, f, indent=1)
        f.write("\n")


if __name__ == "__main__":
    main()
