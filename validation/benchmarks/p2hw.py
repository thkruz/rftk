"""Independent reference values for the Phase 2 hardware batch (antenna, polarization, spectrum analyzer, Butterworth).

Written from the printed relations and definitions, not from rftk:
  NAWCWD TP 8347 4th ed. section 3-1 p. 3-1.1 (G = eta 4 pi A / lambda^2, BW = 70 lambda / d) and section 3-2 Table 1;
  ITU-R S.672-4 Annex 1 recommends 1 eq. (1) (G = Gm - 3 (psi / psi_b)^2);
  Keysight AN 150 (5952-0292) chapter 5 and 6; DLMF 5.5.3, 5.12.3, 5.15.1, 25.6.1.
Uses mpmath at 40 digits and SciPy 1.15.1 for the Butterworth responses.
Run:  python -I validation/benchmarks/p2hw.py
Every printed number is pasted as a literal into test/p2hw-antenna-polarization.test.ts and
test/p2hw-instruments-filters.test.ts.
"""

from mpmath import mp, mpf, mpc, log10, log, pi, sqrt, exp, quad, inf, sin, cos, e, nstr

mp.dps = 40
C = mpf(299792458)
K = mpf("1.380649e-23")


def db10(x):
    return 10 * log10(x)


def show(name, v):
    print(f"{name} = {nstr(v, 20)}")


print("# antenna: TP 8347 p. 3-1.1 rule 1, G = eta 4 pi A / lambda^2 with A = pi D^2 / 4")
for tag, d, f, eta in (("3m 10GHz eta 0.55", 3, 10e9, "0.55"), ("0.6m 12GHz eta 0.65", "0.6", 12e9, "0.65"), ("1.8m 4GHz eta 1", "1.8", 4e9, 1), ("30m 8.4GHz eta 0.7", 30, 8.4e9, "0.7")):
    d = mpf(d)
    lam = C / mpf(f)
    area = pi * d * d / 4
    show("apertureGainDbi " + tag, db10(mpf(eta) * 4 * pi * area / (lam * lam)))

print("# antenna: TP 8347 p. 3-1.1 rule 7, BW = k lambda / d, k = 70")
for tag, d, f, k in (("3m 10GHz k70", 3, 10e9, 70), ("0.6m 12GHz k70", "0.6", 12e9, 70), ("30m 8.4GHz k58", 30, 8.4e9, 58), ("1.2m 2.2GHz k75", "1.2", 2.2e9, 75)):
    show("halfPowerBeamwidthDeg " + tag, mpf(k) * (C / mpf(f)) / mpf(d))

print("# antenna: S.672-4 Annex 1 eq (1), G = Gm - 3 (psi/psi_b)^2, psi_b = theta3 / 2")
for tag, gm, th, th3 in (("Gm 45 theta 0.1 theta3 0.5", 45, "0.1", "0.5"), ("Gm 45 theta 0.25 theta3 0.5", 45, "0.25", "0.5"), ("Gm 45 theta 0.5 theta3 0.5", 45, "0.5", "0.5"), ("Gm 38.2 theta 0.6 theta3 0.5", "38.2", "0.6", "0.5"), ("Gm 30 theta 1.2 theta3 2", 30, "1.2", 2)):
    psib = mpf(th3) / 2
    show("dishMainLobeGainDbi " + tag, mpf(gm) - 3 * (mpf(th) / psib) ** 2)

print("# polarization: Jones vectors, antenna ellipse of linear axial ratio r vs an ideal circular wave of the same / opposite hand")
def eff(r, opposite):
    r = mpf(r)
    wave = (mpc(1, 0), mpc(0, -1))  # ideal circular, normalised below
    nw = sqrt(2)
    ant = (mpc(1, 0), mpc(0, 1 / r) if opposite else mpc(0, -1 / r))
    na = sqrt(1 + 1 / (r * r))
    # Hermitian inner product of unit Jones vectors
    ip = (ant[0].conjugate() * wave[0] + ant[1].conjugate() * wave[1]) / (na * nw)
    return abs(ip) ** 2
for ar_db in (0.5, 1, 3, 6, 10, 20):
    r = 10 ** (mpf(ar_db) / 20)
    show(f"axialRatio {ar_db} dB linear", r)
    show(f"matched efficiency AR {ar_db} dB", eff(r, False))
    show(f"opposite efficiency AR {ar_db} dB", eff(r, True))
    show(f"matched loss dB AR {ar_db} dB", -db10(eff(r, False)))
    show(f"opposite loss dB AR {ar_db} dB", -db10(eff(r, True)))
# linear-to-linear: unit Jones vectors at skew angle, power transfer |p1^H p2|^2
for skew in (0, 10, 30, 45, 60, 80):
    a = mpf(skew) * pi / 180
    ip = cos(a) * 1 + sin(a) * 0
    show(f"linear loss dB skew {skew}", -db10(ip * ip))

print("# spectrum analyzer")
# 1. Gaussian RBW ENBW: integral of exp(-4 ln2 f^2 / RBW^2) over all f for RBW = 10 kHz
rbw = mpf(10000)
enbw = quad(lambda f: exp(-4 * log(2) * f * f / (rbw * rbw)), [-inf, 0, inf])
show("Gaussian ENBW at RBW 10 kHz (Hz)", enbw)
show("Gaussian ENBW at RBW 3 kHz (Hz)", enbw * 3 / 10)
# 2. std of 10 log10 X for X ~ Exp(1): variance of ln X is psi'(1) = zeta(2) = pi^2/6 (DLMF 5.15.1, 25.6.1)
mean_ln = quad(lambda x: log(x) * exp(-x), [0, 1, inf])
var_ln = quad(lambda x: (log(x) - mean_ln) ** 2 * exp(-x), [0, 1, inf])
show("mean ln X", mean_ln)
show("var ln X", var_ln)
k10 = 10 / log(10)
show("std dB of one log-detected exponential power", k10 * sqrt(var_ln))
show("std dB for N = 4 independent averages", k10 * sqrt(var_ln) / 2)
show("std dB for N = 100 independent averages", k10 * sqrt(var_ln) / 10)
# 3. peak detector over m bins: E[10 log10 max of m iid Exp(1)] with density m e^-x (1 - e^-x)^(m-1)
for m in (1, 2, 3, 10, "6.5"):
    m = mpf(m)
    v = quad(lambda x: 10 * log10(x) * m * exp(-x) * (1 - exp(-x)) ** (m - 1), [0, 0.01, 1, 10, 60, 200])
    show(f"peak bias dB m = {m}", v)
# 4. Gaussian RBW reading of a rectangular signal: P / W integral over the rectangle of exp(-4 ln2 (f - o)^2 / RBW^2)
def reading(p_db, w, rbw, off):
    w = mpf(w); rbw = mpf(rbw); off = mpf(off)
    if w == 0:
        return mpf(p_db) + db10(exp(-4 * log(2) * off * off / (rbw * rbw)))
    val = quad(lambda f: exp(-4 * log(2) * (f - off) ** 2 / (rbw * rbw)), [-w / 2, w / 2]) / w
    return mpf(p_db) + db10(val)
for tag, args in (
    ("CW offset 0.5 RBW", (-30, 0, 1000, 500)),
    ("CW offset 1 RBW", (-30, 0, 1000, 1000)),
    ("W 0.5 RBW centred", (-20, 500, 1000, 0)),
    ("W 3 RBW centred", (-20, 3000, 1000, 0)),
    ("W 100 RBW centred", (-20, 100000, 1000, 0)),
    ("W 3 RBW offset 1 RBW", (-20, 3000, 1000, 1000)),
    ("W 2 RBW offset 2.5 RBW (one tail)", (-20, 2000, 1000, 2500)),
):
    show("gaussianRbwSignalReadingDbm " + tag, reading(*args))

print("# butterworth: exact analog band-pass, ENBW = integral over f > 0 of |H|^2, Omega = |f^2 - f0^2| / (B f)")
def enbw_bp(n, f0, b):
    f0 = mpf(f0); b = mpf(b)
    f1 = (-b + sqrt(b * b + 4 * f0 * f0)) / 2
    f2 = (b + sqrt(b * b + 4 * f0 * f0)) / 2
    g = lambda f: 1 / (1 + (abs(f * f - f0 * f0) / (b * f)) ** (2 * n))
    pts = sorted({mpf(0), f1 / 2, f1, f0, f2, 2 * f2, 10 * f2})
    return quad(g, pts) + quad(g, [10 * f2, inf])
mp.dps = 30
for n, f0, b in ((1, 1, "0.2"), (2, 1, "0.2"), (4, 1, "0.01"), (4, 1, "0.2"), (4, 1, "1"), (6, 1, "1.6"), (3, 1, "0.5")):
    show(f"ENBW/B  n={n} B/f0={b}", enbw_bp(n, f0, b) / mpf(b))
mp.dps = 40

print("# SciPy 1.15.1: analog Butterworth responses")
import numpy as np  # noqa: E402
from scipy import signal  # noqa: E402

# low-pass n-pole slope: attenuation difference over a decade far in the stop band
for n in (1, 2, 3, 4, 6, 8):
    b, a = signal.butter(n, 1.0, "low", analog=True)
    w, h = signal.freqs(b, a, worN=np.array([1e3, 1e4]))
    att = -20 * np.log10(np.abs(h))
    print(f"lowpass n={n} attenuation(1e3)={att[0]:.12f} attenuation(1e4)={att[1]:.12f} per decade={att[1] - att[0]:.12f}")

# band-pass net transmission = -IL - attenuation; band edges f1, f2 from centre f0 and B
def bp(n, f0, bw, il, freqs_hz):
    f1 = (-bw + np.sqrt(bw * bw + 4 * f0 * f0)) / 2
    f2 = (bw + np.sqrt(bw * bw + 4 * f0 * f0)) / 2
    b, a = signal.butter(n, [2 * np.pi * f1, 2 * np.pi * f2], "bandpass", analog=True)
    w, h = signal.freqs(b, a, worN=2 * np.pi * np.asarray(freqs_hz))
    return -il - (-20 * np.log10(np.abs(h)))
for n, f0, bw, il, fr in (
    (4, 1.5e9, 36e6, 1.5, [1.5e9, 1.5e9 + 18e6, 1.5e9 + 54e6, 1.2e9]),
    (2, 70e6, 14e6, 0.8, [70e6, 77e6, 90e6, 35e6]),
    (6, 10e9, 2e9, 2.0, [10e9, 11e9, 12.5e9, 6e9]),
):
    r = bp(n, f0, bw, il, fr)
    print("bandpassTransmissionDb", n, f0, bw, il, fr, [f"{v:.10f}" for v in r])
