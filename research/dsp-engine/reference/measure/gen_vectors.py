"""Independent unit vectors for the measurement kernels (packages/dsp/src/measurements.ts, crates/rftk-dsp/src/measure.rs).

Every case is synthesised from known parameters with numpy float64 and stored as float32 IQ. Expectations are the generating
parameters (closed forms, Bessel functions from scipy) with tolerances of 5 sigma of the stated random error plus a named allowance.
No rftk output is read or copied. Run with the pinned venv: python -I gen_vectors.py
"""
import json
import math
import os

import numpy as np
from scipy.special import jv

TWO_PI = 2 * math.pi
HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, "..", "..", "..", "..", "packages", "dsp", "test", "vectors", "measure-vectors.json")
cases = []


def f32(x):
    a = np.stack([x.real, x.imag], 1).astype(np.float32).reshape(-1)
    return [float("%.9g" % v) for v in a]


def noise(rng, n, s2):
    return math.sqrt(s2 / 2) * (rng.standard_normal(n) + 1j * rng.standard_normal(n))


def add(cid, kind, iq, params, expect, note):
    cases.append({"id": cid, "kind": kind, "note": note, "iq": f32(iq), "params": params, "expect": expect})


# ---- tone phase: Rife-Boorstyn CRB for frequency and phase at n = 0
for cid, n, f, ph, A, s2, seed in [
    ("tonephase-a", 4096, 0.0731234, 1.0, 0.5, 2.5e-4, 31),
    ("tonephase-b", 2048, -0.2113, -2.4, 0.3, 1e-4, 32),
]:
    rng = np.random.default_rng(seed)
    t = np.arange(n)
    x = A * np.exp(1j * (TWO_PI * f * t + ph)) + noise(rng, n, s2)
    sf = math.sqrt(s2 / (2 * A * A) * 12 / (n * (n * n - 1))) / TWO_PI
    sp = math.sqrt(s2 / (2 * A * A) * 2 * (2 * n - 1) / (n * (n + 1)))
    add(cid, 1, x, [], {"freq_cps": [f, 5 * sf], "amplitude": [A, 0.05 * A], "phase_rad": [ph, 5 * sp]},
        "complex tone, truth tolerance 5 sigma Cramer-Rao")

# ---- AM A(1 + m cos(2 pi fm n)) exp(j 2 pi fc n), off-bin frequencies
for cid, n, fc, fm, m, A, s2, seed in [
    ("am-a", 4096, 0.0613, 0.0123, 0.6, 0.5, 1e-6, 33),
    ("am-b", 3000, -0.1777, 0.0071, 0.3, 0.4, 1e-6, 34),
]:
    rng = np.random.default_rng(seed)
    t = np.arange(n)
    x = A * (1 + m * np.cos(TWO_PI * fm * t)) * np.exp(1j * (TWO_PI * fc * t + 0.7)) + noise(rng, n, s2)
    add(cid, 2, x, [], {"carrier_cps": [fc, 2e-6], "mod_index": [m, 0.004], "mod_freq_cps": [fm, 2e-6],
                        "sideband_dbc": [20 * math.log10(m / 2), 0.1], "carrier_dbfs": [20 * math.log10(A), 0.1]},
        "AM: sidebands A m / 2 each; allowances 0.004 on m (envelope detector), 0.1 dB on lines")

# ---- FM, lines A J_k(beta)
for cid, n, fc, fm, dev, A, s2, seed in [
    ("fm-a", 4096, 0.0521, 0.002, 0.01, 0.5, 1e-6, 35),
    ("fm-b", 4096, -0.1013, 0.0031, 0.0093, 0.3, 4e-6, 36),
]:
    rng = np.random.default_rng(seed)
    t = np.arange(n)
    beta = dev / fm
    x = A * np.exp(1j * (TWO_PI * fc * t + beta * np.sin(TWO_PI * fm * t))) + noise(rng, n, s2)
    # increment noise std in cycles per sample: sqrt(2) * sqrt(s2/2) / A / (2 pi); fit of a sinusoid over n samples
    sinc = math.sqrt(2) * math.sqrt(s2 / 2) / A / TWO_PI
    sdev = math.sqrt(2.0 / n) * sinc
    lines = [20 * math.log10(abs(A * jv(k, beta))) for k in range(-5, 6)]
    add(cid, 3, x, [], {"carrier_cps": [fc, 5 * sinc / n * 1.5 + 1e-7], "mod_freq_cps": [fm, 1e-5 * fm * 20], "peak_deviation_cps": [dev, 5 * sdev + 0.002 * dev],
                        "beta": [beta, (5 * sdev + 0.002 * dev) / fm], "lines_dbfs": [lines, 0.2]},
        "FM: instantaneous-frequency sinusoid and Bessel lines A J_k(beta) (scipy), 0.2 dB allowance on lines")

# ---- discontinuities: phase steps at known indices
for cid, n, f, steps, A, s2, seed in [
    ("jumps-a", 3000, 0.0305, [(1000, 1.0), (2100, -0.7)], 0.5, 1e-6, 37),
    ("jumps-b", 2500, -0.113, [(500, 3.0), (1001, 0.4), (1800, -2.9)], 0.5, 1e-6, 38),
    ("jumps-none", 2000, 0.07, [], 0.5, 1e-6, 39),
]:
    rng = np.random.default_rng(seed)
    t = np.arange(n)
    ph = np.zeros(n)
    for idx, st in steps:
        ph[idx:] += st
    x = A * np.exp(1j * (TWO_PI * f * t + ph)) + noise(rng, n, s2)
    wrap = [((s + math.pi) % TWO_PI) - math.pi for _, s in steps]
    add(cid, 4, x, [0.0], {"indices": [[i for i, _ in steps], 0], "steps_rad": [wrap, 0.02]}, "tone with phase steps, exact indices")

# ---- digital receiver
def rrc(beta, sps, span):
    nt = span * sps + 1
    t = (np.arange(nt) - (nt - 1) / 2) / sps
    h = np.zeros(nt)
    for i, ti in enumerate(t):
        if abs(ti) < 1e-12:
            h[i] = 1 - beta + 4 * beta / math.pi
        elif abs(abs(ti) - 1 / (4 * beta)) < 1e-9:
            h[i] = beta / math.sqrt(2) * ((1 + 2 / math.pi) * math.sin(math.pi / (4 * beta)) + (1 - 2 / math.pi) * math.cos(math.pi / (4 * beta)))
        else:
            h[i] = (math.sin(math.pi * ti * (1 - beta)) + 4 * beta * ti * math.cos(math.pi * ti * (1 + beta))) / (math.pi * ti * (1 - (4 * beta * ti) ** 2))
    return h / math.sqrt(np.sum(h * h))


def gray_levels(bpa, axes):
    m = 1 << bpa
    amps = [2 * i - (m - 1) for i in range(m)]
    scale = math.sqrt(sum(a * a for a in amps) / m * axes)
    out = []
    for i, a in enumerate(amps):
        g = i ^ (i >> 1)
        out.append((a / scale, g))
    return out  # (amp, label)


def digital_case(cid, mod, nsym, s2, seed, flips=0, cfo=None):
    rng = np.random.default_rng(seed)
    sps, beta, span = 8, 0.35, 8
    h = rrc(beta, sps, span)
    bps = {"bpsk": 1, "qpsk": 2, "qam16": 4}[mod]
    bpa = 1 if bps == 1 else bps // 2
    lv = gray_levels(bpa, 1 if bps == 1 else 2)
    bits = rng.integers(0, 2, nsym * bps)
    amp_of = {g: a for a, g in lv}

    def axis(bs):
        return amp_of[int("".join(str(int(b)) for b in bs), 2)]
    sym = np.zeros(nsym, complex)
    for k in range(nsym):
        b = bits[k * bps:(k + 1) * bps]
        sym[k] = axis(b) if bps == 1 else axis(b[:bpa]) + 1j * axis(b[bpa:])
    gain = 0.3
    up = np.zeros(nsym * sps, complex)
    up[::sps] = sym
    tx = np.convolve(up, h) * gain
    pad = 40
    n = len(tx) + pad
    rx = np.concatenate([tx, np.zeros(pad)])
    if cfo:
        f, phi0 = cfo
        rx = rx * np.exp(1j * (TWO_PI * f * np.arange(n) + phi0))
    rx = rx + noise(rng, n, s2)
    tapsl = [float(v) for v in h]
    first = (len(h) - 1)  # tx delay 32 + matched filter delay 32
    sent_bits = bits.copy()
    if flips:
        pos = rng.choice(len(bits), flips, replace=False)
        sent_bits[pos] ^= 1
    labels = [[a, g] for a, g in lv]
    params = [bps, len(lv)] + [v for a, g in lv for v in (a, g)] + [sps, first, nsym, gain, len(h)] + tapsl
    def symbols_of(bb):
        out = np.zeros(nsym, complex)
        for k in range(nsym):
            b = bb[k * bps:(k + 1) * bps]
            out[k] = axis(b) if bps == 1 else axis(b[:bpa]) + 1j * axis(b[bpa:])
        return out
    wrong = float(np.mean(np.abs(sym - symbols_of(sent_bits)) ** 2) / np.mean(np.abs(sym) ** 2))
    return rx, params, bits, sent_bits, h, gain, n, sps, wrong


for cid, mod, nsym, s2, seed, flips in [
    ("digital-bpsk", "bpsk", 400, 0.001, 41, 0),
    ("digital-qpsk-flips", "qpsk", 400, 0.002, 42, 37),
    ("digital-qam16-flips", "qam16", 400, 0.0003, 43, 51),
]:
    rx, params, true_bits, given, h, gain, n, sps, wrong = digital_case(cid, mod, nsym, s2, seed, flips)
    # after matched filtering the noise at the symbol instants keeps variance s2 (unit-energy taps); EVM_noise = sqrt(s2)/g,
    # plus the truncated-pulse ISI power (twice the sum of squared pulse-autocorrelation lags at multiples of sps)
    ac = np.convolve(h, h[::-1])
    c0 = len(h) - 1
    isi = 2 * sum((ac[c0 + m * sps] / ac[c0]) ** 2 for m in range(1, 9) if c0 + m * sps < len(ac))
    evm = math.sqrt(s2 / gain ** 2 + isi + wrong)  # wrong: power of the deliberately wrong reference symbols
    sevm = evm / (2 * math.sqrt(nsym))
    # n_symbols is the length of the known test pattern (bits given / bits per symbol), a declared echo, not read back from the
    # nsym parameter; the kernel rejects a pattern that does not match the symbols the record holds.
    add(cid, 5, rx, params + [int(b) for b in given],
        {"symbol_rate_cps": [1 / sps, 0.002 / sps], "n_symbols": [len(given) // {"bpsk": 1, "qpsk": 2, "qam16": 4}[mod], 0], "evm_rms": [evm, 5 * sevm + 0.01],
         "bit_errors": [flips, 0], "ber": [flips / len(true_bits), 0]},
        f"{mod}, {nsym} symbols, noise variance {s2}; the receiver is given {flips} deliberately wrong bits, so bit_errors is exact")

# ---- QPSK carrier offset: truth f and phi0 (wrapped to [-pi/4, pi/4))
for cid, nsym, s2, f, phi0, seed in [
    ("qpskcfo-a", 800, 0.0008, 0.0002, 0.3, 44),
    ("qpskcfo-b", 700, 0.0008, -0.00045, -0.6, 45),
]:
    rx, params, true_bits, given, h, gain, n, sps, wrong = digital_case(cid, "qpsk", nsym, s2, seed, 0, cfo=(f, phi0))
    ps = ((phi0 + math.pi / 4) % (math.pi / 2)) - math.pi / 4
    # data-aided CRB at symbol rate (noise variance per symbol s2 relative to gain^2 * unit symbol power), twice for non-data-aided
    s2s = s2 / gain ** 2
    sw = math.sqrt(s2s / 2 * 12 / (nsym * (nsym ** 2 - 1))) / TWO_PI / sps
    sph = math.sqrt(s2s / 2 * 2 * (2 * nsym - 1) / (nsym * (nsym + 1)))
    add(cid, 6, rx, params, {"freq_cps": [f, 10 * sw + 1e-7], "phase_offset_rad": [ps, 10 * sph + 0.02]},
        "QPSK with carrier offset; tolerance 5 x 2 sigma of the data-aided CRB, plus 0.02 rad for the matched filter on the rotation")

with open(OUT, "w") as fh:
    json.dump({"schema": "rftk-measure-vectors/1", "generator": "research/dsp-engine/reference/measure/gen_vectors.py (numpy float64, scipy jv)",
               "kinds": {"1": "tonePhase", "2": "am", "3": "fm", "4": "jumps", "5": "digital", "6": "qpskCarrier"}, "cases": cases}, fh, separators=(",", ":"))
print("wrote", OUT, len(cases), "cases", os.path.getsize(OUT), "bytes")
