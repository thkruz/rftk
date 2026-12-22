"""Independent peak-sidelobe reference for cosine-sum windows (Hann, 4-term Blackman-Harris), no values hard-coded.

Method (nothing here knows the expected answer, and nothing is tuned toward one):
 1. Dense stage: the window is zero-padded and transformed with numpy's FFT; the first null is the first local minimum of
    |W| after DC, and the peak sidelobe candidates are the local maxima of |W| between that null and Nyquist.
 2. Refinement: each of the highest candidates is refined to 40 digits with mpmath by finding the root of d|W|^2/df near the
    dense-grid maximum (bracketed by the neighbouring grid points) using a closed-form DTFT.
 3. Closed form used for refinement, with period P and N samples (periodic window: P = N; symmetric window: P = N - 1):
       w[n] = sum_k (-1)^k a_k cos(2 pi k n / P),  n = 0..N-1
       W(f) = sum_k (c_k / 2) [G(f - k/P) + G(f + k/P)],  G(v) = exp(-j pi v (N-1)) sin(pi N v) / sin(pi v)
    The closed form is checked against a brute-force mpmath sum of the window samples (N = 64) before use.
 Sidelobe level is 20 log10(|W(f_peak)| / |W(0)|) in dB, f in cycles per sample.

Usage: python -I harris_windows.py            (prints everything; --json writes harris-values.json next to cwd)
Requires: numpy, mpmath (see the pinned venv recorded in results/comparison.md).
"""
import json
import sys

import mpmath as mp
import numpy as np

mp.mp.dps = 40

WINDOWS = {
    # Harris 1978, "On the Use of Windows for Harmonic Analysis with the DFT", Proc. IEEE 66(1), p. 65 (coefficient table, minimum 4-term -92 dB column)
    "hann": [0.5, 0.5],
    "bh4": [0.35875, 0.48829, 0.14128, 0.01168],
}


def samples(a, N, P):
    return np.array([sum((-1) ** k * ak * np.cos(2 * np.pi * k * n / P) for k, ak in enumerate(a)) for n in range(N)])


def samples_mp(a, N, P):
    return [sum((-1) ** k * mp.mpf(str(ak)) * mp.cos(2 * mp.pi * k * n / P) for k, ak in enumerate(a)) for n in range(N)]


def G(v, N):
    if v == 0:
        return mp.mpf(N)
    return mp.expjpi(-v * (N - 1)) * mp.sin(mp.pi * N * v) / mp.sin(mp.pi * v)  # expjpi(x) = exp(j pi x)


def W(f, a, N, P):
    f = mp.mpmathify(f)
    tot = mp.mpc(0)
    for k, ak in enumerate(a):
        c = (-1) ** k * mp.mpf(str(ak))
        if k == 0:
            tot += c * G(f, N)
        else:
            tot += (c / 2) * (G(f - mp.mpf(k) / P, N) + G(f + mp.mpf(k) / P, N))
    return tot


def power(f, a, N, P):
    return abs(W(f, a, N, P)) ** 2


def check_closed_form(a, N, P):
    ws = samples_mp(a, N, P)
    worst = mp.mpf(0)
    for f in (mp.mpf("0.0123"), mp.mpf("0.2371"), mp.mpf("0.4999")):
        direct = sum(w * mp.expjpi(-2 * f * n) for n, w in enumerate(ws))
        worst = max(worst, abs(direct - W(f, a, N, P)) / abs(direct))
    return worst


def refine_max(f0, df, a, N, P):
    """Maximise |W|^2 near f0 (+- df) in mpmath: root of the derivative, bracketed; falls back to golden section."""
    lo, hi = mp.mpf(f0) - df, mp.mpf(f0) + df
    g = lambda f: mp.diff(lambda x: power(x, a, N, P), f)
    try:
        r = mp.findroot(g, (lo, hi), solver="anderson", tol=mp.mpf(10) ** -30, maxsteps=100)
        if lo <= r <= hi:
            return r
    except (ValueError, ZeroDivisionError):
        pass
    gr = (mp.sqrt(5) - 1) / 2
    for _ in range(200):
        c, d = hi - gr * (hi - lo), lo + gr * (hi - lo)
        if power(c, a, N, P) > power(d, a, N, P):
            hi = d
        else:
            lo = c
    return (lo + hi) / 2


def peak_sidelobe(a, N, P, pad_cap=2 ** 23):
    pad = int(min(64, max(4, pad_cap // N)))
    M = N * pad
    w = samples(a, N, P)
    mag = np.abs(np.fft.rfft(w, M))
    f = np.arange(len(mag)) / M
    # first null: first local minimum after DC
    i = 1
    while i + 1 < len(mag) and not (mag[i] <= mag[i - 1] and mag[i] <= mag[i + 1]):
        i += 1
    first_null_dense = f[i]
    # local maxima beyond the first null
    idx = [j for j in range(i + 1, len(mag) - 1) if mag[j] >= mag[j - 1] and mag[j] > mag[j + 1]]
    if mag[-1] > mag[-2]:
        idx.append(len(mag) - 1)  # Nyquist endpoint can be a maximum
    dense_best = max(idx, key=lambda j: mag[j])
    cand = sorted(idx, key=lambda j: -mag[j])[:4]
    dc = abs(W(0, a, N, P))
    best = None
    for j in cand:
        df = mp.mpf(1) / M
        fr = refine_max(f[j], df, a, N, P)
        if fr > mp.mpf(1) / 2:
            fr = mp.mpf(1) / 2
        lvl = 20 * mp.log10(abs(W(fr, a, N, P)) / dc)
        if best is None or lvl > best[0]:
            best = (lvl, fr)
    dense_db = 20 * np.log10(mag[dense_best] / mag[0])
    return {"N": N, "P": P, "pad": pad, "peak_dB": best[0], "peak_f_bins": best[1] * N, "dense_dB": float(dense_db), "first_null_dense_bins": float(first_null_dense * N)}


def main():
    out = {"closed_form_check_relerr_N64": {}, "periodic": {}, "symmetric": {}}
    for name, a in WINDOWS.items():
        out["closed_form_check_relerr_N64"][name] = mp.nstr(check_closed_form(a, 64, 64), 3)
    print("closed form vs brute-force mpmath DTFT (relative error, N=64):", out["closed_form_check_relerr_N64"])
    sizes = [16, 32, 64, 128, 256, 512, 1024, 4096, 65536, 2 ** 20]
    for kind in ("periodic", "symmetric"):
        for name, a in WINDOWS.items():
            for N in sizes:
                P = N if kind == "periodic" else N - 1
                r = peak_sidelobe(a, N, P)
                out[kind].setdefault(name, {})[N] = {"peak_dB": mp.nstr(r["peak_dB"], 12), "peak_at_bins": mp.nstr(r["peak_f_bins"], 8), "dense_dB": round(r["dense_dB"], 6), "pad": r["pad"], "dense_first_null_bins": round(r["first_null_dense_bins"], 5)}
                print(f"{kind:9s} {name:5s} N={N:8d} peak = {mp.nstr(r['peak_dB'], 12):>16} dB at {mp.nstr(r['peak_f_bins'], 8):>12} bins (dense {r['dense_dB']:.6f}, pad {r['pad']})", flush=True)
    # Diagnostic for the Harris Table I difference (Hann: table -32, computed -31.47). Not part of the search above: it only
    # evaluates the large-N periodic Hann window at fixed bin offsets, to see what a coarse frequency grid would have reported.
    N = 2 ** 20
    out["hann_level_on_coarse_grids_dB"] = {}
    for nu in ("2.25", "2.5", "3.5"):
        lvl = 20 * mp.log10(abs(W(mp.mpf(nu) / N, WINDOWS["hann"], N, N)) / abs(W(0, WINDOWS["hann"], N, N)))
        out["hann_level_on_coarse_grids_dB"][nu + " bins"] = mp.nstr(lvl, 8)
        print(f"hann level at {nu} bins (N=2^20) = {mp.nstr(lvl, 8)} dB")
    if "--json" in sys.argv:
        with open("harris-values.json", "w") as fh:
            json.dump(out, fh, indent=1)


if __name__ == "__main__":
    main()
