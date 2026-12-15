"""Sanity backend: plain NumPy measurements of every fixture, written in the result-JSON interface of check.py.

Purpose: prove the fixtures and expectations are mutually consistent (an independent implementation, f64,
not rftk) and give the real backends a worked example of the interface. It is not a production estimator
and it reads the manifest for fixture structure (tone count, constellation) which a real backend would also be told.

Usage: python -I numpy_backend.py OUT.json [--manifest manifest.json] [--only name ...]
"""
import argparse
import json
import math
import os

import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
TWO_PI = 2 * math.pi


def load(fx_dir, entry):
    raw = open(os.path.join(fx_dir, entry["file"]), "rb").read()
    fmt = entry["file"].rsplit(".", 1)[1]
    if fmt == "cf32":
        a = np.frombuffer(raw, "<f4").astype(np.float64)
    elif fmt == "cs16":
        a = np.frombuffer(raw, "<i2").astype(np.float64) / 32768.0
    elif fmt == "cs8":
        a = np.frombuffer(raw, "<i1").astype(np.float64) / 128.0
    elif fmt == "cu8":
        a = (np.frombuffer(raw, "<u1").astype(np.float64) - 127.5) / 127.5
    return a[0::2] + 1j * a[1::2]


def dtft(x, f_cyc, w=None):
    n = np.arange(len(x))
    ph = np.exp(-1j * TWO_PI * np.mod(f_cyc * n, 1.0))
    if w is None:
        return np.sum(x * ph) / len(x)
    return np.sum(x * w * ph) / np.sum(w)


def bh4(n):
    k = np.arange(n)
    a = (0.35875, 0.48829, 0.14128, 0.01168)
    return sum(((-1) ** m) * a[m] * np.cos(TWO_PI * m * k / n) for m in range(4))


def refine(x, f0, w, half):
    """Golden-section maximisation of |DTFT| around f0 (cycles/sample)."""
    gr = (math.sqrt(5) - 1) / 2
    lo, hi = f0 - half, f0 + half
    c, d = hi - gr * (hi - lo), lo + gr * (hi - lo)
    fc, fd = abs(dtft(x, c, w)), abs(dtft(x, d, w))
    for _ in range(40):
        if fc > fd:
            hi, d, fd = d, c, fc
            c = hi - gr * (hi - lo)
            fc = abs(dtft(x, c, w))
        else:
            lo, c, fc = c, d, fd
            d = lo + gr * (hi - lo)
            fd = abs(dtft(x, d, w))
    return (lo + hi) / 2


def tones(x, count, fs, w):
    n = len(x)
    xr = x.copy()
    found = []
    X = np.fft.fft(x * w)
    mag = np.abs(X)
    for _ in range(count):
        k = int(np.argmax(mag))
        f = refine(x, (k if k < n // 2 else k - n) / n, w, 1.0 / n)
        amp = dtft(x, f, w)
        found.append((f, abs(amp)))
        lo = k - 8
        for j in range(lo, k + 9):
            mag[j % n] = 0
        # also zero a wider guard for strong leakage skirts
        for j in range(k - 40, k + 41):
            mag[j % n] *= 0.0 if False else 1.0
    found.sort()
    return [f * fs for f, _ in found], [20 * math.log10(a) for _, a in found], [a for _, a in found]


def tone_metrics(x, meta, fs, name):
    w = bh4(len(x))
    if "tones" in meta:
        cnt = len(meta["tones"])
    elif "strong" in meta:
        cnt = 2
    else:
        cnt = 1
    # iterative: estimate the strongest first, subtract, repeat (handles leakage-limited weak tones)
    xr = x.copy()
    est = []
    n = len(x)
    for _ in range(cnt):
        X = np.abs(np.fft.fft(xr * w))
        k = int(np.argmax(X))
        f = refine(xr, (k if k < n // 2 else k - n) / n, w, 1.0 / n)
        a = np.sum(xr * np.exp(-1j * TWO_PI * np.mod(f * np.arange(n), 1.0))) / n  # rect LS amplitude, approx
        a = dtft(xr, f, w)
        est.append((f, a))
        xr = xr - a * np.exp(1j * TWO_PI * np.mod(f * np.arange(n), 1.0))
    est.sort(key=lambda t: t[0])
    out = {"tone_freqs_hz": [f * fs for f, _ in est], "tone_powers_dbfs": [20 * math.log10(abs(a)) for _, a in est]}
    sp = sum(abs(a) ** 2 for _, a in est)
    noise = np.mean(np.abs(xr) ** 2)
    out["snr_db"] = 10 * math.log10(sp / noise)
    return out


def noise_metrics(x, meta, fs):
    n = len(x)
    P = np.abs(np.fft.fft(x)) ** 2 / n ** 2
    k = np.fft.fftfreq(n, d=1.0 / n).astype(int)
    bp = [10 * math.log10(P[(k >= lo) & (k < hi)].sum()) for lo, hi in meta["bands_bins"]]
    tp = float(np.mean(np.abs(x) ** 2))
    out = {"total_power_dbfs": 10 * math.log10(tp), "band_power_dbfs": bp}
    if meta["psd_shape"] == "flat":
        out["mean_psd_dbfs_hz"] = 10 * math.log10(tp / fs)
    return out


def am_metrics(x, meta, fs):
    n = len(x)
    f = refine(x, meta["carrier_hz"] / fs, None, 1.0 / n)
    c = dtft(x, f)
    env = np.abs(x)
    fm = refine(env - env.mean(), meta["message_hz"] / fs, None, 1.0 / n)
    a = 2 * abs(dtft(env - env.mean(), fm)) / env.mean()
    sb = 0.5 * (abs(dtft(x, f + fm)) + abs(dtft(x, f - fm)))
    return {"carrier_freq_hz": f * fs, "carrier_power_dbfs": 20 * math.log10(abs(c)), "am_mod_index": a,
            "am_mod_freq_hz": fm * fs, "sideband_dbc": 20 * math.log10(sb / abs(c))}


def fm_metrics(x, meta, fs):
    n = len(x)
    inst = np.angle(x[1:] * np.conj(x[:-1])) * fs / TWO_PI
    fc_est = inst.mean()
    d = inst - fc_est
    fm = refine(d.astype(complex), meta["message_hz"] / fs, None, 1.0 / n)
    dev = 2 * abs(dtft(d.astype(complex), fm))
    fmh = fm * fs
    lines = []
    for k in range(-5, 6):
        lines.append(20 * math.log10(abs(dtft(x, (fc_est + k * fmh) / fs))))
    return {"fm_peak_deviation_hz": dev, "fm_mod_freq_hz": fmh, "fm_beta": dev / fmh,
            "carrier_freq_hz": fc_est, "bessel_lines_dbfs_k_minus5_to_5": lines, "carson_bandwidth_hz": 2 * (dev + fmh)}


def mf_symbols(x, meta):
    h = np.array(meta["rrc_taps"])
    y = np.convolve(x, h)
    i0 = meta["first_symbol_index_after_matched_filter"]
    sps = meta["samples_per_symbol"]
    return y[i0:i0 + sps * meta["n_symbols"]:sps]


def decide(y, meta):
    lv = meta["constellation"]["levels_per_axis"]
    amps = np.array([a for a, _ in lv])
    bits = [b for _, b in lv]
    bpa = len(bits[0])

    def axis(v):
        idx = np.argmin(np.abs(v[:, None] - amps[None, :]), axis=1)
        return np.array([bits[i] for i in idx])
    if meta["modulation"] == "bpsk":
        return axis(y.real).reshape(-1)
    bi, bq = axis(y.real), axis(y.imag)
    return np.concatenate([bi, bq], axis=1).reshape(-1)


def digital_metrics(x, meta, sym_bits):
    y = mf_symbols(x, meta)
    g = meta["tx_gain_g"]
    y = y / g
    # reference symbols from bits via the same constellation
    lv = {tuple(b): a for a, b in meta["constellation"]["levels_per_axis"]}
    mod = meta["modulation"]
    bps = meta["bits_per_symbol"]
    b = sym_bits.reshape(-1, bps)
    if mod == "bpsk":
        a = np.array([lv[(int(r[0]),)] for r in b]) + 0j
    else:
        h = bps // 2
        a = np.array([lv[tuple(int(v) for v in r[:h])] + 1j * lv[tuple(int(v) for v in r[h:])] for r in b])
    gh = np.sum((y * np.conj(a)).real) / np.sum(np.abs(a) ** 2)
    evm = math.sqrt(np.mean(np.abs(y / gh - a) ** 2) / np.mean(np.abs(a) ** 2))
    rb = decide(y / gh, meta)
    errs = int(np.sum(rb != sym_bits))
    return {"evm_rms": evm, "ber": errs / len(sym_bits), "bit_errors": float(errs),
            "symbol_rate_hz": meta["symbol_rate_hz"], "n_symbols": meta["n_symbols"]}


def tone_cfo_metrics(x, meta, fs):
    n = len(x)
    w = bh4(n)
    X = np.abs(np.fft.fft(x * w))
    k = int(np.argmax(X))
    f = refine(x, (k if k < n // 2 else k - n) / n, w, 1.0 / n)
    return {"freq_offset_hz": f * fs, "initial_phase_rad": float(np.angle(dtft(x, f, w)))}


def qpsk_cfo_metrics(x, meta, fs):
    y = mf_symbols(x, meta)
    z = y ** 4
    K = len(z)
    rs = meta["symbol_rate_hz"]
    sps = meta["samples_per_symbol"]
    Z = np.abs(np.fft.fft(z * bh4(K)))
    k = int(np.argmax(Z))
    nu = refine(z, (k if k < K // 2 else k - K) / K, bh4(K), 1.0 / K)
    f_hz = nu * rs / 4
    c = dtft(z, nu)  # rect
    i0 = meta["first_symbol_index_after_matched_filter"]
    ph4 = np.angle(c) - math.pi - 4 * TWO_PI * (f_hz / fs) * (i0 // 2)
    ph = ph4 / 4
    q = math.pi / 2
    ph = (ph + q / 2) % q - q / 2
    return {"freq_offset_hz": f_hz, "phase_offset_mod_quarter_turn_rad": ph}


def clip_metrics(x, fmt):
    # Wire-format rails as decoded values. Signed ints are asymmetric: -1.0 and 1 - 1 LSB; cu8 codes 0 and 255 decode to -1 and +1.
    lsb = {"cs16": 1 / 32768.0, "cs8": 1 / 128.0}.get(fmt, 0.0)
    eps = 1e-6 if fmt == "cf32" else 1e-9
    hi, lo = 1.0 - lsb - eps, -1.0 + eps
    at = (x.real >= hi) | (x.real <= lo) | (x.imag >= hi) | (x.imag <= lo)
    return {"clip_fraction": float(at.mean()), "peak_component": float(max(np.abs(x.real).max(), np.abs(x.imag).max()))}


def dc_metrics(x, meta, fs):
    d = x.mean()
    f = meta["tone_hz"] / fs
    a = dtft(x - d, f)
    return {"dc_i": float(d.real), "dc_q": float(d.imag), "tone_power_dbfs": 20 * math.log10(abs(a))}


def iq_metrics(x, meta, fs):
    f = meta["tone_hz"] / fs
    p, m = abs(dtft(x, f)), abs(dtft(x, -f))
    return {"image_rejection_db": 20 * math.log10(p / m), "image_freq_hz": -meta["tone_hz"],
            "signal_power_dbfs": 20 * math.log10(p), "image_power_dbfs": 20 * math.log10(m)}


def jump_metrics(x, thr=0.15):
    d = np.angle(x[1:] * np.conj(x[:-1]))
    med = np.median(d)
    r = (d - med + math.pi) % TWO_PI - math.pi
    idx = np.nonzero(np.abs(r) > thr)[0]
    return [int(i) + 1 for i in idx], [float(r[i]) for i in idx]


def zero_runs(x):
    z = (x.real == 0) & (x.imag == 0)
    runs, i, n = [], 0, len(x)
    while i < n:
        if z[i]:
            j = i
            while j < n and z[j]:
                j += 1
            runs.append([i, j - i])
            i = j
        else:
            i += 1
    return runs


def measure(name, fmt, x, meta, fs, extras):
    if name in ("tone_single", "tone_multi") or name.startswith("ws_"):
        r = tone_metrics(x, meta, fs, name)
        if name.startswith("ws_"):
            r.pop("snr_db", None)
        return r
    if name.startswith("noise_"):
        return noise_metrics(x, meta, fs)
    if name == "am":
        return am_metrics(x, meta, fs)
    if name == "fm":
        return fm_metrics(x, meta, fs)
    if name in ("bpsk", "qpsk", "qam16"):
        return digital_metrics(x, meta, np.frombuffer(extras["symbols"], np.uint8))
    if name == "tone_cfo_phase":
        return tone_cfo_metrics(x, meta, fs)
    if name == "qpsk_cfo_phase":
        return qpsk_cfo_metrics(x, meta, fs)
    if name.startswith("clip_"):
        return clip_metrics(x, fmt)
    if name == "dc_offset":
        return dc_metrics(x, meta, fs)
    if name.startswith("iq_"):
        return iq_metrics(x, meta, fs)
    if name in ("drop_removed", "phase_step"):
        i, j = jump_metrics(x)
        return {"discontinuity_indices": i, "phase_jump_rad": j}
    if name == "drop_zerofill":
        z = zero_runs(x)
        return {"zero_runs": z, "n_zero_runs": len(z)}
    return {}


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("out")
    ap.add_argument("--manifest", default=os.path.join(HERE, "manifest.json"))
    ap.add_argument("--only", nargs="*")
    a = ap.parse_args()
    man = json.load(open(a.manifest))
    fx_dir = os.path.dirname(os.path.abspath(a.manifest))
    fs = man["sample_rate_hz"]
    results = {}
    for name, fx in man["fixtures"].items():
        if a.only and name not in a.only:
            continue
        extras = {k: open(os.path.join(fx_dir, v["file"]), "rb").read() for k, v in fx.get("extra_files", {}).items()}
        for fmt, ent in fx["files"].items():
            x = load(fx_dir, ent)
            results["%s.%s" % (name, fmt)] = measure(name, fmt, x, fx["meta"], fs, extras)
    with open(a.out, "w") as fh:
        json.dump({"schema": "rftk-dsp-ref-result/1", "backend": "numpy-sanity", "results": results}, fh)


if __name__ == "__main__":
    main()
