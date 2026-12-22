"""Independent references for test/matrix-e-*.test.ts. Writes matrix-e-reference.json next to this file.

Run (pinned environment: validation/requirements.txt, SciPy 1.15.1, NumPy 2.2.6, mpmath 1.3.0):
    python -I validation/reference/matrix-e.py

Nothing here imports or calls rftk. Each block is written from the source text named in the matching rftk module.

  rbw        Keysight AN 150 chapter 3: H(f) = -3.01 dB x (f / (RBW / 2))^alpha, selectivity (att / 3.01)^(1/alpha); the
             exact 10 log10(2) replaces the printed 3.01 (power ratio one half).
  trace      occupied bandwidth and channel power: cumulative sums with numpy.interp; Gaussian via scipy.stats.norm.
  phase      mpmath 40-digit numerical integration of piecewise power-law L(f); exact Gaussian-phase EVM by quadrature of
             E|exp(j theta) - 1|^2 over a normal density.
  filter     scipy.signal.butter analog band-pass zpk (edges from f0, B), phase from the transfer function, group delay
             from the pole and zero sums tau = sum Re 1/(jw - p) - sum Re 1/(jw - z).
  mixer      line set of a polynomial nonlinearity applied to two tones, found with numpy.fft; and a time-domain I/Q mixer
             simulation for the image rejection ratio.
  fm         ITU Handbook (FSS) 4.1.1: eq. (1), eq. (2), eq. (3), eqs. (5) to (7), written out with numpy.
  xpdr       ITU Handbook (FSS) 2.3.3 and 2.3.4.5 with k and lambda from c = 299792458 m/s.
  doppler    mpmath 50 digits: sqrt((1 - b)/(1 + b)), its square, and mp.diff of the exact shift for the rate.
"""
import json
import os

import mpmath as mp
import numpy as np
from scipy import signal
from scipy.stats import norm

mp.mp.dps = 50
K_B = 1.380649e-23
C = 299792458.0
out = {}

# ---------------------------------------------------------------- rbw
HALF_DB = 10 * np.log10(2.0)
rbw = []
for off, r, a in [(4e3, 3e3, 2.12), (1.5e3, 3e3, 2.12), (1.5e3, 3e3, 2.0), (-12.5e3, 10e3, 2.12), (30e3, 1e3, 2.12), (0.0, 1e3, 2.12)]:
    rbw.append({"offsetHz": off, "rbwHz": r, "alpha": a, "attenuationDb": float(HALF_DB * (2 * abs(off) / r) ** a)})
sel = []
for a, att in [(2.12, 60.0), (2.0, 60.0), (2.12, 40.0), (2.5, 20.0)]:
    sel.append({"alpha": a, "attenuationDb": att, "ratio": float((att / HALF_DB) ** (1 / a))})
sweep = []
for span, r, k, v in [(1e9, 1e5, 2.5, None), (1e6, 3e3, 2.0, None), (1e6, 3e3, 3.0, 300.0), (1e6, 3e3, 2.5, 1e4), (2e9, 1e6, 2.5, 1e6)]:
    st = k * span / (r * v) if (v is not None and v < r) else k * span / r**2
    sweep.append({"spanHz": span, "rbwHz": r, "k": k, "vbwHz": v, "sweepTimeS": float(st)})
out["rbw"] = {"skirt": rbw, "selectivity": sel, "sweep": sweep}

# ---------------------------------------------------------------- trace (OBW, ACPR, noise)
def obw_from_bins(p_lin, df, percent):
    cum = np.concatenate([[0.0], np.cumsum(p_lin)])  # at bin edges 0..N
    total = cum[-1]
    tail = (100.0 - percent) / 200.0 * total
    edges = np.arange(len(cum))
    lo = np.interp(tail, cum, edges)
    hi = np.interp(total - tail, cum, edges)
    return float((hi - lo) * df)

obw = []
# rectangle: 200 bins of 1 kHz, flat -> 99 % bandwidth = 0.99 x 200 kHz
rect = np.full(200, -60.0)
obw.append({"name": "flat 200 bins", "binSpacingHz": 1e3, "binPowersDbm": rect.tolist(), "percent": 99.0,
            "obwHz": obw_from_bins(10 ** (rect / 10), 1e3, 99.0)})
# gaussian: sigma = 1 kHz, bins of 10 Hz over +/- 6 sigma, bin power = exact normal CDF difference
sigma, df = 1000.0, 10.0
edges = np.arange(-6 * sigma, 6 * sigma + df / 2, df)
pbin = np.diff(norm.cdf(edges, scale=sigma))
gdbm = (10 * np.log10(pbin) + 30.0)
g_obw = obw_from_bins(10 ** (gdbm / 10), df, 99.0)
obw.append({"name": "gaussian 10 Hz bins", "binSpacingHz": df, "binPowersDbm": gdbm.tolist(), "percent": 99.0,
            "obwHz": g_obw,
            "continuumHz": float(2 * sigma * norm.ppf(0.995)),
            "continuumHz90": float(2 * sigma * norm.ppf(0.95))})
obw[-1]["obwHz90"] = obw_from_bins(10 ** (gdbm / 10), df, 90.0)
# asymmetric trace: three lines (one bin each) with powers 1, 98, 1 per cent -> exact
tri = np.array([-60.0, -60.0, 10 * np.log10(0.98) - 60.0, -60.0, -60.0])
tri = np.array([10 * np.log10(0.005), 10 * np.log10(0.99), 10 * np.log10(0.005)])
obw.append({"name": "one centre bin 99 percent", "binSpacingHz": 500.0, "binPowersDbm": tri.tolist(), "percent": 99.0,
            "obwHz": obw_from_bins(10 ** (tri / 10), 500.0, 99.0)})
out["obw"] = obw

# ACPR trace: bins every 1 kHz from 0; main channel 100.5 kHz centre 20 kHz wide; adjacent 25 kHz centre 20 kHz wide, bins [lo, hi)
f = np.arange(0, 200) * 1e3
p = np.full(200, -90.0)
p[(f >= 90500 - 10000) & (f < 90500 + 10000)] = -40.0
p[(f >= 120500 - 10000) & (f < 120500 + 10000)] = -55.0
def chan_dbm(p_dbm, center, width, enbw, df):
    sel = (f >= center - width / 2) & (f < center + width / 2)
    return float(10 * np.log10(np.sum(10 ** (p_dbm[sel] / 10)) * df / enbw))
acpr = {"firstBinHz": 0.0, "binSpacingHz": 1e3, "noiseBandwidthHz": 1.1e3, "binPowersDbm": p.tolist(),
        "main": {"centreHz": 90500.0, "bandwidthHz": 20000.0}, "adjacent": {"centreHz": 120500.0, "bandwidthHz": 20000.0}}
acpr["acprDb"] = chan_dbm(p, 120500, 20000, 1.1e3, 1e3) - chan_dbm(p, 90500, 20000, 1.1e3, 1e3)
# lower edge inclusive, upper exclusive: channel [30000, 50000) has exactly 20 bins 30..49 kHz
acpr["edgeCase"] = {"centreHz": 40000.0, "bandwidthHz": 20000.0, "bins": int(np.sum((f >= 30000) & (f < 50000)))}
out["acpr"] = acpr

noise = []
for s, n in [(-80.0, -80.0), (-70.0, -80.0), (-100.0, -85.0), (-60.0, -90.0)]:
    reading = float(10 * np.log10(10 ** (s / 10) + 10 ** (n / 10)))
    noise.append({"signalDbm": s, "noiseDbm": n, "readingDbm": reading})
out["noise"] = noise

# ---------------------------------------------------------------- phase
def lin(db):
    return mp.mpf(10) ** (mp.mpf(db) / 10)

def level_lin(points, fr):
    fr = mp.mpf(fr)
    for (fa, la), (fb, lb) in zip(points[:-1], points[1:]):
        if fa <= fr <= fb:
            s = (mp.mpf(lb) - mp.mpf(la)) / (mp.log10(mp.mpf(fb) / fa))
            return lin(la + s * mp.log10(fr / fa))
    raise ValueError

def integral(points, lo, hi):
    brk = sorted({lo, hi} | {p[0] for p in points if lo < p[0] < hi})
    tot = mp.mpf(0)
    for a, b in zip(brk[:-1], brk[1:]):
        tot += mp.quad(lambda x: level_lin(points, x), [a, b])
    return tot

profiles = {
    "pll": [(10, -60.0), (100, -75.0), (1e3, -95.0), (1e4, -110.0), (1e5, -125.0), (1e6, -140.0), (1e7, -150.0)],
    "flat": [(100, -90.0), (1e5, -90.0)],
    "slope3": [(1e2, -50.0), (1e4, -110.0)],
    "slope1": [(1e2, -80.0), (1e5, -140.0)],
}
pn = []
for name, pts in profiles.items():
    first, last = pts[0][0], pts[-1][0]
    bands = [(first, last), (2 * first, last / 3), (pts[1][0], pts[-2][0]) if len(pts) > 3 else (first * 3, last / 2)]
    for lo, hi in bands:
        v = integral(pts, lo, hi)
        pn.append({"name": name, "points": [{"offsetHz": a, "levelDbcHz": b} for a, b in pts], "lowerHz": lo, "upperHz": hi,
                   "ssbPowerDbc": float(10 * mp.log10(v)), "variance": float(2 * v)})
levels = []
pts = profiles["pll"]
for fr in [10, 33, 100, 400, 1e3, 3e3, 1e4, 7.7e4, 1e5, 5e6, 1e7]:
    levels.append({"offsetHz": fr, "levelDbcHz": float(10 * mp.log10(level_lin(pts, fr)))})
def evm_quad(var):
    var = mp.mpf(var)
    sd = mp.sqrt(var)
    pdf = lambda t: mp.exp(-t * t / (2 * var)) / mp.sqrt(2 * mp.pi * var)
    e_err = mp.quad(lambda t: pdf(t) * (2 - 2 * mp.cos(t)), [-12 * sd, -6 * sd, 0, 6 * sd, 12 * sd])
    e_cos = mp.quad(lambda t: pdf(t) * mp.cos(t), [-12 * sd, -6 * sd, 0, 6 * sd, 12 * sd])
    return mp.sqrt(e_err), e_cos ** 2
evm = []
for var in [1e-6, 1e-3, 0.01, 0.1, 0.5, 1.0, 2.0]:
    e, ret = evm_quad(var)
    evm.append({"variance": var, "evm": float(e), "retention": float(ret), "snrDb": float(-20 * mp.log10(e))})
out["phase"] = {"profiles": pn, "levels": {"points": [{"offsetHz": a, "levelDbcHz": b} for a, b in pts], "values": levels}, "evm": evm}

# ---------------------------------------------------------------- filter
def edges_from(f0, bw):
    s = np.sqrt(bw * bw + 4 * f0 * f0)
    return 2 * f0 * f0 / (bw + s), (bw + s) / 2

bp = []
for n, f0, bw, fr_list in [
    (1, 1.0, 0.1, [0.7, 0.9, 0.95, 1.0, 1.04, 1.1, 1.5]),
    (2, 70e6, 5e6, [60e6, 66e6, 69e6, 70e6, 71.5e6, 75e6, 90e6]),
    (3, 1.0, 0.2, [0.5, 0.8, 0.9, 1.0, 1.1, 1.3, 2.0]),
    (4, 10.7e6, 0.3e6, [10.0e6, 10.55e6, 10.7e6, 10.8e6, 11.5e6]),
    (5, 1.0, 1.5, [0.2, 0.5, 1.0, 1.7, 3.0]),
    (6, 1.0, 0.05, [0.9, 0.97, 1.0, 1.01, 1.03, 1.2]),
]:
    f1, f2 = edges_from(f0, bw)
    z, p, k = signal.butter(n, [2 * np.pi * f1, 2 * np.pi * f2], "bandpass", analog=True, output="zpk")
    for fr in fr_list:
        w = 2 * np.pi * fr
        _, h = signal.freqs_zpk(z, p, k, worN=[w])
        h = h[0]
        jw = 1j * w
        tau = float(np.sum((1 / (jw - p)).real) - np.sum((1 / (jw - z)).real))
        bp.append({"order": n, "centreHz": f0, "bandwidthHz": bw, "frequencyHz": fr,
                   "cos": float(h.real / abs(h)), "sin": float(h.imag / abs(h)), "groupDelayS": tau})
out["filter"] = bp

# ---------------------------------------------------------------- mixer
lo_hz, rf_hz, fs = 61, 47, 4096
t = np.arange(fs) / fs
x = np.cos(2 * np.pi * lo_hz * t) + np.cos(2 * np.pi * rf_hz * t)
lines = {}
for P in (2, 3, 5, 6):
    y = sum(x**p for p in range(1, P + 1))
    spec = np.abs(np.fft.rfft(y)) / fs
    lines[str(P)] = [int(i) for i in np.nonzero(spec > 1e-9)[0] if i > 0]
out["mixerLines"] = {"loHz": lo_hz, "rfHz": rf_hz, "linesByMaxOrder": lines}

def irr_sim(gain_db, phase_rad):
    g = 10 ** (gain_db / 20)
    fl, d, fs2 = 1000.0, 50.0, 16000.0
    n = 16000
    tt = np.arange(n) / fs2
    def out_at_delta(f_in):
        r = np.cos(2 * np.pi * f_in * tt)
        i_arm = r * np.cos(2 * np.pi * fl * tt)
        q_arm = -g * r * np.sin(2 * np.pi * fl * tt + phase_rad)
        z = i_arm + 1j * q_arm
        spec = np.fft.fft(z) / n
        return abs(spec[int(round(d))]) ** 2  # baseband bin at +d Hz
    return float(10 * np.log10(out_at_delta(fl + d) / out_at_delta(fl - d)))

irr = []
for gdb, ph in [(0.5, 0.0), (0.0, np.deg2rad(2.0)), (1.0, np.deg2rad(3.0)), (-0.3, np.deg2rad(-5.0)), (3.0, np.deg2rad(10.0)), (0.1, np.deg2rad(0.5))]:
    irr.append({"gainImbalanceDb": gdb, "phaseErrorRad": float(ph), "irrDb": irr_sim(gdb, ph)})
out["irr"] = irr

# ---------------------------------------------------------------- fm (ITU Handbook FSS 4.1.1.1)
def snr_eq1(cn, brf, ftt, f1, f2, p_db, w_db):
    return cn + 10 * np.log10(3 * ftt**2 * brf / (f2**3 - f1**3)) + p_db + w_db

def snr_eq2(cn, brf, ftt, f1, f2, p_db, w_db):
    fm = (f1 + f2) / 2
    b = f2 - f1
    return cn + 10 * np.log10(ftt**2 / (fm**2 + b**2 / 12) * brf / b) + p_db + w_db

def snr_eq3(cn, brf, ftt, f1, f2, p_db, w_db):
    fm = (f1 + f2) / 2
    b = f2 - f1
    return cn + 20 * np.log10(ftt / fm) + 10 * np.log10(brf / b) + p_db + w_db

fmcases = []
for cn, brf, ftt, f1, f2, p_db, w_db in [
    (15.0, 36e6, 802e3 / 4, 2.2e6, 2.2031e6, 4.0, 2.5),
    (18.0, 25e6, 200e3, 60e3, 108e3, 0.0, 0.0),
    (12.0, 10e6, 109e3, 1.3e6, 1.3031e6, 4.0, 2.5),
    (20.0, 5e6, 50e3, 300.0, 3400.0, 0.0, 0.0),
]:
    fmcases.append({"cnDb": cn, "rfBandwidthHz": brf, "testToneRmsDeviationHz": ftt, "channelLowerHz": f1, "channelUpperHz": f2,
                    "preEmphasisDb": p_db, "weightingDb": w_db, "snrEq1Db": float(snr_eq1(cn, brf, ftt, f1, f2, p_db, w_db)),
                    "snrEq2Db": float(snr_eq2(cn, brf, ftt, f1, f2, p_db, w_db)), "snrEq3Db": float(snr_eq3(cn, brf, ftt, f1, f2, p_db, w_db))})
load = []
for n in [12, 24, 60, 120, 239, 240, 252, 432, 972, 1800]:
    ex = (-15 + 10 * np.log10(n)) if n >= 240 else (-1 + 4 * np.log10(n))
    load.append({"channels": n, "loading": float(10 ** (ex / 20))})
peak = []
for ftt, g_db, n in [(109e3, 13.0, 12), (200e3, 10.0, 432), (50e3, 13.0, 60), (280e3, 10.0, 1800)]:
    ex = (-15 + 10 * np.log10(n)) if n >= 240 else (-1 + 4 * np.log10(n))
    peak.append({"testToneRmsDeviationHz": ftt, "peakToRmsDb": g_db, "channels": n,
                 "peakDeviationHz": float(ftt * 10 ** (g_db / 20) * 10 ** (ex / 20))})
out["fm"] = {"snr": fmcases, "loading": load, "peak": peak,
             "carson": [{"peakDeviationHz": a, "maxModulatingFrequencyHz": b, "bandwidthHz": 2 * (a + b)}
                        for a, b in [(75e3, 15e3), (5e6, 2.2e6), (1.5e6, 3.4e3)]]}

# ---------------------------------------------------------------- transponder (ITU Handbook FSS 2.3.3, 2.3.4.5)
def a_iso_db(f):
    lam = C / f
    return float(10 * np.log10(lam * lam / (4 * np.pi)))

xp = {"aperture": [{"frequencyHz": f, "dbM2": a_iso_db(f)} for f in [6e9, 14e9, 1.5e9, 30e9]]}
cases = []
for pfd, gt, f in [(-78.1, -9.2, 6e9), (-90.0, 5.0, 14e9), (-100.0, -3.0, 30e9)]:
    n0flux = 10 * np.log10(K_B) - a_iso_db(f) - gt
    cases.append({"pfdDbwPerM2": pfd, "gOverTDbPerK": gt, "frequencyHz": f, "noiseFluxDbwM2Hz": float(n0flux),
                  "cn0DbHz": float(pfd - n0flux)})
xp["uplink"] = cases
eq = []
for sat, bo, n in [(-67.1, 11.0, 1), (-67.1, 11.0, 4), (40.0, 3.0, 12), (36.0, 0.0, 2)]:
    eq.append({"saturationLevelDb": sat, "backoffDb": bo, "carriers": n, "levelDb": sat - 10 * np.log10(n) - bo})
xp["equal"] = eq
uneq = []
for sat, bo, others in [(40.0, 3.0, [30.0, 33.0]), (-67.1, 11.0, [-85.0]), (36.0, 5.0, [20.0, 20.0, 25.0])]:
    tot = 10 ** ((sat - bo) / 10)
    uneq.append({"saturationLevelDb": sat, "backoffDb": bo, "otherCarrierLevelsDb": others,
                 "levelDb": float(10 * np.log10(tot - sum(10 ** (o / 10) for o in others)))})
xp["unequal"] = uneq
out["xpdr"] = xp

# ---------------------------------------------------------------- doppler
def mp_shift_one(f, rr):
    b = mp.mpf(rr) / mp.mpf(C)
    return f * (mp.sqrt((1 - b) / (1 + b)) - 1)

def mp_shift_two(f, rr):
    b = mp.mpf(rr) / mp.mpf(C)
    return f * ((1 - b) / (1 + b) - 1)

dop = []
for f, rr in [(2.2e9, 7500.0), (2.2e9, -7500.0), (10e9, 1.0), (8.4e9, 30e3), (1.0e9, -2.99e7), (1.0e9, 2.0e8), (400e6, 0.001)]:
    dop.append({"carrierHz": f, "rangeRateMPerS": rr, "oneWayHz": float(mp_shift_one(mp.mpf(f), rr)),
                "twoWayHz": float(mp_shift_two(mp.mpf(f), rr)), "oneWayFirstOrderHz": -f * rr / C})
rate = []
for f, rr, acc in [(2.2e9, 7500.0, 9.0), (8.4e9, -3e4, 2.0), (1.0e9, 1.0e8, 5.0e5), (400e6, 0.0, 1.0)]:
    def sh(tt, f=f, rr=rr, acc=acc, fun=mp_shift_one):
        return fun(mp.mpf(f), mp.mpf(rr) + mp.mpf(acc) * tt)
    rate.append({"carrierHz": f, "rangeRateMPerS": rr, "rangeAccelerationMPerS2": acc,
                 "oneWayHzPerS": float(mp.diff(lambda tt: sh(tt, fun=mp_shift_one), 0)),
                 "twoWayHzPerS": float(mp.diff(lambda tt: sh(tt, fun=mp_shift_two), 0)),
                 "oneWayFirstOrderHzPerS": -f * acc / C})
out["doppler"] = {"shift": dop, "rate": rate}

here = os.path.dirname(os.path.abspath(__file__))
with open(os.path.join(here, "matrix-e-reference.json"), "w", encoding="utf-8") as fh:
    json.dump(out, fh, indent=1)
    fh.write("\n")
print("wrote matrix-e-reference.json")
