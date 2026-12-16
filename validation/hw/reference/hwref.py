"""Independent NumPy reference for RTL-SDR cu8 and HackRF ci8 recordings (hardware validation harness, round 1).

Written from the definitions in validation/hw/TOLERANCES.md. It imports nothing from rftk and ports nothing from it: only NumPy.
Run it with the pinned interpreter and -I (no module is picked up from the working directory):

    python -I validation/hw/reference/hwref.py --config cfg.json --out ref.json

cfg.json is written by the harness (validation/hw/harness.ts). Keys: data (path to the sample file), datatype ('cu8' | 'ci8',
default 'cu8'), fs, kind ('noise' | 'fm'),
n_seg (production Welch segment length), n_ref (independent Welch segment length), noise_band_hz [lo, hi], exclude_hz,
channel_offset_hz, channel_bw_hz, decim, fir_taps, fir_cutoff_hz, fm_hz (optional modulating frequency handed over by the
production run, so both estimators fit the amplitude at the same frequency).

Conventions (all in full-scale units, cu8 byte b maps to (b - 127.5) / 127.5 and ci8 value v to v / 128; a complex exponential
of amplitude 1 is 0 dBFS):
  Welch periodogram  P_k = |FFT(w x)_k|^2 / (sum w)^2, averaged over segments.
  ENBW (bins)        N sum(w^2) / (sum w)^2.
  White noise        E[P_k] = sigma^2 ENBW / N, so the power spectral density per Hz is mean(P) N / (ENBW fs), with sigma^2 the
                     power per complex sample.
  Band power         mean(P over the bins in the band that are not excluded) * (bins in the band) / ENBW.
"""

import argparse
import json

import numpy as np


def load_cu8(path):
    raw = np.fromfile(path, dtype=np.uint8)
    if raw.size % 2:
        raw = raw[:-1]
    f = (raw.astype(np.float64) - 127.5) / 127.5
    return f[0::2] + 1j * f[1::2]


def load_ci8(path):
    raw = np.fromfile(path, dtype=np.int8)
    if raw.size % 2:
        raw = raw[:-1]
    f = raw.astype(np.float64) / 128.0
    return f[0::2] + 1j * f[1::2]


def load_samples(path, datatype):
    if datatype == "cu8":
        return load_cu8(path)
    if datatype == "ci8":
        return load_ci8(path)
    raise ValueError(f"unsupported datatype {datatype!r}")


def hann(n):
    # Periodic Hann (the DFT-even form used for spectral analysis): 0.5 - 0.5 cos(2 pi k / n).
    k = np.arange(n)
    return 0.5 - 0.5 * np.cos(2 * np.pi * k / n)


def window(name, n):
    return np.ones(n) if name == "rect" else hann(n)


def welch(x, n, win, hop):
    """Averaged periodogram over segments of length n advanced by hop. Returns (P, enbw_bins, segments)."""
    w = window(win, n)
    sw = w.sum()
    enbw = n * np.sum(w * w) / (sw * sw)
    count = (x.size - n) // hop + 1
    acc = np.zeros(n)
    for s in range(count):
        seg = x[s * hop : s * hop + n] * w
        acc += np.abs(np.fft.fft(seg)) ** 2 / (sw * sw)
    return acc / count, enbw, count


def bin_freqs(n, fs):
    return np.fft.fftfreq(n, d=1.0 / fs)


def band_mean_p(p, n, fs, lo, hi, exclude_hz):
    f = bin_freqs(n, fs)
    a = np.abs(f)
    m = (a >= lo) & (a <= hi) & (a > exclude_hz)
    return float(p[m].mean()), int(m.sum())


def psd_dbfs_hz(p, enbw, n, fs, lo, hi, exclude_hz):
    mean_p, _ = band_mean_p(p, n, fs, lo, hi, exclude_hz)
    return 10 * np.log10(mean_p * n / (enbw * fs))


def channel_power(p, enbw, n, fs, centre, bw, exclude_hz):
    f = bin_freqs(n, fs)
    inside = np.abs(f - centre) < bw / 2
    used = inside & (np.abs(f) > exclude_hz)
    if not used.any():
        return float("nan")
    return float(p[used].mean() * inside.sum() / enbw)


def db10(x):
    return float(10 * np.log10(x))


def dc_and_iq(x):
    dc_i, dc_q = float(x.real.mean()), float(x.imag.mean())
    i = x.real - dc_i
    q = x.imag - dc_q
    vi, vq = float(np.mean(i * i)), float(np.mean(q * q))
    cov = float(np.mean(i * q))
    gain_db = 10 * np.log10(vi / vq)
    phase_deg = float(np.degrees(np.arcsin(np.clip(cov / np.sqrt(vi * vq), -1, 1))))
    return dc_i, dc_q, float(gain_db), phase_deg


def dc_spike_db(p, n, fs, enbw_bins):
    # Power in the bins within 2 bins of DC against five times the median level of bins 10..100 (the same number of bins).
    centre = p[np.r_[0:3, n - 2 : n]].sum()
    floor = np.median(p[10:101])
    return db10(centre / (5 * floor))


def channel_extract(x, cfg, phase=0):
    """Remove the complex mean, mix the channel to 0 Hz, windowed-sinc low-pass, decimate (outputs with a full filter span only). `phase` picks which of the decim output phases is kept."""
    fs = cfg["fs"]
    x = x - x.mean()
    n = np.arange(x.size)
    cycles = (cfg["channel_offset_hz"] / fs * n) % 1.0
    y = x * np.exp(-2j * np.pi * cycles)
    m = cfg["fir_taps"]
    k = np.arange(m)
    fc = cfg["fir_cutoff_hz"] / fs  # cycles per sample
    centre = (m - 1) / 2
    h = 2 * fc * np.sinc(2 * fc * (k - centre)) * (0.5 - 0.5 * np.cos(2 * np.pi * k / (m - 1)))
    h = h / h.sum()
    out_r = np.convolve(y.real, h, mode="valid")[phase :: cfg["decim"]]
    out_i = np.convolve(y.imag, h, mode="valid")[phase :: cfg["decim"]]
    return out_r + 1j * out_i, fs / cfg["decim"], h


def increments(y):
    """Quadrature demodulation: phase increment between consecutive samples, cycles per sample."""
    return np.angle(y[1:] * np.conj(y[:-1])) / (2 * np.pi)


def ls_sinusoid(inc, f):
    """Least squares inc[n] ~ c + a cos(2 pi f n) + b sin(2 pi f n); returns (c, amplitude)."""
    n = np.arange(inc.size)
    ph = 2 * np.pi * f * n
    a = np.column_stack([np.ones(n.size), np.cos(ph), np.sin(ph)])
    sol, *_ = np.linalg.lstsq(a, inc, rcond=None)
    return float(sol[0]), float(np.hypot(sol[1], sol[2]))


def line_frequency(inc, lo_cps=None, hi_cps=None):
    """Peak of the Hann periodogram of the mean-removed increments (zero padded 4x), refined by golden-section on the LS amplitude.
    The peak is searched in [lo_cps, hi_cps] cycles per sample (default: everything above the three lowest resolution cells)."""
    d = inc - inc.mean()
    m = 1 << int(np.ceil(np.log2(4 * d.size)))
    spec = np.abs(np.fft.rfft(d * hann(d.size), m)) ** 2
    lo = 3 * 4  # ignore the three lowest resolution cells (zero padding 4x)
    hi = spec.size
    if lo_cps is not None:
        lo = max(lo, int(np.floor(lo_cps * m)))
        hi = min(hi, int(np.ceil(hi_cps * m)) + 1)
    k = lo + int(np.argmax(spec[lo:hi]))
    f0 = k / m
    step = 1.0 / m * 2
    a, b = f0 - step, f0 + step
    g = (np.sqrt(5) - 1) / 2
    c, dd = b - g * (b - a), a + g * (b - a)
    fc, fd = ls_sinusoid(inc, c)[1], ls_sinusoid(inc, dd)[1]
    for _ in range(40):
        if fc > fd:
            b, dd, fd = dd, c, fc
            c = b - g * (b - a)
            fc = ls_sinusoid(inc, c)[1]
        else:
            a, c, fc = c, dd, fd
            dd = a + g * (b - a)
            fd = ls_sinusoid(inc, dd)[1]
    return (a + b) / 2


def dominant_frequency(inc):
    """Dominant tone of the increments (what the single-tone estimator reports)."""
    return line_frequency(inc)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--config", required=True)
    ap.add_argument("--out", required=True)
    args = ap.parse_args()
    with open(args.config, "r", encoding="utf8") as fh:
        cfg = json.load(fh)
    fs = cfg["fs"]
    n = cfg["n_seg"]
    x_all = load_samples(cfg["data"], cfg.get("datatype", "cu8"))
    segments = x_all.size // n
    x = x_all[: segments * n]  # the production pipeline averages whole segments only
    lo, hi = cfg["noise_band_hz"]
    ex = cfg["exclude_hz"]
    out = {"schema": "rftk-hw-reference/1", "samples": int(x.size), "segments": int(segments)}

    p_h, enbw_h, _ = welch(x, n, "hann", n)
    p_r, enbw_r, _ = welch(x, n, "rect", n)
    n_ref = cfg["n_ref"]
    p_i, enbw_i, seg_i = welch(x, n_ref, "hann", n_ref // 2)  # independent configuration: longer segments, 50 % overlap
    m = {}
    m["noise_psd_dbfs_hz"] = {
        "matched": float(psd_dbfs_hz(p_h, enbw_h, n, fs, lo, hi, ex)),
        "independent": float(psd_dbfs_hz(p_i, enbw_i, n_ref, fs, lo, hi, ex)),
    }
    m["noise_psd_rect_dbfs_hz"] = {"matched": float(psd_dbfs_hz(p_r, enbw_r, n, fs, lo, hi, ex))}
    m["enbw_hann_vs_rect_db"] = {"matched": m["noise_psd_dbfs_hz"]["matched"] - m["noise_psd_rect_dbfs_hz"]["matched"]}
    total_hann = float(p_h.sum() / enbw_h)
    m["parseval_total_power_db"] = {"matched": db10(total_hann) - db10(float(np.mean(np.abs(x) ** 2)))}
    dc_i, dc_q, gain_db, phase_deg = dc_and_iq(x)
    m["dc_i"] = {"matched": dc_i}
    m["dc_q"] = {"matched": dc_q}
    m["iq_gain_imbalance_db"] = {"matched": gain_db}
    m["iq_phase_error_deg"] = {"matched": phase_deg}
    m["dc_spike_db"] = {"matched": dc_spike_db(p_h, n, fs, enbw_h)}

    if cfg["kind"] == "fm":
        centre = cfg["channel_offset_hz"]
        bw = cfg["channel_bw_hz"]
        pc, pc_i = {}, {}
        for tag, (p, enbw, nn) in {"matched": (p_h, enbw_h, n), "independent": (p_i, enbw_i, n_ref)}.items():
            ch = channel_power(p, enbw, nn, fs, centre, bw, ex)
            up = channel_power(p, enbw, nn, fs, centre + bw, bw, ex)
            lw = channel_power(p, enbw, nn, fs, centre - bw, bw, ex)
            pc[tag] = db10(ch)
            pc_i[tag] = (db10(ch / up), db10(ch / lw))
        m["channel_power_dbfs"] = pc
        m["acr_upper_db"] = {k: v[0] for k, v in pc_i.items()}
        m["acr_lower_db"] = {k: v[1] for k, v in pc_i.items()}
        y, fs_dec, _ = channel_extract(x, cfg)
        inc = increments(y)
        f_own = dominant_frequency(inc)
        f_use = cfg.get("fm_hz")
        f_use_cps = f_own if f_use is None else f_use / fs_dec
        c, amp = ls_sinusoid(inc, f_use_cps)
        m["mod_freq_hz"] = {"independent": f_own * fs_dec}
        m["cfo_hz"] = {"matched": c * fs_dec}
        m["tone_deviation_hz"] = {"matched": amp * fs_dec}
        # Stereo pilot: the line inside pilot_window_hz about pilot_centre_hz, found and fitted here with no use of the dominant tone.
        pil_c, half = cfg["pilot_centre_hz"], cfg["pilot_window_hz"]
        f_pil = line_frequency(inc, (pil_c - half) / fs_dec, (pil_c + half) / fs_dec)
        m["pilot_frequency_hz"] = {"independent": f_pil * fs_dec}
        pil_use = cfg.get("pilot_hz")
        _, amp_pil = ls_sinusoid(inc, f_pil if pil_use is None else pil_use / fs_dec)
        m["pilot_deviation_hz"] = {"matched": amp_pil * fs_dec}

        def swing(v):
            # 99.9th percentile of |f - median f| in Hz (NumPy linear interpolation between order statistics).
            return float(np.percentile(np.abs(v - np.median(v)), 99.9) * fs_dec)

        # matched: the same samples as the production run; independent: the same recording at decimation phase decim / 2 (another sample set).
        y4, _, _ = channel_extract(x, cfg, phase=cfg["decim"] // 2)
        m["peak_dev_empirical_hz"] = {"matched": swing(inc), "independent": swing(increments(y4))}
        out["fm"] = {"fs_dec": fs_dec, "length": int(y.size), "fm_used_hz": f_use_cps * fs_dec}
    out["metrics"] = m
    with open(args.out, "w", encoding="utf8") as fh:
        json.dump(out, fh, indent=1)


if __name__ == "__main__":
    main()
