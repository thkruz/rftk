"""Independent references for test/p2modem-adc.test.ts. Writes modem-adc-p2-reference.json.

Run (pinned environment: validation/requirements.txt, mpmath 1.3.0):
    python -I validation/reference/modem-adc-p2.py

Derivations: docs/validation/modem-notes.md section 4.
  sqnr:     SNR = 20 log10(2^N sqrt(3/2)), uniform quantisation noise VQ^2/12 against a full-scale sine (A = 2^N VQ / 2).
  inband:   white quantisation noise over fs/2, so the share inside Rs is Rs / (fs/2).
  clipping: x ~ N(0, 1) clipped at +-g. The signal-to-distortion ratio is computed by direct quadrature of
            a = E[x y], Py = E[y^2], d = Py - a^2, SDR = a^2 / d (Bussgang decomposition, derived in the notes);
            rftk is not used. 120 digits (d down to 1e-44). Level -25 dBFS uses mpmath closed forms at 400 digits, asserted equal to the quadrature at -10 dBFS.
  combine:  1/SNR_eff = sum 1/SNR_i in linear power.
"""
import json
import os

from mpmath import mp, mpf, quad, exp, sqrt, pi, log10, inf

OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "modem-adc-p2-reference.json")


def sf(x):
    return float(x)


mp.dps = 60
sqnr = [{"bits": n, "sqnrDb": sf(20 * log10(mpf(2) ** n * sqrt(mpf(3) / 2)))} for n in list(range(1, 33))]
inband = []
for lvl, n, rs, fs in [(-3, 8, 1e6, 100e6), (-10, 12, 27.5e6, 250e6), (0, 10, 5e6, 20e6), (-20.5, 14, 2e5, 1e6), (-6, 16, 50e6, 100e6), (-1, 6, 1e3, 1e9)]:
    v = mpf(lvl) + 20 * log10(mpf(2) ** n * sqrt(mpf(3) / 2)) + 10 * log10(mpf(fs) / 2 / mpf(rs))
    inband.append({"carrierLevelDbfs": lvl, "bits": n, "symbolRateHz": rs, "sampleRateHz": fs, "snrDb": sf(v)})

mp.dps = 120
phi = lambda x: exp(-x * x / 2) / sqrt(2 * pi)


def sdr_quad(lvl):
    g = sqrt(2 * mpf(10) ** (-mpf(lvl) / 10))
    a = 2 * (quad(lambda x: x * x * phi(x), [0, g]) + g * quad(lambda x: x * phi(x), [g, inf]))
    py = 2 * (quad(lambda x: x * x * phi(x), [0, g]) + g * g * quad(phi, [g, inf]))
    return g, a * a / (py - a * a)


clipping = []
for lvl in [3, 0, -3, -6, -10, -15, -20]:
    g, sdr = sdr_quad(lvl)
    clipping.append({"compositeLevelDbfs": lvl, "g": sf(g), "sdr": sf(sdr), "log10Sdr": sf(log10(sdr))})

# Deep drive (g = 25 at -25 dBFS, distortion about 1e-137): the quadrature loses its tail to the cancellation, so the
# closed forms in mpmath at 400 digits are used, after checking at -10 dBFS that they equal the quadrature.
from mpmath import erfc as merfc

mp.dps = 400


def sdr_closed(lvl):
    g = sqrt(2 * mpf(10) ** (-mpf(lvl) / 10))
    tail = merfc(g / sqrt(2))
    a = 1 - tail
    return a * a / (a - g * sqrt(2 / pi) * exp(-g * g / 2) + g * g * tail - a * a)


mp.dps = 120
g10, q10 = sdr_quad(-10)
mp.dps = 400
assert abs(sdr_closed(-10) / q10 - 1) < mpf(10) ** -100
clipping.append({"compositeLevelDbfs": -25, "g": sf(sqrt(2 * mpf(10) ** (mpf(25) / 10))), "sdr": sf(sdr_closed(-25)), "log10Sdr": sf(log10(sdr_closed(-25)))})

mp.dps = 1500
deep = {"compositeLevelDbfs": -30, "log10Sdr": sf(log10(sdr_closed(-30)))}
mp.dps = 60
comb = []
for terms in [[10], [10, 10], [20, 30, 40], [3, 3, 3, 3], [-3, 0], [100, 10], [25.5, 31.25, 17.75, 60]]:
    v = -10 * log10(sum(mpf(10) ** (-mpf(t) / 10) for t in terms))
    comb.append({"termsDb": terms, "combinedDb": sf(v)})
pen = []
for es, dist in [(10, [20]), (10, [10]), (15, [30, 25, 40]), (-2, [5]), (20, [20, 20]), (12.5, [60]), (8, [])]:
    c = -10 * log10(sum(mpf(10) ** (-mpf(t) / 10) for t in [es] + dist))
    pen.append({"esN0Db": es, "distortionDb": dist, "penaltyDb": sf(mpf(es) - c)})

with open(OUT, "w", encoding="utf-8") as fh:
    json.dump({"sqnr": sqnr, "inband": inband, "clipping": clipping, "deep": deep, "combine": comb, "penalty": pen}, fh, indent=1, sort_keys=True)
    fh.write("\n")
print("wrote", OUT)
