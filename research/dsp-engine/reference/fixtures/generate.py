"""Deterministic generator for the rftk DSP reference fixtures.

Usage:
  python -I generate.py --out DIR            write DIR/data/*, DIR/manifest.json  (N = 65536 samples)
  python -I generate.py --out DIR --n 1048576 long records (N must be a multiple of 65536); the manifest is
                                              written as manifest_n<N>.json and nothing is committed for it.

Pinned: NumPy 2.2.6, SciPy 1.15.1 (SciPy is not used here), mpmath 1.3.0.
Expectations are closed-form or mpmath/f64 computations from the generating parameters. No rftk code is used.
See ../README.md for every definition, derivation and tolerance.
"""
import argparse
import hashlib
import json
import math
import os
import sys
from fractions import Fraction

import mpmath as mp
import numpy as np

GEN_VERSION = "1.1.0"
MASTER_SEED = 20261214
FS = 2_048_000.0
BASE_N = 65536
TWO_PI = 2.0 * math.pi
Z = 5.0  # confidence multiplier: tolerance = 5 sigma (two-sided false-fail rate about 6e-7 per check)
DB = 20.0 / math.log(10.0)  # 8.6859 dB per unit relative amplitude error

QSTEP = {"cf32": None, "cs8": 1 / 128.0, "cu8": 1 / 127.5, "cs16": 1 / 32768.0}
EXT = {"cf32": ".cf32", "cs8": ".cs8", "cu8": ".cu8", "cs16": ".cs16"}


def qvar(fmt):
    """Added complex noise variance from rounding to the format (two real axes, step^2/12 each)."""
    s = QSTEP[fmt]
    return 0.0 if s is None else 2.0 * s * s / 12.0


def quantise(x, fmt):
    re, im = x.real, x.imag
    if fmt == "cf32":
        a = np.empty((len(x), 2), dtype="<f4")
        a[:, 0] = re
        a[:, 1] = im
        return a.tobytes()
    if fmt == "cs8":
        a = np.clip(np.rint(128.0 * np.stack([re, im], 1)), -128, 127).astype("<i1")
    elif fmt == "cu8":
        a = np.clip(np.rint(127.5 + 127.5 * np.stack([re, im], 1)), 0, 255).astype("<u1")
    elif fmt == "cs16":
        a = np.clip(np.rint(32768.0 * np.stack([re, im], 1)), -32768, 32767).astype("<i2")
    else:
        raise ValueError(fmt)
    return a.tobytes()


# ---------------------------------------------------------------- helpers
def E(value, tol, basis, tight=None):
    d = {"value": value, "tol": tol, "basis": basis}
    if tight is not None:
        d["tol_tight"] = tight
    return d


def cnoise(rng, n, s2):
    """Circular complex Gaussian, total variance s2 (s2/2 per axis)."""
    g = rng.standard_normal((2, n)) * math.sqrt(s2 / 2.0)
    return g[0] + 1j * g[1]


def cyc(bins, n_idx):
    """Exact fractional phase in cycles of a tone at `bins` (Fraction, units of 1/65536 cycle/sample)."""
    f = Fraction(bins) / BASE_N
    n = np.arange(len(n_idx) if hasattr(n_idx, "__len__") else n_idx, dtype=np.int64)
    r = (f.numerator * n) % f.denominator
    return r.astype(np.float64) / f.denominator


def tone(n, bins, amp, phase=0.0):
    return amp * np.exp(1j * (TWO_PI * cyc(bins, n) + phase))


def hz(bins):
    return float(Fraction(bins) / BASE_N) * FS


def db10(x):
    return 10.0 * math.log10(x)


def crb_f_hz(A, s2, n):
    return FS / TWO_PI * math.sqrt(s2 / (2 * A * A) * 12.0 / (n * (n * n - 1.0)))


def crb_phi(A, s2, n):
    return math.sqrt(s2 / (2 * A * A) * 2.0 * (2 * n - 1.0) / (n * (n + 1.0)))


def power_tol_db(A, s2, n):
    return Z * DB * math.sqrt(s2 / (2.0 * n)) / A


def bh4(n):
    k = np.arange(n)
    a = (0.35875, 0.48829, 0.14128, 0.01168)
    return sum(((-1) ** m) * a[m] * np.cos(TWO_PI * m * k / n) for m in range(4))


_W = {}


def leak_ratio(n, delta_bins):
    """max over |d|<=0.5 of |W(delta+d)|/|W(0)| of the periodic 4-term Blackman-Harris window (f64 direct DTFT)."""
    if n not in _W:
        _W[n] = bh4(n)
    w = _W[n]
    k = np.arange(n)
    best = 0.0
    for d in np.linspace(-0.5, 0.5, 11):  # estimators evaluate on a bin grid: worst case within +-0.5 bin
        ph = np.exp(-1j * TWO_PI * ((delta_bins + d) % n) * k / n)
        best = max(best, abs(np.sum(w * ph)) / np.sum(w))
    return best


def leak_db(r_amp):
    return 20 * math.log10(1 + r_amp)


def sort_tones(items):
    return sorted(items, key=lambda t: float(Fraction(t["bins"])))


# ---------------------------------------------------------------- classes 1, 2
def tone_expect(tones, s2, n, extra_note=""):
    ts = sort_tones(tones)
    ptot = sum(t["amp"] ** 2 for t in ts)
    freqs, powers, ftol, ptol, ftight = [], [], [], [], []
    for t in ts:
        A = t["amp"]
        freqs.append(hz(t["bins"]))
        powers.append(db10(A * A))
        c = crb_f_hz(A, s2, n)
        extra_f = t.get("leak", 0.0) * 0.5 * FS / n
        ftight.append(Z * c + extra_f + (0.001 * FS / n if t.get("leak") else 0.0))  # leakage bias is deterministic, not noise
        ftol.append(max(Z * c, 0.02 * FS / n) + extra_f)
        ptol.append(power_tol_db(A, s2, n) + 0.1 + t.get("leak_db", 0.0))
    snr_tol = Z * DB * 0.5 / math.sqrt(n) + max(ptol)  # realised noise power: relative std 1/sqrt(N) (dB = 4.343*...)
    return {
        "tone_freqs_hz": E(freqs, ftol,
                           "exact generating frequency; tol = max(5 sigma CRB, 0.02 bin) + leakage bias",
                           ftight),
        "tone_powers_dbfs": E(powers, ptol,
                              "10log10(A^2), A the complex tone amplitude; tol = 5 sigma amplitude noise + 0.1 dB estimator + leakage bound"),
        "snr_db": E(db10(ptot / s2), snr_tol,
                    "total tone power over total noise power (incl. quantisation); tol = 5 sigma realised noise power + power tol"),
    }


def gen_tone_single(rng, n, fmt):
    A, bins = 0.7, Fraction(732137, 100)
    s2 = A * A / 1e4  # 40 dB
    s2e = s2 + qvar(fmt)
    x = tone(n, bins, A, 0.4) + cnoise(rng, n, s2)
    meta = {"tones": [{"freq_hz": hz(bins), "amp": A, "phase_rad": 0.4}], "noise_var": s2, "nominal_snr_db": 40.0}
    return x, meta, tone_expect([{"bins": bins, "amp": A}], s2e, n)


def gen_tone_multi(rng, n, fmt):
    spec = [(Fraction(-1200025, 100), 0.4, 1.0), (Fraction(300050, 100), 0.25, -0.5), (Fraction(2000081, 100), 0.1, 2.0)]
    s2 = 1e-6
    s2e = s2 + qvar(fmt)
    x = cnoise(rng, n, s2)
    for b, A, ph in spec:
        x = x + tone(n, b, A, ph)
    meta = {"tones": [{"freq_hz": hz(b), "amp": A, "phase_rad": ph} for b, A, ph in spec], "noise_var": s2}
    return x, meta, tone_expect([{"bins": b, "amp": A} for b, A, _ in spec], s2e, n)


WS_CASES = {  # name: (separation bins, dynamic range dB)
    "ws_sep8_dr40": (8, 40), "ws_sep32_dr60": (32, 60), "ws_sep128_dr80": (128, 80), "ws_sep512_dr90": (512, 90),
}


def make_ws(sep, dr):
    def gen(rng, n, fmt):
        As = 0.5
        Aw = As * 10 ** (-dr / 20)
        bs = Fraction(1000037, 100)
        bw = bs + sep
        s2 = 1e-11
        x = tone(n, bs, As, 0.3) + tone(n, bw, Aw, 1.1) + cnoise(rng, n, s2)
        r = leak_ratio(n, sep)
        ratio = As / Aw
        eps = r * ratio
        if eps >= 0.5:
            raise RuntimeError("leakage bound too large for %d bins / %d dB: %g" % (sep, dr, eps))
        ldb = max(20 * math.log10(1 + eps), -20 * math.log10(1 - eps))
        ex = tone_expect([{"bins": bs, "amp": As, "leak": r * Aw / As}, {"bins": bw, "amp": Aw, "leak": eps, "leak_db": ldb}], s2, n)
        ex["leakage_amp_ratio_at_weak_tone"] = E(eps, None, "info: max_{|d|<=0.5 bin} |W(sep+d)|/|W(0)| * As/Aw of the periodic 4-term Blackman-Harris window")
        ex.pop("snr_db")  # noise floor is 104 dB down; an SNR check there only tests float32 noise, not the backend
        meta = {"strong": {"freq_hz": hz(bs), "amp": As}, "weak": {"freq_hz": hz(bw), "amp": Aw},
                "separation_bins": sep, "separation_hz": sep * FS / BASE_N, "dynamic_range_db": dr, "noise_var": s2,
                "estimator_window_assumed_for_leakage_bound": "periodic 4-term Blackman-Harris"}
        return x, meta, ex
    return gen


# ---------------------------------------------------------------- class 3
def band_edges_equal(n):
    return [(-n // 2 + b * n // 8, -n // 2 + (b + 1) * n // 8) for b in range(8)]


def band_edges_log(n):
    sc = n // BASE_N
    e = [-32768, -8192, -2048, -512, -128, -16, 16, 128, 512, 2048, 8192, 32768]
    e = [v * sc for v in e]
    return list(zip(e[:-1], e[1:]))


def noise_expect(S, bands, n, white_psd=None):
    """S: per-bin power fractions (FFT order, sum = total power) used both to synthesise and as expectation."""
    ptot = float(S.sum())
    k = np.fft.fftfreq(n, d=1.0 / n).astype(np.int64)  # bin indices in FFT order
    bp, btol = [], []
    for lo, hi in bands:
        m = (k >= lo) & (k < hi)
        s = S[m]
        rel = math.sqrt(float((s * s).sum())) / float(s.sum())
        bp.append(db10(float(s.sum())))
        btol.append(Z * 4.3429 * math.sqrt(2.0) * rel + 0.1)
    rel_t = math.sqrt(float((S * S).sum())) / ptot
    ex = {
        "total_power_dbfs": E(db10(ptot), Z * 4.3429 * rel_t + 0.01,
                              "mean |x|^2 of a periodogram with exponential bins: relative std sqrt(sum S^2)/sum S"),
        "band_power_dbfs": E(bp, btol,
                             "sum of S_k over bins [lo,hi); tol = 5 sigma of exponential bins, x sqrt(2) for windowed (Welch) estimators, + 0.1 dB edge leakage"),
    }
    if white_psd is not None:
        ex["mean_psd_dbfs_hz"] = E(db10(white_psd / FS), ex["total_power_dbfs"]["tol"], "total power over fs (flat spectrum)")
    return ex


def gen_noise_white(rng, n, fmt):
    s2 = 0.02
    x = cnoise(rng, n, s2)
    S = np.full(n, s2 / n)
    bands = band_edges_equal(n)
    ex = noise_expect(S, bands, n, white_psd=s2)
    for key in ex:  # quantisation noise is added power
        pass
    q = qvar(fmt)
    if q:
        # recompute with the extra flat noise folded into S (still flat)
        S2 = np.full(n, (s2 + q) / n)
        ex = noise_expect(S2, bands, n, white_psd=s2 + q)
    meta = {"psd_shape": "flat", "total_power": s2, "bands_bins": bands, "bands_hz": [[lo * FS / BASE_N, hi * FS / BASE_N] for lo, hi in bands]}
    return x, meta, ex


def synth_coloured(rng, n, S):
    z = rng.standard_normal((2, n))
    zc = (z[0] + 1j * z[1]) / math.sqrt(2.0)
    X = np.sqrt(S) * zc
    return np.fft.ifft(X) * n  # x[m] = sum_k X_k exp(j 2 pi k m / n)  =>  E|x|^2 = sum S


def gen_noise_pink(rng, n, fmt):
    k = np.fft.fftfreq(n, d=1.0 / n)
    sc = n // BASE_N
    shape = 1.0 / np.maximum(np.abs(k), 16.0 * sc)
    S = 0.05 * shape / shape.sum()
    x = synth_coloured(rng, n, S)
    bands = band_edges_log(n)
    meta = {"psd_shape": "S(f) proportional to 1/max(|f|, 16 bins); frequency-domain synthesis, circular",
            "total_power": 0.05, "bands_bins": bands, "bands_hz": [[lo * FS / BASE_N, hi * FS / BASE_N] for lo, hi in bands]}
    return x, meta, noise_expect(S, bands, n)


def gen_noise_lorentz(rng, n, fmt):
    k = np.fft.fftfreq(n, d=1.0 / n)
    sc = n // BASE_N
    shape = 1.0 / (1.0 + (k / (1024.0 * sc)) ** 2)  # one-pole low-pass magnitude^2, corner 1024 bins = 32 kHz
    S = 0.05 * shape / shape.sum()
    x = synth_coloured(rng, n, S)
    bands = band_edges_log(n)
    meta = {"psd_shape": "S(f) proportional to 1/(1+(f/fc)^2), fc = 1024 bins (32 kHz); frequency-domain synthesis, circular",
            "total_power": 0.05, "bands_bins": bands, "bands_hz": [[lo * FS / BASE_N, hi * FS / BASE_N] for lo, hi in bands]}
    return x, meta, noise_expect(S, bands, n)


# ---------------------------------------------------------------- class 4 analogue
def gen_am(rng, n, fmt):
    A, m, fc, fm = 0.5, 0.6, Fraction(4096), Fraction(32)  # 128 kHz carrier, 1 kHz message (bins of 31.25 Hz)
    s2 = 1e-6
    env = A * (1 + m * np.cos(TWO_PI * cyc(fm, n)))
    x = env * np.exp(1j * TWO_PI * cyc(fc, n)) + cnoise(rng, n, s2)
    sig_m = math.sqrt(s2 / n)  # std of the fitted cos amplitude A*m  (s2/2 per axis, 2/N for amplitude of a cosine)
    tol_m = Z * sig_m / A + 0.002
    ex = {
        "carrier_freq_hz": E(hz(fc), max(Z * crb_f_hz(A, s2, n), 0.02 * FS / n), "exact", Z * crb_f_hz(A, s2, n)),
        "carrier_power_dbfs": E(db10(A * A), power_tol_db(A, s2, n) + 0.1, "carrier line power A^2"),
        "am_mod_index": E(m, tol_m, "exact; tol = 5 sigma amplitude noise + 0.002 envelope-detector allowance"),
        "am_mod_freq_hz": E(hz(fm), 0.02 * FS / n * 4, "exact; 0.08 bin allowance"),
        "sideband_dbc": E(20 * math.log10(m / 2.0), Z * DB * math.sqrt(s2 / (2 * n)) / (A * m / 2) + 0.1,
                          "each sideband has amplitude A m/2 relative to carrier amplitude A"),
    }
    meta = {"A": A, "mod_index": m, "carrier_hz": hz(fc), "message_hz": hz(fm), "noise_var": s2}
    return x, meta, ex


def gen_fm(rng, n, fmt):
    A, fc, fm, dev = 0.5, Fraction(4096), Fraction(32), 5000.0
    fm_hz = hz(fm)
    beta = dev / fm_hz
    s2 = 1e-6
    phase = TWO_PI * cyc(fc, n) + beta * np.sin(TWO_PI * cyc(fm, n))
    x = A * np.exp(1j * phase) + cnoise(rng, n, s2)
    mp.mp.dps = 40
    lines, ltol = [], []
    for k in range(-5, 6):
        Jk = float(mp.besselj(k, mp.mpf(beta)))
        lines.append(db10((A * Jk) ** 2))
        ltol.append(power_tol_db(abs(A * Jk), s2, n) + 0.1)
    sig_phi = math.sqrt(s2 / 2) / A
    sig_dev = FS / TWO_PI * math.sqrt(2.0) * sig_phi * math.sqrt(2.0 / n)
    ex = {
        "fm_peak_deviation_hz": E(dev, Z * sig_dev + 0.002 * dev,
                                  "exact; sinusoid fit to instantaneous frequency; 5 sigma phase-difference noise + 0.2% allowance"),
        "fm_mod_freq_hz": E(fm_hz, 0.08 * FS / n, "exact"),
        "fm_beta": E(beta, (Z * sig_dev + 0.002 * dev) / fm_hz, "dev/fm"),
        "carrier_freq_hz": E(hz(fc), max(Z * crb_f_hz(A, s2, n), 0.02 * FS / n), "exact (centre of Bessel pattern)"),
        "bessel_lines_dbfs_k_minus5_to_5": E(lines, ltol,
                                           "A^2 J_k(beta)^2 (mpmath 40 digits) for spectral lines at fc + k fm"),
        "carson_bandwidth_hz": E(2 * (dev + fm_hz), None, "info only: 2(deviation + fm), a rule of thumb, not checked"),
    }
    meta = {"A": A, "carrier_hz": hz(fc), "message_hz": fm_hz, "peak_deviation_hz": dev, "beta": beta, "noise_var": s2}
    return x, meta, ex


# ---------------------------------------------------------------- class 4 digital
SPS, RRC_SPAN, RRC_ALPHA = 8, 8, 0.35
RS = FS / SPS
PIPE = RRC_SPAN * SPS  # tx delay 32 + MF delay 32 = 64
FIRST_SYM_IDX = PIPE


def rrc_taps(alpha=RRC_ALPHA, sps=SPS, span=RRC_SPAN):
    L = span * sps
    t = (np.arange(L + 1) - L / 2.0) / sps
    h = np.zeros(L + 1)
    for i, ti in enumerate(t):
        if abs(ti) < 1e-12:
            h[i] = 1.0 - alpha + 4 * alpha / math.pi
        elif abs(abs(ti) - 1.0 / (4 * alpha)) < 1e-9:
            h[i] = alpha / math.sqrt(2) * ((1 + 2 / math.pi) * math.sin(math.pi / (4 * alpha)) + (1 - 2 / math.pi) * math.cos(math.pi / (4 * alpha)))
        else:
            h[i] = (math.sin(math.pi * ti * (1 - alpha)) + 4 * alpha * ti * math.cos(math.pi * ti * (1 + alpha))) / (
                math.pi * ti * (1 - (4 * alpha * ti) ** 2))
    return h / math.sqrt(np.sum(h * h))


CONST = {  # per-axis levels as (amplitude, bits) ; scale makes E|a|^2 = 1
    "bpsk": {"bps": 1, "axes": 1, "levels": [(1.0, (0,)), (-1.0, (1,))]},
    "qpsk": {"bps": 2, "axes": 2, "levels": [(2 ** -0.5, (0,)), (-(2 ** -0.5), (1,))]},
    "qam16": {"bps": 4, "axes": 2, "levels": [(3 / 10 ** 0.5, (1, 0)), (1 / 10 ** 0.5, (1, 1)), (-1 / 10 ** 0.5, (0, 1)),
                                               (-3 / 10 ** 0.5, (0, 0))]},
}
# qam16 Gray per axis: bits (b1 b0): -3:00  -1:01  +1:11  +3:10


def map_symbols(kind, bits):
    c = CONST[kind]
    lv = {b: a for a, b in c["levels"]}
    if kind == "bpsk":
        return np.array([lv[(int(b),)] for b in bits]) + 0j
    if kind == "qpsk":
        b = bits.reshape(-1, 2)
        return np.array([lv[(int(r[0]),)] + 1j * lv[(int(r[1]),)] for r in b])
    b = bits.reshape(-1, 4)
    return np.array([lv[(int(r[0]), int(r[1]))] + 1j * lv[(int(r[2]), int(r[3]))] for r in b])


def pam_ber(kind, s):
    """Exact per-axis bit error probability for nearest-level decisions, Gaussian axis noise std s (mpmath)."""
    mp.mp.dps = 40
    lv = sorted(CONST[kind]["levels"], key=lambda t: t[0])
    amps = [mp.mpf(a) for a, _ in lv]
    bitsl = [b for _, b in lv]
    s = mp.mpf(s)
    thr = [(amps[i] + amps[i + 1]) / 2 for i in range(len(amps) - 1)]

    def cdf(x):
        return mp.erfc(-x / (s * mp.sqrt(2))) / 2

    tot = mp.mpf(0)
    nb = len(bitsl[0])
    for i, a in enumerate(amps):
        edges = [-mp.inf] + thr + [mp.inf]
        for j in range(len(amps)):
            lo, hi = edges[j], edges[j + 1]
            p = (cdf(hi - a) if hi != mp.inf else 1) - (cdf(lo - a) if lo != -mp.inf else 0)
            ham = sum(x != y for x, y in zip(bitsl[i], bitsl[j]))
            tot += p * ham
    return float(tot / (len(amps) * nb))


def make_digital(kind, evm, power, fmts_note=""):
    def gen(rng, n, fmt):
        c = CONST[kind]
        K = (n - PIPE - 8 * SPS) // SPS - 0
        K = min(K, 8000 * (n // BASE_N))
        bits = rng.integers(0, 2, size=K * c["bps"], dtype=np.uint8)
        a = map_symbols(kind, bits)
        h = rrc_taps()
        up = np.zeros(K * SPS, dtype=complex)
        up[::SPS] = a
        tx = np.convolve(up, h)
        g = math.sqrt(power * SPS)  # E|tx|^2 = g^2 * sum(h^2) * E|a|^2 / sps = power
        tx = g * tx
        sig = np.zeros(n, dtype=complex)
        sig[:len(tx)] = tx
        # noise variance chosen from the *target* normalised EVM: sigma^2 = (EVM g)^2 (MF has unit energy)
        s2 = (evm * g) ** 2
        x = sig + cnoise(rng, n, s2)
        peak = max(np.abs(x.real).max(), np.abs(x.imag).max())
        if peak > 0.95:
            raise RuntimeError("%s peak %g too large" % (kind, peak))
        # exact ISI of the truncated RC pulse at symbol lags
        ac = np.correlate(h, h, "full")
        mid = len(h) - 1
        lags = ac[mid::SPS]
        isi2 = 2 * float(np.sum(lags[1:] ** 2))
        s2e = s2 + qvar(fmt)
        e2 = s2e / (g * g) + isi2
        e = math.sqrt(e2)
        s_axis = e / math.sqrt(2.0)
        pb = pam_ber(kind, s_axis)
        nbits = K * c["bps"]
        err = pb * nbits
        err_tol = Z * math.sqrt(2.0 * nbits * pb * (1 - pb)) + 1.0
        ex = {
            "evm_rms": E(e, Z * e / (2.0 * math.sqrt(K)) + 0.001,
                         "sqrt(noise var/g^2 + exact ISI power); tol = 5 sigma of a K-symbol mean of exponential |noise|^2, +0.001"),
            "ber": E(pb, err_tol / nbits,
                     "exact Gray-coded per-axis Gaussian bit error probability (mpmath erfc); tol = 5 sigma binomial, x sqrt(2) for correlated bits"),
            "bit_errors": E(err, err_tol, "ber * transmitted bits"),
            "symbol_rate_hz": E(RS, 0.001 * RS, "exact fs/sps; 0.1% estimator allowance (engineering, not derived)"),
            "n_symbols": E(K, 0, "exact"),
        }
        meta = {"modulation": kind, "bits_per_symbol": c["bps"], "gray_coded": True, "n_symbols": K,
                "symbol_rate_hz": RS, "samples_per_symbol": SPS, "pulse": "root-raised-cosine", "rolloff": RRC_ALPHA,
                "rrc_span_symbols": RRC_SPAN, "rrc_taps": [float(v) for v in h], "rrc_unit_energy": True,
                "first_symbol_index_after_matched_filter": FIRST_SYM_IDX,
                "timing_note": "y = convolve(rx, rrc_taps) (full); symbol k is y[%d + k*%d]; decide per axis by nearest level on y/g" % (FIRST_SYM_IDX, SPS),
                "tx_gain_g": g, "mean_power": power, "noise_var": s2, "target_evm_pre_isi": evm, "isi_power": isi2,
                "constellation": {"levels_per_axis": [[a_, list(b_)] for a_, b_ in c["levels"]], "bit_order": "I axis bits then Q axis bits, most significant first"},
                "evm_definition": "sqrt(mean|y_k/gh - a_k|^2 / mean|a_k|^2), gh = real least-squares gain sum Re(y a*)/sum|a|^2"}
        return x, meta, ex, {"symbols": bits.tobytes()}
    return gen


# ---------------------------------------------------------------- class 5
def gen_tone_cfo(rng, n, fmt):
    A, bins, ph = 0.5, Fraction(10037, 100), 1.0
    s2 = A * A / 1e3  # 30 dB
    s2e = s2 + qvar(fmt)
    x = tone(n, bins, A, ph) + cnoise(rng, n, s2)
    cf, cp = crb_f_hz(A, s2e, n), crb_phi(A, s2e, n)
    ex = {
        "freq_offset_hz": E(hz(bins), max(Z * cf, 0.02 * FS / n), "exact generating offset from the tuned centre", Z * cf),
        "initial_phase_rad": E(ph, Z * cp + math.pi * 0.02 * 2 / 2 + 0.01,
                               "exact phase at n=0 (wrapped to [-pi,pi)); 5 sigma CRB + pi*0.02 rad for a 0.02 bin frequency allowance referred to n=0",
                               Z * cp),
    }
    meta = {"amp": A, "freq_offset_hz": hz(bins), "initial_phase_rad": ph, "noise_var": s2, "snr_db": 30.0}
    return x, meta, ex


def wrap_quarter(p):
    q = math.pi / 2
    return (p + q / 2) % q - q / 2


def gen_qpsk_cfo(rng, n, fmt):
    kind = "qpsk"
    K = 8000 * (n // BASE_N)
    bits = rng.integers(0, 2, size=K * 2, dtype=np.uint8)
    a = map_symbols(kind, bits)
    h = rrc_taps()
    up = np.zeros(K * SPS, dtype=complex)
    up[::SPS] = a
    g = math.sqrt(0.01 * SPS)
    tx = g * np.convolve(up, h)
    sig = np.zeros(n, dtype=complex)
    sig[:len(tx)] = tx
    cfo_bins, phi0, evm = Fraction(1280, 100) * 0 + Fraction(1280, 100), 0.3, 0.1
    s2 = (evm * g) ** 2
    s2e = s2 + qvar(fmt)
    rot = np.exp(1j * (TWO_PI * cyc(cfo_bins, n) + phi0))
    x = sig * rot + cnoise(rng, n, s2)
    cfo_hz = hz(cfo_bins)
    e = math.sqrt(s2e) / g
    # data-aided CRB over K symbol-rate samples (A=1 normalised, noise var e^2); non-data-aided 4th-power estimators: x2 std
    cf = crb_f_hz(1.0, e * e, K) * RS / FS  # per-symbol sampling: freq in Hz uses Rs instead of fs
    cp = crb_phi(1.0, e * e, K)
    ex = {
        "freq_offset_hz": E(cfo_hz, Z * 2 * cf + 0.05 * FS / n, "exact; 5 x 2 sigma (non-data-aided = 2x data-aided CRB std) + 0.05 bin", Z * cf),
        "phase_offset_mod_quarter_turn_rad": E(wrap_quarter(phi0), Z * 2 * cp + 0.02,
                                              "exact phase at n=0 of the rotation, wrapped to [-pi/4, pi/4); 5 x 2 sigma + 0.02 rad (matched filter smoothing of the rotation)"),
    }
    meta = {"modulation": kind, "symbol_rate_hz": RS, "samples_per_symbol": SPS, "n_symbols": K, "rolloff": RRC_ALPHA,
            "freq_offset_hz": cfo_hz, "phase_offset_rad": phi0, "noise_var": s2, "target_evm": evm, "rrc_taps": [float(v) for v in h],
            "first_symbol_index_after_matched_filter": FIRST_SYM_IDX,
            "rotation": "rx[n] = tx[n] * exp(j(2 pi f n / fs + phi0)), noise added after rotation; phi0 is the phase at n=0, while symbol k is centred on sample k*sps + rrc_delay (%d), where the rotation is phi0 + 2 pi f (k sps + %d)/fs" % (PIPE // 2, PIPE // 2)}
    return x, meta, ex, {"symbols": bits.tobytes()}


# ---------------------------------------------------------------- class 6
def gen_clip_tone(rng, n, fmt):
    A, bins = 1.2, Fraction(5000)
    c = 1.0 / A
    x = tone(n, bins, A, 0.0)
    xr = np.clip(x.real, -1, 1) + 1j * np.clip(x.imag, -1, 1)
    frac = 2.0 - 4.0 * math.asin(c) / math.pi
    ex = {
        "clip_fraction": E(frac, 8.0 / n,
                           "closed form 2 - 4 asin(1/A)/pi: samples where I or Q is at the rail; 4 arcs, each end +-1 sample (8/N)"),
        "peak_component": E(1.0, 1.0 / 32768 if fmt == "cs16" else 1e-6,
                            "full-scale rail; signed ints: negative rail decodes to exactly -1.0, positive rail to 1 - 1 LSB"),
    }
    meta = {"amp_before_clip": A, "tone_hz": hz(bins), "clip": "per-axis hard limit at +-1.0 (full scale)", "no_noise": True}
    return xr, meta, ex


def gen_clip_noise(rng, n, fmt):
    sc = 0.45
    x = rng.standard_normal((2, n)) * sc
    q = float(mp.erfc(mp.mpf(1.0) / (mp.mpf(sc) * mp.sqrt(2))))
    p = 1 - (1 - q) ** 2
    xr = np.clip(x[0], -1, 1) + 1j * np.clip(x[1], -1, 1)
    ex = {
        "clip_fraction": E(p, Z * math.sqrt(p * (1 - p) / n) + 1.0 / n,
                           "1-(1-erfc(1/(s sqrt2)))^2 for Gaussian axis std s=0.45 (mpmath); tol = 5 sigma binomial"),
        "peak_component": E(1.0, 1e-6, "full-scale rail"),
    }
    meta = {"axis_std_before_clip": sc, "clip": "per-axis hard limit at +-1.0"}
    return xr, meta, ex


def gen_dc_offset(rng, n, fmt):
    A, bins, dc = 0.3, Fraction(3000), 0.1 - 0.05j
    s2 = 4e-4
    s2e = s2 + qvar(fmt)
    x = tone(n, bins, A, 0.7) + dc + cnoise(rng, n, s2)
    t = Z * math.sqrt(s2e / 2 / n)
    ex = {
        "dc_i": E(dc.real, t + 1e-6, "exact; the coherent tone has zero mean over the record; tol = 5 sigma mean of noise"),
        "dc_q": E(dc.imag, t + 1e-6, "exact; as dc_i"),
        "tone_power_dbfs": E(db10(A * A), power_tol_db(A, s2e, n) + 0.05, "A^2 (coherent bin)"),
    }
    meta = {"dc_i": dc.real, "dc_q": dc.imag, "tone_hz": hz(bins), "amp": A, "noise_var": s2}
    return x, meta, ex


def make_iq(g, phi_deg):
    def gen(rng, n, fmt):
        A, bins = 0.5, Fraction(8192)
        phi = math.radians(phi_deg)
        s2 = 1e-10
        s = tone(n, bins, A, 0.9)
        I, Q = s.real, s.imag
        y = I + 1j * g * (Q * math.cos(phi) + I * math.sin(phi))
        x = y + cnoise(rng, n, s2)
        mu = (1 + g * complex(math.cos(phi), math.sin(phi))) / 2
        nu = (1 - g * complex(math.cos(phi), math.sin(phi))) / 2
        irr = 10 * math.log10(abs(mu) ** 2 / abs(nu) ** 2)
        irr_cf = (1 + 2 * g * math.cos(phi) + g * g) / (1 - 2 * g * math.cos(phi) + g * g)
        assert abs(irr - db10(irr_cf)) < 1e-9
        Aimg = abs(nu) * A
        Asig = abs(mu) * A
        r = leak_ratio(n, 2 * 8192)
        eps = r * Asig / Aimg
        ldb = leak_db(eps)
        tsig = power_tol_db(Asig, s2, n) + 0.05
        timg = power_tol_db(Aimg, s2, n) + 0.05 + ldb
        ex = {
            "image_rejection_db": E(irr, tsig + timg,
                                    "10log10((1+2g cos(phi)+g^2)/(1-2g cos(phi)+g^2)); closed form; tol = tone power tols summed (noise + 0.05 dB + window leakage of the signal tone into the image bin)"),
            "image_freq_hz": E(-hz(bins), 0.02 * FS / n, "mirror of the tone frequency"),
            "signal_power_dbfs": E(db10(Asig ** 2), tsig, "|mu|^2 A^2"),
            "image_power_dbfs": E(db10(Aimg ** 2), timg, "|nu|^2 A^2"),
        }
        meta = {"gain_ratio": g, "phase_error_deg": phi_deg, "amp": A, "tone_hz": hz(bins), "noise_var": s2,
                "model": "I = Re(s), Q' = g (Im(s) cos(phi) + Re(s) sin(phi)); y = mu s + nu conj(s), mu=(1+g e^{j phi})/2, nu=(1-g e^{j phi})/2"}
        return x, meta, ex
    return gen


# ---------------------------------------------------------------- class 7
def gen_drop_removed(rng, n, fmt):
    sc = n // BASE_N
    A, bins = 0.5, Fraction(500037, 100)
    s2 = 1e-6
    # (position in output record before removal, removed length)
    drops = [(10000 * sc, 1000), (28000 * sc, 4096), (45000 * sc, 777), (58000 * sc, 3)]
    f = float(Fraction(bins) / BASE_N)
    total = n + sum(d for _, d in drops)
    full = tone(total, bins, A, 0.2)
    keep = np.ones(total, dtype=bool)
    out_idx, jumps = [], []
    removed = 0
    # drop positions are in output coordinates: the first retained sample after the gap has output index pos
    for pos, d in drops:
        start_full = pos + removed
        keep[start_full:start_full + d] = False
        removed += d
        out_idx.append(pos)
        j = (TWO_PI * f * d + math.pi) % TWO_PI - math.pi
        if abs(j) < 0.5:
            raise RuntimeError("phase jump too small for drop %d: %g" % (d, j))
        jumps.append(j)
    x = full[keep][:n] + cnoise(rng, n, s2)
    assert len(full[keep]) == n
    sigma_dphi = math.sqrt(s2 / 2) / A
    ex = {
        "discontinuity_indices": E(out_idx, 2, "exact output index of the first sample after each removed block; tol +-2 samples (increment-based detectors resolve +-1)"),
        "phase_jump_rad": E(jumps, 0.02,
                            "2 pi f_cycles_per_sample M wrapped to [-pi,pi); 5 sigma of a single-increment estimate is 0.014 rad; 0.02 rad used"),
        "dropped_samples_total": E(sum(d for _, d in drops), None,
                                   "info only: lengths are not recoverable from phase alone (ambiguous mod 2 pi); stored in meta"),
    }
    meta = {"amp": A, "tone_hz": hz(bins), "noise_var": s2, "drops": [{"output_index": p, "removed_samples": d, "phase_jump_rad": j} for (p, d), j in zip(drops, jumps)],
            "construction": "continuous tone of N+sum(M) samples, blocks removed, record = remaining samples, noise added after removal"}
    return x, meta, ex


def gen_drop_zero(rng, n, fmt):
    sc = n // BASE_N
    A, bins = 0.5, Fraction(1234)
    s2 = 1e-4
    runs = [(10000 * sc, 4096), (30000 * sc, 16384), (50000 * sc, 1), (60000 * sc, 7)]
    x = tone(n, bins, A, 0.0) + cnoise(rng, n, s2)
    for s, l in runs:
        x[s:s + l] = 0
    # verify exact-zero runs after quantisation
    xq = np.frombuffer(quantise(x, fmt), dtype="<f4" if fmt == "cf32" else "<i2").reshape(-1, 2)
    z = (xq[:, 0] == 0) & (xq[:, 1] == 0)
    found, i = [], 0
    while i < n:
        if z[i]:
            j = i
            while j < n and z[j]:
                j += 1
            found.append((i, j - i))
            i = j
        else:
            i += 1
    if found != runs:
        raise RuntimeError("natural zero runs disturb ground truth: %s" % (found,))
    ex = {
        "zero_runs": E([[s, l] for s, l in runs], 0, "exact [start index, length] of runs of samples with I=Q=0 exactly; no tolerance"),
        "n_zero_runs": E(len(runs), 0, "exact"),
    }
    meta = {"amp": A, "tone_hz": hz(bins), "noise_var": s2, "zero_runs": [{"start": s, "length": l} for s, l in runs],
            "construction": "tone plus noise with blocks overwritten by exact zeros (stream length preserved)"}
    return x, meta, ex


def gen_phase_step(rng, n, fmt):
    sc = n // BASE_N
    A, bins = 0.5, Fraction(2000)
    s2 = 1e-6
    steps = [(30000 * sc, 1.0), (50000 * sc, -0.7)]
    ph = np.zeros(n)
    for p, d in steps:
        ph[p:] += d
    x = tone(n, bins, A, 0.0) * np.exp(1j * ph) + cnoise(rng, n, s2)
    ex = {
        "discontinuity_indices": E([p for p, _ in steps], 2, "exact index of the first sample with the new phase; tol +-2 samples"),
        "phase_jump_rad": E([d for _, d in steps], 0.02, "exact applied step; 5 sigma single-increment estimate 0.014 rad; 0.02 rad used"),
    }
    meta = {"amp": A, "tone_hz": hz(bins), "noise_var": s2, "steps": [{"index": p, "phase_step_rad": d} for p, d in steps]}
    return x, meta, ex


# ---------------------------------------------------------------- registry
# (id, name, generator, formats, description)
REG = [
    (1, "tone_single", gen_tone_single, ["cf32", "cu8", "cs8", "cs16"], "class 1: one off-bin tone, 40 dB SNR"),
    (2, "tone_multi", gen_tone_multi, ["cf32", "cs16"], "class 1: three tones (two negative-frequency side), SNR from total power"),
    (3, "ws_sep8_dr40", make_ws(*WS_CASES["ws_sep8_dr40"]), ["cf32"], "class 2: weak tone 8 bins from a strong one, 40 dB down"),
    (4, "ws_sep32_dr60", make_ws(*WS_CASES["ws_sep32_dr60"]), ["cf32"], "class 2: 32 bins, 60 dB"),
    (5, "ws_sep128_dr80", make_ws(*WS_CASES["ws_sep128_dr80"]), ["cf32"], "class 2: 128 bins, 80 dB"),
    (6, "ws_sep512_dr90", make_ws(*WS_CASES["ws_sep512_dr90"]), ["cf32"], "class 2: 512 bins, 90 dB"),
    (7, "noise_white", gen_noise_white, ["cf32", "cu8", "cs8"], "class 3: white Gaussian noise, known PSD"),
    (8, "noise_pink", gen_noise_pink, ["cf32"], "class 3: 1/f noise (floor at 16 bins), frequency-domain synthesis"),
    (9, "noise_lorentz", gen_noise_lorentz, ["cf32"], "class 3: one-pole low-pass shaped noise"),
    (10, "am", gen_am, ["cf32"], "class 4: AM, m=0.6, fm=1 kHz"),
    (11, "fm", gen_fm, ["cf32"], "class 4: FM, deviation 5 kHz, fm=1 kHz (beta=5)"),
    (12, "bpsk", make_digital("bpsk", 0.6, 0.008), ["cf32"], "class 4: BPSK, RRC 0.35, 8 sps, EVM about 0.6"),
    (13, "qpsk", make_digital("qpsk", 0.4, 0.01), ["cf32", "cu8"], "class 4: QPSK, RRC 0.35, 8 sps, EVM about 0.4"),
    (14, "qam16", make_digital("qam16", 0.15, 0.004), ["cf32"], "class 4: 16-QAM Gray, RRC 0.35, 8 sps, EVM about 0.15"),
    (15, "tone_cfo_phase", gen_tone_cfo, ["cf32"], "class 5: tone with known frequency and phase offset"),
    (16, "qpsk_cfo_phase", gen_qpsk_cfo, ["cf32"], "class 5: QPSK with carrier frequency and phase offset"),
    (17, "clip_tone", gen_clip_tone, ["cf32", "cs16"], "class 6: tone amplitude 1.2 hard clipped at full scale"),
    (18, "clip_noise", gen_clip_noise, ["cf32"], "class 6: Gaussian noise clipped at full scale"),
    (19, "dc_offset", gen_dc_offset, ["cf32", "cs8"], "class 6: tone plus noise with DC offset"),
    (20, "iq_g105_p2", make_iq(1.05, 2.0), ["cf32"], "class 6: IQ gain 1.05, phase 2 deg"),
    (21, "iq_g100_p5", make_iq(1.00, 5.0), ["cf32"], "class 6: IQ gain 1.00, phase 5 deg"),
    (22, "iq_g102_p05", make_iq(1.02, 0.5), ["cf32"], "class 6: IQ gain 1.02, phase 0.5 deg"),
    (23, "drop_removed", gen_drop_removed, ["cf32"], "class 7: four blocks of samples removed from a tone (phase jumps)"),
    (24, "drop_zerofill", gen_drop_zero, ["cf32", "cs16"], "class 7: four blocks replaced by exact zeros"),
    (25, "phase_step", gen_phase_step, ["cf32"], "class 7: two phase steps, no samples lost"),
]


def sha(b):
    return hashlib.sha256(b).hexdigest()


def run(out, n, only=None):
    os.makedirs(os.path.join(out, "data"), exist_ok=True)
    man = {"generator_version": GEN_VERSION, "master_seed": MASTER_SEED, "sample_rate_hz": FS, "n_samples": n,
           "numpy": np.__version__, "mpmath": mp.__version__,
           "formats": {"cf32": "interleaved little-endian float32 I,Q; full scale +-1.0",
                       "cs16": "interleaved int16 I,Q; round(32768 x) clipped to -32768..32767; decode v / 32768",
                       "cs8": "interleaved int8 I,Q; round(128 x) clipped to -128..127; decode v / 128",
                       "cu8": "interleaved uint8 I,Q; round(127.5 + 127.5 x) clipped to 0..255; decode (b - 127.5) / 127.5 (RTL-SDR-like)"},
           "sigma_multiplier": Z, "fixtures": {}}
    for fid, name, gen, fmts, desc in REG:
        if only and name not in only:
            continue
        entry = {"description": desc, "seed_sequence": [MASTER_SEED, fid], "files": {}, "expect": {}}
        for fmt in fmts:
            rng = np.random.Generator(np.random.PCG64(np.random.SeedSequence([MASTER_SEED, fid])))
            res = gen(rng, n, fmt)
            x, meta, ex = res[0], res[1], res[2]
            extra = res[3] if len(res) > 3 else {}
            raw = quantise(x, fmt)
            fn = "%s.%s%s" % (name, fmt, EXT[fmt].replace(".", "_") if False else EXT[fmt])
            fn = name + EXT[fmt]
            with open(os.path.join(out, "data", fn), "wb") as fh:
                fh.write(raw)
            entry["files"][fmt] = {"file": "data/" + fn, "sha256": sha(raw), "bytes": len(raw), "samples": n, "sample_rate_hz": FS}
            entry["expect"][fmt] = ex
            entry["meta"] = meta
            for k, v in extra.items():
                fnx = "%s.%s" % (name, k)
                with open(os.path.join(out, "data", fnx), "wb") as fh:
                    fh.write(v)
                entry.setdefault("extra_files", {})[k] = {"file": "data/" + fnx, "sha256": sha(v), "bytes": len(v),
                                                        "description": "one byte per transmitted bit (0/1) in order"}
        man["fixtures"][name] = entry
    mname = "manifest.json" if n == BASE_N else "manifest_n%d.json" % n
    with open(os.path.join(out, mname), "w", newline="\n") as fh:
        json.dump(man, fh, indent=1, sort_keys=True)
        fh.write("\n")
    return man


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", required=True)
    ap.add_argument("--n", type=int, default=BASE_N)
    ap.add_argument("--only", nargs="*")
    a = ap.parse_args()
    if a.n % BASE_N:
        sys.exit("--n must be a multiple of %d" % BASE_N)
    m = run(a.out, a.n, a.only)
    tot = sum(f["bytes"] for e in m["fixtures"].values() for f in list(e["files"].values()) + list(e.get("extra_files", {}).values()))
    print("wrote %d fixtures, %d bytes" % (len(m["fixtures"]), tot))


if __name__ == "__main__":
    main()
