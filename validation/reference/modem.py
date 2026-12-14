"""Independent references for test/modem-scipy-crosscheck.test.ts. Writes modem-reference.json next to this file.

Run (pinned environment: validation/requirements.txt, SciPy 1.15.1, NumPy 2.2.6, mpmath 1.3.0):
    python -I validation/reference/modem.py

Nothing here imports or calls rftk, and nothing is copied from src/. SciPy and mpmath are independent
implementations used as a capability catalog and cross-check; neither is an authority for the mathematics. The
authoritative sources are cited in docs/validation/matrix.json (ETSI EN 302 307-1 V1.4.1 sec. 5.6 for the RRC
transfer function; DLMF chapter 7 for erfc; Proakis and Salehi for the error-rate forms, not in hand).

Sections written to the JSON:
  erfc, q          mpmath 40-digit erfc and normal tail, with the largest relative gap to scipy.special.erfc and
                   scipy.stats.norm.sf recorded (the script aborts above 1e-13).
  berps            exact M-PSK symbol error rate by Craig's integral (mpmath quad), exact square-QAM symbol error
                   rate by enumerating the decision regions of the per-axis PAM, BPSK/QPSK from the mpmath tail.
  rrc_spectrum     the ETSI EN 302 307-1 sec. 5.6 printed square-root raised-cosine H(f) (the sine form), numpy.
  rc_impulse, rrc_impulse
                   numerical inverse Fourier transform (mpmath quad, 30 digits) of RC(f) and of sqrt(RC(f)) with
                   Rs = 1; rftk scales by sqrt(Rs) for the RRC.
  rrc_taps         frequency-sampled RRC taps by scipy.fft.irfft (8 samples per symbol, 2**18 points so time
                   aliasing is below 1e-8), and scipy.signal.correlate of the truncated taps sampled at symbol lags.
  rc_integral      partial integrals of RC(f) by mpmath quad.
Determinism: no random numbers; keys sorted; floats written with Python repr (shortest round-trip).
"""
import json
import math
import os

import numpy as np
import scipy
from mpmath import mp, mpf, quad, erfc as mp_erfc, ncdf, sqrt as msqrt, sin as msin, cos as mcos, pi as mpi, exp as mexp
from scipy import fft as sfft
from scipy import signal as sg
from scipy import special as ssp
from scipy import stats as sst

mp.dps = 40
OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "modem-reference.json")


def rel(a, b):
    return abs(a - b) / abs(b) if b != 0 else abs(a)


# ---- erfc and Q -----------------------------------------------------------------------------------------------------
ERFC_X = [-3, -1, -0.5, 0, 1e-6, 0.25, 0.5, 1, 1.5, 1.99, 2, 2.01, 2.5, 3, 4, 5, 7, 10, 15, 20, 26]
erfc_rows = []
worst = 0.0
for x in ERFC_X:
    v = float(mp_erfc(mpf(x)))
    worst = max(worst, rel(float(ssp.erfc(x)), v))
    erfc_rows.append({"x": float(x), "erfc": v})
assert worst < 1e-13, worst
erfc_gap = worst

Q_Z = [0, 0.5, 1, 1.2815515655446004, 1.6448536269514722, 2, 3, 3.090232306167813, 4, 4.264890793922825, 5, 6, 8, 10]
q_rows = []
worst = 0.0
for z in Q_Z:
    v = float(ncdf(-mpf(z)))
    worst = max(worst, rel(float(sst.norm.sf(z)), v))
    q_rows.append({"z": float(z), "q": v})
assert worst < 1e-13, worst
q_gap = worst


# ---- error rates ----------------------------------------------------------------------------------------------------
def qtail(z):
    return ncdf(-mpf(z))


ESN0_DB = [0, 2, 4, 6, 8, 10, 12, 14, 16, 18]


def psk_exact_ser(m, g):
    """Craig (1991) / Simon-Alouini: Ps = (1/pi) int_0^{pi (M-1)/M} exp(-g sin^2(pi/M) / sin^2 theta) dtheta."""
    s2 = msin(mpi / m) ** 2
    return quad(lambda th: mexp(-g * s2 / msin(th) ** 2), [0, mpi / 2, mpi * (m - 1) / m]) / mpi


def pam_axis_error(levels_count, d, sigma):
    """Symbol error of L-PAM levels (2i - 1 - L) d with decision thresholds at the mid-points (half spacing d)."""
    total = mpf(0)
    for i in range(levels_count):
        outer = i in (0, levels_count - 1)
        total += qtail(d / sigma) * (1 if outer and levels_count > 1 else 2)
    return total / levels_count


def qam_exact_ser(m, g):
    """Square M-QAM: Es = 2 d^2 (L^2 - 1) / 3 with L = sqrt(M), noise variance N0/2 per axis, g = Es/N0."""
    L = int(round(math.sqrt(m)))
    d2 = 3 * g / (2 * (L * L - 1))  # d^2 / N0 with Es = 1 * g ... d^2 = 3 Es / (2 (L^2 - 1)), N0 = 1
    d = msqrt(d2)
    sigma = msqrt(mpf(1) / 2)
    pa = pam_axis_error(L, d, sigma)
    return 1 - (1 - pa) ** 2


berps = {"esn0_db": ESN0_DB, "psk": {}, "qam": {}, "bpsk_ebn0_db": [0, 2, 4, 6, 8, 9.5879, 10, 12], "bpsk": [],
         "qpsk_ber": []}
for m in (4, 8, 16, 32):
    berps["psk"][str(m)] = {
        "exact": [float(psk_exact_ser(m, mpf(10) ** (mpf(e) / 10))) for e in ESN0_DB],
        "approx": [float(2 * qtail(msqrt(2 * mpf(10) ** (mpf(e) / 10)) * msin(mpi / m))) for e in ESN0_DB],
    }
for m in (4, 16, 64, 256):
    berps["qam"][str(m)] = [float(qam_exact_ser(m, mpf(10) ** (mpf(e) / 10))) for e in ESN0_DB]
berps["bpsk"] = [float(qtail(msqrt(2 * mpf(10) ** (mpf(e) / 10)))) for e in berps["bpsk_ebn0_db"]]
berps["qpsk_ber"] = [float(qtail(msqrt(mpf(10) ** (mpf(e) / 10)))) for e in ESN0_DB]
# self-check of the two exact routes against each other: QPSK Craig vs 2Q - Q^2, QAM(4) enumeration vs the same
for i, e in enumerate(ESN0_DB):
    g = mpf(10) ** (mpf(e) / 10)
    q = qtail(msqrt(g))
    assert rel(berps["psk"]["4"]["exact"][i], float(2 * q - q * q)) < 1e-15
    assert rel(berps["qam"]["4"][i], float(2 * q - q * q)) < 1e-15


# ---- pulse shaping --------------------------------------------------------------------------------------------------
ALPHAS = [0.2, 0.25, 0.35, 0.5, 0.75, 1.0]


def etsi_h(f, a):
    """ETSI EN 302 307-1 V1.4.1 sec. 5.6, printed form, f in units of Rs (fN = Rs / 2 = 0.5)."""
    fn = 0.5
    af = abs(f)
    if af < fn * (1 - a):
        return 1.0
    if af > fn * (1 + a):
        return 0.0
    return math.sqrt(0.5 + 0.5 * math.sin(math.pi / (2 * fn) * (fn - af) / a))


rrc_spectrum = []
for a in ALPHAS:
    lo, hi = 0.5 * (1 - a), 0.5 * (1 + a)
    offs = sorted({0.0, lo * 0.5, lo, hi, hi + 0.05, 1.0} | {lo + (hi - lo) * k / 8 for k in range(1, 8)})
    rrc_spectrum.append({"rollOff": a, "offsets": offs, "h": [etsi_h(f, a) for f in offs]})


def rc_mp(f, a):
    f = abs(mpf(f))
    lo, hi = (1 - mpf(a)) / 2, (1 + mpf(a)) / 2
    if f <= lo:
        return mpf(1)
    if f >= hi:
        return mpf(0)
    return (1 + mcos(mpi / mpf(a) * (f - lo))) / 2


def inv_ft(fn, a, t):
    """2 int_0^hi fn(f) cos(2 pi f t) df, with panels short enough for the oscillation."""
    hi = (1 + mpf(a)) / 2
    lo = (1 - mpf(a)) / 2
    pts = [mpf(0), lo]
    n = max(1, int(math.ceil(float(hi - lo) * (abs(t) + 1) * 2)))
    pts += [lo + (hi - lo) * k / n for k in range(1, n + 1)]
    return 2 * quad(lambda f: fn(f) * mcos(2 * mpi * f * mpf(t)), pts)


T_GRID = [0, 0.1, 0.25, 0.5, 0.75, 1, 1.5, 2, 2.5, 3.3, 5, 10, 17.5]
rc_impulse, rrc_impulse = [], []
for a in [0.0] + ALPHAS:
    if a == 0.0:
        # brick wall: RC = 1 on |f| < 1/2 so the inverse transform is sinc(t); keep the quadrature route anyway
        vals = [float(2 * quad(lambda f: mcos(2 * mpi * f * mpf(t)), [0, mpf(1) / 2])) for t in T_GRID]
        rc_impulse.append({"rollOff": a, "t": T_GRID, "p": vals})
        rrc_impulse.append({"rollOff": a, "t": T_GRID, "h": vals})
        continue
    rc_impulse.append({"rollOff": a, "t": T_GRID,
                       "p": [float(inv_ft(lambda f: rc_mp(f, a), a, t)) for t in T_GRID]})
    rrc_impulse.append({"rollOff": a, "t": T_GRID,
                        "h": [float(inv_ft(lambda f: msqrt(rc_mp(f, a)), a, t)) for t in T_GRID]})

SPS = 8
SPAN = 64
NFFT = 2 ** 18
FS = float(SPS)  # Rs = 1
rrc_taps = []
for a in [0.2, 0.35, 0.5, 1.0]:
    f = np.arange(NFFT // 2 + 1) * (FS / NFFT)
    h_f = np.array([etsi_h(float(x), a) for x in f])  # unit peak amplitude; continuous h(t) = int H e^{j2 pi f t} df
    h_t = sfft.irfft(h_f, n=NFFT) * FS
    idx = np.arange(-SPAN * SPS, SPAN * SPS + 1)
    taps = h_t[idx % NFFT]
    ac = sg.correlate(taps, taps, mode="full") / SPS  # dt = 1 / (SPS Rs)
    centre = len(taps) - 1
    lags = list(range(-10, 11))
    isi = [float(ac[centre + k * SPS]) for k in lags]
    rrc_taps.append({
        "rollOff": a, "sps": SPS, "span": SPAN, "taps": [float(v) for v in taps],
        "autocorr_symbol_lags": lags, "autocorr": isi,
    })

def _segments(lo, hi, a):
    br = sorted({mpf(lo), mpf(hi)} | {mpf(b) for b in (-(1 + a) / 2, -(1 - a) / 2, (1 - a) / 2, (1 + a) / 2)
                                      if lo < b < hi})
    return list(zip(br[:-1], br[1:]))


rc_integral = []
for a in [0.0] + ALPHAS:
    pairs = [(-0.5, 0.5), (0.0, 0.3), (0.1, 0.9), (-2.0, 2.0), (0.4, 0.6), (0.6, 0.75), (-0.8, 0.45)]
    vals = []
    for lo_, hi_ in pairs:
        vals.append(float(sum(quad(lambda f: rc_mp(f, a), [x0, x1]) for x0, x1 in _segments(lo_, hi_, mpf(a)))))
    rc_integral.append({"rollOff": a, "pairs": pairs, "value": vals})

doc = {
    "versions": {"scipy": scipy.__version__, "numpy": np.__version__, "mpmath": mp.__version__ if hasattr(mp, "__version__") else "1.3.0"},
    "erfc": erfc_rows, "erfc_worst_rel_gap_scipy": erfc_gap,
    "q": q_rows, "q_worst_rel_gap_scipy": q_gap,
    "berps": berps,
    "rrc_spectrum": rrc_spectrum,
    "rc_impulse": rc_impulse,
    "rrc_impulse": rrc_impulse,
    "rrc_taps": rrc_taps,
    "rc_integral": rc_integral,
}
with open(OUT, "w", encoding="utf-8", newline="\n") as fh:
    json.dump(doc, fh, sort_keys=True, indent=1, allow_nan=False)
    fh.write("\n")
print("wrote", OUT, os.path.getsize(OUT), "bytes")
