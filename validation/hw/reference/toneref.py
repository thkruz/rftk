"""Independent NumPy reference for single-tone RTL-SDR cu8 recordings (hardware validation harness, round 2).

Written from the definitions in validation/hw/TOLERANCES.md section 9. It imports nothing from rftk and ports nothing from it: only NumPy.
Run it with the pinned interpreter and -I:

    python -I validation/hw/reference/toneref.py --config cfg.json --out ref.json

cfg.json keys: data (cu8 path), fs, n_seg (Welch segment), n_fit (samples used by the frequency fit), line_half (bins each side of a
line that are summed), excl_half (bins each side of the tone, the image and DC that are excluded from noise and spur search).

Conventions (full-scale units, byte b maps to (b - 127.5) / 127.5; a complex exponential of amplitude A is 20 log10 A dBFS):
  Tone fit   The maximum-likelihood frequency of one complex exponential in white noise maximises the periodogram
             |sum x[n] exp(-j w n)|^2. It is found here by a zero-padded FFT peak followed by golden-section search on the exact
             periodogram; the amplitude is |sum x[n] exp(-j w n)| / N at that frequency.
  Spectrum   Non-overlapping Blackman-Harris-4 segments, P_k = |FFT(w x)_k|^2 / (sum w)^2 averaged, ENBW = N sum w^2 / (sum w)^2.
  Noise      Median of P_k over the bins outside the excluded zones (the median of a many-average periodogram is its mean to
             better than 1e-3 and ignores spur lines); total noise power = median * N / ENBW (flat-equivalent over the sampled band).
  Line       Sum of P_k over +-line_half bins around a bin minus (2 line_half + 1) noise bins, divided by ENBW: the power in the line.
  Image      The line at -f; rejection = tone power / image power.
  Spur       The largest line over the non-excluded bins; SFDR = tone power / spur power.
  Image (independent) Exact periodogram at -f_hat: |X(-f_hat)|^2 / N^2 minus the noise term sigma^2 / N.
"""

import argparse
import json

import numpy as np


def load_cu8(path, count=None):
    raw = np.fromfile(path, dtype=np.uint8)
    if raw.size % 2:
        raw = raw[:-1]
    f = (raw.astype(np.float64) - 127.5) / 127.5
    x = f[0::2] + 1j * f[1::2]
    return x, raw


def bh4(n):
    k = np.arange(n)
    t = 2 * np.pi * k / n
    return 0.35875 - 0.48829 * np.cos(t) + 0.14128 * np.cos(2 * t) - 0.01168 * np.cos(3 * t)


def periodogram_at(x, w_rad):
    """|sum x[n] exp(-j w n)|^2 / N^2 evaluated exactly (no FFT grid)."""
    n = np.arange(x.size, dtype=np.float64)
    return float(np.abs(np.sum(x * np.exp(-1j * w_rad * n))) ** 2) / (x.size**2)


def ml_tone(x):
    """Frequency (cycles/sample) and amplitude of the periodogram maximum."""
    n = x.size
    m = 1 << int(np.ceil(np.log2(n)) + 2)
    spec = np.abs(np.fft.fft(x, m))
    kb = int(np.argmax(spec))
    lo = (kb - 1) / m
    hi = (kb + 1) / m
    gr = (np.sqrt(5) - 1) / 2
    a, b = lo, hi
    c = b - gr * (b - a)
    d = a + gr * (b - a)
    fc = periodogram_at(x, 2 * np.pi * c)
    fd = periodogram_at(x, 2 * np.pi * d)
    while (b - a) > 1e-3 / n * 1e-3:
        if fc > fd:
            b, d, fd = d, c, fc
            c = b - gr * (b - a)
            fc = periodogram_at(x, 2 * np.pi * c)
        else:
            a, c, fc = c, d, fd
            d = a + gr * (b - a)
            fd = periodogram_at(x, 2 * np.pi * d)
    f = (a + b) / 2
    f = f if f <= 0.5 else f - 1.0
    return f, float(np.sqrt(periodogram_at(x, 2 * np.pi * f)))


def welch(x, n):
    w = bh4(n)
    sw = w.sum()
    enbw = n * np.sum(w * w) / (sw * sw)
    frames = x.size // n
    acc = np.zeros(n)
    for s in range(frames):
        acc += np.abs(np.fft.fft(x[s * n : (s + 1) * n] * w)) ** 2 / (sw * sw)
    return acc / frames, enbw, frames


def cyc(k, n):
    return k % n


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--config", required=True)
    ap.add_argument("--out", required=True)
    args = ap.parse_args()
    with open(args.config, encoding="utf8") as fh:
        cfg = json.load(fh)
    fs = cfg["fs"]
    n = cfg["n_seg"]
    lh = cfg["line_half"]
    eh = cfg["excl_half"]
    x, raw = load_cu8(cfg["data"])
    nfit = min(x.size, cfg["n_fit"])
    xf = x[:nfit]
    xf = xf - xf.mean()  # DC removed before the fit: a weak tone can sit below the RTL DC spike

    f_cps, amp = ml_tone(xf)
    f_hz = f_cps * fs
    out = {"fit": {"freq_hz": f_hz, "amp_dbfs": 20 * np.log10(amp), "samples": int(nfit)}}

    p, enbw, frames = welch(x, n)
    kt = int(round(f_cps * n)) % n
    ki = (-kt) % n
    excl = np.zeros(n, dtype=bool)
    for c in (kt, ki, 0):
        for j in range(-eh, eh + 1):
            excl[(c + j) % n] = True
    nb = float(np.median(p[~excl]))

    def line(k):
        return float(sum(p[(k + j) % n] for j in range(-lh, lh + 1))) - (2 * lh + 1) * nb

    tone_line = line(kt) / enbw
    img_line = line(ki) / enbw
    best_k, best = -1, -np.inf
    for k in range(n):
        if excl[k]:
            continue
        v = line(k)
        if v > best:
            best, best_k = v, k
    spur_line = max(best, 1e-30) / enbw
    noise_total = nb * n / enbw
    sigma2 = noise_total  # complex noise power per sample (flat-equivalent)
    img_dtft = periodogram_at(xf, -2 * np.pi * f_cps) - sigma2 / nfit
    tone_p = amp * amp

    def db(v):
        return float(10 * np.log10(max(v, 1e-30)))

    out["spectrum"] = {
        "enbw_bins": enbw,
        "frames": frames,
        "noise_total_dbfs": db(noise_total),
        "noise_bin_dbfs": db(nb),
        "tone_line_dbfs": db(tone_line),
        "image_line_dbfs": db(img_line),
        "image_rejection_db": db(tone_line) - db(img_line),
        "spur_line_dbfs": db(spur_line),
        "spur_hz": float((best_k if best_k < n // 2 else best_k - n) * fs / n),
        "sfdr_db": db(tone_line) - db(spur_line),
        "snr_db": db(tone_line) - db(noise_total),
    }
    out["independent"] = {
        "image_dbfs": db(img_dtft),
        "image_rejection_db": db(tone_p) - db(img_dtft),
        "sigma2": sigma2,
    }
    out["clipped_fraction"] = float(np.mean((raw == 0) | (raw == 255)))
    with open(args.out, "w", encoding="utf8") as fh:
        json.dump(out, fh, indent=1)


if __name__ == "__main__":
    main()
