"""Independent time-domain references for test/p2modem-demod-filter.test.ts. Writes modem-demod-filter-p2-reference.json.

Run (pinned environment: validation/requirements.txt, SciPy 1.15.1, NumPy 2.2.6):
    python -I validation/reference/modem-demod-filter-p2.py

rftk evaluates the decision-point SNR in the frequency domain, folded into the Nyquist zone. This script does it in the
time domain, the way a receiver sees it (docs/validation/modem-notes.md section 5), with Rs = 1:
  pulse    p_k = integral G(f) exp(j 2 pi f k) df (complex: a filter need not be even), G = RC(f) sqrt(F(f)), RC the ETSI EN 302 307-1 clause 5.6 raised cosine
  noise    n_k = integral RC(f) F(f) exp(j 2 pi f k) df  (noise autocorrelation at the sampler, unit at k = 0 without filter)
  matched filter and sampler:  SNR = |p_0|^2 / (n_0 / EsN0 + sum_{k != 0} |p_k|^2)
  linear MMSE equaliser, 2L + 1 taps: solve (A + Nm / EsN0) c = p, A_{ij} = sum_m p_{i-m} conj(p_{j-m}), Nm_{ij} = n_{i-j};
      J = 1 - Re(p^H c), unbiased SNR = (1 - J) / J. Taps 100 and 200 are both computed and must agree (asserted), so the
      finite equaliser stands in for the infinite one.
Integrals use 12-node Gauss-Legendre panels no wider than 0.0004 Rs inside each smooth segment (corner frequencies are segment ends).
"""
import json
import os

import numpy as np
from numpy.polynomial.legendre import leggauss

OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "modem-demod-filter-p2-reference.json")
X, W = leggauss(12)
K = 800
KS = np.arange(-K, K + 1)


def rc(f, a):
    f = np.abs(f)
    out = np.ones_like(f)
    t = (f > (1 - a) / 2) & (f < (1 + a) / 2)
    out[t] = 0.5 + 0.5 * np.sin(np.pi / 2 * (0.5 - f[t]) / (a / 2))  # ETSI printed sine form, H^2
    out[f >= (1 + a) / 2] = 0.0
    return out


def transform(fun, a):
    """integral of fun(f) exp(j 2 pi f k) df over the support, for k = -K..K (composite Gauss-Legendre panels)."""
    edges = sorted({-(1 + a) / 2, -(1 - a) / 2, 0.0, (1 - a) / 2, (1 + a) / 2})
    res = np.zeros(len(KS), dtype=complex)
    for lo, hi in zip(edges[:-1], edges[1:]):
        n = max(1, int(np.ceil((hi - lo) / 0.0004)))
        for i in range(n):
            l, h = lo + (hi - lo) * i / n, lo + (hi - lo) * (i + 1) / n
            f = 0.5 * (h - l) * X + 0.5 * (h + l)
            w = 0.5 * (h - l) * W
            res += (np.exp(2j * np.pi * np.outer(KS, f)) * (fun(f) * w)).sum(axis=1)
    return res


FILTERS = {
    "butterworth2-0.8": lambda f: 1 / (1 + (f / 0.8) ** 4),
    "butterworth4-0.6": lambda f: 1 / (1 + (f / 0.6) ** 8),
    "gaussian-0.7": lambda f: np.exp(-((f / 0.7) ** 2)),
    "even-notch-0.3": lambda f: 1 - 0.8 * np.exp(-((np.abs(f) - 0.3) / 0.08) ** 2),
    "offset-gaussian-0.1": lambda f: np.exp(-(((f - 0.1) / 0.6) ** 2)),  # not even: carrier offset in the filter
    "one-sided-notch-0.3": lambda f: 1 - 0.8 * np.exp(-(((f - 0.3) / 0.08) ** 2)),
}
cases = []
for fname, F in FILTERS.items():
    for a in [0.2, 0.35, 1.0]:
        p = transform(lambda f: rc(f, a) * np.sqrt(F(f)), a)
        n = transform(lambda f: rc(f, a) * F(f), a)
        isi = float((np.abs(p) ** 2).sum() - abs(p[K]) ** 2)
        for esdb in [5.0, 15.0, 25.0]:
            es = 10 ** (esdb / 10)
            snr_none = float(abs(p[K]) ** 2 / (n[K].real / es + isi))
            snrs = {}
            for L in (100, 200):
                idx = np.arange(-L, L + 1)
                lag = idx[:, None] - idx[None, :]
                # A_k = sum_u p_{u+k} conj(p_u) from the sampled pulse; A_{-k} = conj(A_k)
                Apos = np.array([np.dot(p[k:], np.conj(p[: len(p) - k])) for k in range(2 * L + 1)])
                Ak = np.where(lag >= 0, Apos[np.abs(lag)], np.conj(Apos[np.abs(lag)]))
                nk = np.where(lag >= 0, n[K + np.abs(lag)], np.conj(n[K + np.abs(lag)]))
                Rm = Ak + nk / es
                h = p[K + idx]
                c = np.linalg.solve(Rm, h)
                J = 1 - float(np.real(np.conj(h) @ c))
                snrs[L] = (1 - J) / J
            assert abs(snrs[200] / snrs[100] - 1) < 2e-3, (fname, a, esdb, snrs)
            cases.append({"filter": fname, "rollOff": a, "esN0Db": esdb, "signalRel": float(abs(p[K]) ** 2), "noiseRel": float(n[K].real), "isiRel": isi, "snrNone": snr_none, "snrMmse": snrs[200], "mmseGap": snrs[200] / snrs[100] - 1})

with open(OUT, "w", encoding="utf-8") as fh:
    json.dump({"cases": cases}, fh, indent=1)
    fh.write("\n")
print("wrote", OUT, len(cases))
