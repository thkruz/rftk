"""Independent reference for the AM, SSB and CW sources of @rftk/signal-synth. numpy and scipy only; nothing here is
ported from the TypeScript.

Run from the rftk root (writes only test/vectors/am-ssb-cw-cases.json):
    python -I packages/signal-synth/reference/make_am_ssb_cw_fixtures.py write

Definitions (see the file headers of src/am-audio.ts, src/ssb-audio.ts, src/cw-keyed.ts):
  AM   sample(n) = a (1 + m x(t)) exp(j 2 pi off n / fs), x the Catmull-Rom cubic through the audio, position
       (n - start) fa / fs held as an exact integer quotient and remainder (Python integers).
  SSB  analytic signal: 2 x scipy.signal.firwin (Kaiser, 90 dB; the factor 2 makes a tone of amplitude A give |y| = A)
       times exp(j 2 pi f0 (j - D) / fa), applied by scipy.signal.fftconvolve (zero padded once, or on a tiled clip
       when looping); sample = a y(t) exp(...).
  AM   (the envelope is clamped at 0; the fixtures stay in the range where 1 + m x > 0).
  CW   envelope = max over ALL key-down intervals (and, when looping, all earlier periods) of rise(t - b) fall(t - c),
       raised cosine edges, whole-sample timing. Looping joins a key-down that crosses the period boundary into one
       interval ending beyond the period; a loop with one interval spanning the period is a steady carrier.
The carrier phase uses (n * off) mod fs in exact integers.
"""

import json
import math
import os
import sys

import numpy as np
from scipy.signal import firwin, fftconvolve

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, "..", "test", "vectors", "am-ssb-cw-cases.json")
RNG = np.random.default_rng(20261217)


def carrier(n, off, fs):
    return np.exp(2j * math.pi * ((n * off) % fs) / fs)


def clip(n, fa):
    t = np.arange(n) / fa
    x = 0.4 * np.sin(2 * math.pi * 440 * t) + 0.3 * np.sin(2 * math.pi * 1000 * t + 1.0) + 0.2 * np.sin(2 * math.pi * 1900 * t + 2.0)
    return x.astype(np.float32).astype(np.float64)


def interp(tab, loop, n, start, fa, fs):
    """Catmull-Rom value of the table at IQ sample n (0 before start and, unless loop, after the end)."""
    rel = n - start
    if rel < 0:
        return 0j
    q, r = divmod(rel * fa, fs)
    ln = len(tab)
    if loop:
        q %= ln
    elif q >= ln:
        return 0j

    def g(j):
        if 0 <= j < ln:
            return tab[j]
        return tab[j % ln] if loop else 0.0

    x0, x1, x2, x3 = g(q - 1), g(q), g(q + 1), g(q + 2)
    f = r / fs
    b = 0.5 * (x2 - x0)
    c = x0 - 2.5 * x1 + 2 * x2 - 0.5 * x3
    d = -0.5 * x0 + 1.5 * x1 - 1.5 * x2 + 0.5 * x3
    return x1 + f * (b + f * (c + f * d))


def pick(total, count=1500):
    idx = sorted(set(int(v) for v in RNG.integers(0, total, count)))
    return idx


def am_case(name, loop, fs, fa, off, amp, m, start, audio, total):
    idx = pick(total)
    vals = []
    for n in idx:
        x = interp(audio, loop, n, start, fa, fs).real
        vals.append(amp * (1 + m * x) * carrier(n, off, fs))
    return {
        "name": name, "loop": loop, "fs": fs, "fa": fa, "offsetHz": off, "amplitude": amp, "m": m, "start": start,
        "index": idx, "i": [float(v.real) for v in vals], "q": [float(v.imag) for v in vals],
    }


def taps(fa, lo, hi, stop_db=90):
    tw = lo / 2
    dw = 2 * math.pi * tw / fa
    n = math.ceil((stop_db - 8) / (2.285 * dw)) + 1
    if n % 2 == 0:
        n += 1
    beta = 0.1102 * (stop_db - 8.7)
    d = (n - 1) // 2
    lp = firwin(n, (hi - lo) / 2, window=("kaiser", beta), fs=fa, scale=False)
    j = np.arange(n)
    return 2 * lp * np.exp(2j * math.pi * ((lo + hi) / 2) * (j - d) / fa), d


def ssb_case(name, loop, side, fs, fa, off, amp, start, audio, total):
    lo, hi = 300, 2700
    h, d = taps(fa, lo, hi)
    n = len(audio)
    if loop:
        reps = 3
        y = fftconvolve(np.tile(audio, reps), h)[n : 2 * n]  # middle copy: full history from the repeats
    else:
        y = fftconvolve(audio, h)
    if side == "lsb":
        y = np.conj(y)
    # Complex table: interpolate re and im separately like the TypeScript.
    idx = pick(total)
    vals = []
    yr = y.real.astype(np.float32).astype(np.float64)
    yi = y.imag.astype(np.float32).astype(np.float64)
    for k in idx:
        z = interp(yr, loop, k, start, fa, fs).real + 1j * interp(yi, loop, k, start, fa, fs).real
        vals.append(amp * z * carrier(k, off, fs))
    return {
        "name": name, "loop": loop, "sideband": side, "fs": fs, "fa": fa, "offsetHz": off, "amplitude": amp,
        "start": start, "taps": len(h), "index": idx, "i": [float(v.real) for v in vals], "q": [float(v.imag) for v in vals],
    }


def rise(u, r):
    if u < 0:
        return 0.0
    if r == 0 or u >= r:
        return 1.0
    return 0.5 * (1 - math.cos(math.pi * u / r))


def fall(u, f):
    if u < 0:
        return 1.0
    if f == 0 or u >= f:
        return 0.0
    return 0.5 * (1 + math.cos(math.pi * u / f))


MORSE = {"E": ".", "P": ".--.", "A": ".-", "R": ".-.", "I": "..", "S": "...", "5": ".....", "7": "--...", "C": "-.-.", "Q": "--.-"}


def text_bounds(text, wpm, fs, loop):
    els = []
    for wi, word in enumerate(text.upper().split()):
        if wi:
            els.append((False, 7))
        for ci, ch in enumerate(word):
            if ci:
                els.append((False, 3))
            for ei, e in enumerate(MORSE[ch]):
                if ei:
                    els.append((False, 1))
                els.append((True, 1 if e == "." else 3))
    if loop:
        els.append((False, 7))
    cum = 0
    out = []
    for on, u in els:
        cum += u
        out.append((on, math.floor(cum * 1.2 * fs / wpm + 0.5)))
    return out


def cw_case(name, loop, fs, off, amp, rise_s, fall_s, start, bounds, total):
    R = round(rise_s * fs)
    F = round(fall_s * fs)
    iv = []
    prev = 0
    for on, end in bounds:
        if on and end > prev:
            if iv and iv[-1][1] == prev:
                iv[-1][1] = end
            else:
                iv.append([prev, end])
        prev = end
    period = prev
    steady = False
    if loop and period > 0 and iv and iv[0][0] == 0 and iv[-1][1] == period:
        if len(iv) == 1:
            steady = True
        else:
            iv[-1][1] = period + iv[0][1]
            iv.pop(0)
    idx = pick(total)
    vals = []
    for n in idx:
        t = n - start
        if t < 0:
            e = 0.0
        else:
            if loop:
                t %= period
            e = 0.0
            if steady:
                e = 1.0
            shifts = tuple(-period * k for k in range(F // period + 3)) if loop else (0,)
            for s in shifts:
                for b, c in iv:
                    e = max(e, rise(t - (b + s), R) * fall(t - (c + s), F))
        vals.append(amp * e * carrier(n, off, fs))
    return {
        "name": name, "loop": loop, "fs": fs, "offsetHz": off, "amplitude": amp, "riseS": rise_s, "fallS": fall_s,
        "start": start, "intervals": iv, "period": period, "bounds": [[on, end] for on, end in bounds],
        "index": idx, "i": [float(v.real) for v in vals], "q": [float(v.imag) for v in vals],
    }


def main():
    fs, fa = 480_000, 48_000
    audio = clip(4800, fa)  # 0.1 s = 48000 IQ samples
    out = {"fs": fs, "fa": fa, "audio": [float(v) for v in audio], "am": [], "ssb": [], "cw": []}
    for loop in (False, True):
        out["am"].append(am_case("am-" + ("loop" if loop else "once"), loop, fs, fa, 123_457, 0.7, 0.8, 777, audio, 150_000))
    for side in ("usb", "lsb"):
        for loop in (False, True):
            out["ssb"].append(ssb_case(f"ssb-{side}-" + ("loop" if loop else "once"), loop, side, fs, fa, -61_234 if side == "lsb" else 61_234, 0.6, 1001, audio, 150_000))
    cfs = 48_000
    for loop in (False, True):
        b = text_bounds("PARIS 7C", 20, cfs, loop)
        out["cw"].append(cw_case("cw-text-" + ("loop" if loop else "once"), loop, cfs, 5_001, 0.8, 0.005, 0.005, 123, b, 300_000))
    elements = [(True, 0.03), (False, 0.01), (True, 0.0021), (False, 0.0037), (True, 0.05), (False, 0.02)]
    cum = 0.0
    eb = []
    for on, s in elements:
        cum += s
        eb.append((on, math.floor(cum * cfs + 0.5)))
    out["cw"].append(cw_case("cw-elements-short-edges", False, cfs, -3_001, 0.5, 0.004, 0.006, 40, eb, 8_000))
    # a key-down across the loop boundary (20 ms on, 10 ms off, 20 ms on, looped)
    wrap = [(True, 960), (False, 1440), (True, 2400)]
    out["cw"].append(cw_case("cw-loop-wrap-keydown", True, cfs, 777, 0.9, 0.005, 0.005, 5, wrap, 9_000))
    out["cw"].append(cw_case("cw-loop-steady", True, cfs, 777, 0.9, 0.005, 0.005, 5, [(True, 48_000)], 9_000))
    # a fall (0.2 s) that outlasts gap + element + gap, once and looped
    eee = text_bounds("EEE", 25, cfs, False)
    out["cw"].append(cw_case("cw-long-fall", False, cfs, 1_234, 0.7, 0.005, 0.2, 17, eee, 30_000))
    out["cw"].append(cw_case("cw-long-fall-loop", True, cfs, 1_234, 0.7, 0.01, 0.2, 17, text_bounds("EEE", 25, cfs, True), 60_000))
    out["cw"].append(cw_case("cw-hard-keying", False, cfs, 2_000, 1.0, 0.0, 0.0, 0, eb, 8_000))
    with open(OUT, "w", encoding="utf-8", newline="\n") as f:
        json.dump(out, f, separators=(",", ":"))
        f.write("\n")
    print("wrote", os.path.getsize(OUT), "bytes")


if __name__ == "__main__":
    if sys.argv[1:] != ["write"]:
        sys.exit("usage: make_am_ssb_cw_fixtures.py write  (writes test/vectors/am-ssb-cw-cases.json only)")
    main()
