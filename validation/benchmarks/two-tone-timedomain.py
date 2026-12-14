"""Time-domain two-tone reference for test/amplifier-twotone-timedomain.test.ts.

Run: python -I validation/benchmarks/two-tone-timedomain.py validation/fixtures/two-tone-timedomain.json

Nothing here imports or calls rftk. The curves are coded from their printed definitions (Rapp, ESA SP-332, 1991,
eq. 11 Saleh AM/AM, eq. 12 Saleh AM/PM, eq. 14 Rapp SSPA) with the parameter conversion in
docs/validation/derivations.md#amplifier-curves (v = 10^(G/20), A0 = sqrt(10^(Psat/10)) sqrt(mW); Saleh aA = v,
bA = (v / (2 A0))^2). Power is the squared complex-envelope amplitude in mW, the paper's convention.

Method (a real time-domain experiment, no Fourier integral over the beat period is used):
  1. Real two-tone input x[n] = a (cos 2 pi f1 n/N + cos 2 pi f2 n/N), a = sqrt(P_total/2) in sqrt(mW).
  2. Instantaneous envelope and phase by the analytic signal (scipy.signal.hilbert): z = x + j H{x}, e = |z|.
  3. The device acts on the instantaneous envelope with no memory: y = Re{ A(e) exp(j Phi(e)) z / e }.
  4. FFT of y. Bins f1, f2 hold the carriers, 2 f1 - f2 and 2 f2 - f1 the third-order products.
     Complex amplitude of a bin is c = 2 X[k] / N and its power is |c|^2 (peak amplitude squared, same convention).

Coherent grid: f1, f2, 2 f1 - f2, 2 f2 - f1 are integer bins of an N-point record, so every spectral line of y
(offsets of odd multiples of (f2 - f1)/2 from the carrier centre) falls exactly on a bin. There is no leakage and no
window. The only error left is aliasing of the envelope spectrum; the script reports the largest change in each
reported number between N = 2^16 and N = 2^18 (convergence column) and the power in the bins nearest Nyquist.

Also recorded (assumption study, "assumption" block): a real passband memoryless cubic y = g x - c x^3, no envelope
model involved, evaluated with the same FFT. Its exact two-tone result is carrier (g a - (9/4) c a^3) and IM3
(3/4) c a^3, which is the envelope result for the AM/AM cubic A(r) = g r - (3/4) c r^3; it is compared with the
Saleh no-AM/PM curve of the same small-signal coefficients (c = (4/3) aA bA) to show the size of the 5th-order
difference, and a harmonic-overlap study shows what happens when the carrier is too close to the beat spacing.
"""

import json
import sys

import numpy as np
from scipy.signal import hilbert

F1_BIN, SPACING = 8000, 16  # f2 = f1 + SPACING, carrier centre = f1 + SPACING/2


def mw(dbm):
    return 10.0 ** (dbm / 10.0)


def curve(kind, gain_db, psat_dbm, smooth=None, am_pm=None):
    """Return (A(e), Phi(e)) for envelope e (sqrt mW), from the printed equations."""
    v = 10.0 ** (gain_db / 20.0)
    a0 = np.sqrt(mw(psat_dbm))
    if kind == "saleh":
        bA = (v / (2.0 * a0)) ** 2
        amp = lambda e: v * e / (1.0 + bA * e * e)
        if am_pm is None:
            return amp, lambda e: np.zeros_like(e)
        aphi, bphi = am_pm[0] * bA, am_pm[1] * bA  # aPhi = alphaPhi bA, bPhi = betaPhi bA (derivations.md)
        return amp, lambda e: aphi * e * e / (1.0 + bphi * e * e)
    p = smooth
    # eq. (14) written as v e / (1 + (v e / A0)^(2p))^(1/(2p)); evaluated in log form so heavy overdrive cannot overflow
    def amp(e):
        q = v * e / a0
        with np.errstate(divide="ignore", over="ignore"):
            out = np.where(q > 1.0, a0 / (1.0 + q ** (-2.0 * p)) ** (1.0 / (2.0 * p)), v * e / (1.0 + np.minimum(q, 1.0) ** (2.0 * p)) ** (1.0 / (2.0 * p)))
        return out

    return amp, lambda e: np.zeros_like(e)


def two_tone(amp, phi, total_dbm, n):
    a = np.sqrt(mw(total_dbm) / 2.0)
    t = np.arange(n) / n
    f1, f2 = F1_BIN, F1_BIN + SPACING
    x = a * (np.cos(2 * np.pi * f1 * t) + np.cos(2 * np.pi * f2 * t))
    z = hilbert(x)
    e = np.abs(z)
    safe = np.where(e > 0, e, 1.0)
    y = np.real(amp(e) * np.exp(1j * phi(e)) * z / safe)
    spec = 2.0 * np.fft.rfft(y) / n
    p = lambda k: float(abs(spec[k]) ** 2)
    c1, c2 = p(f1), p(f2)
    i1, i2 = p(2 * f1 - f2), p(2 * f2 - f1)
    top = float(np.max(np.abs(spec[int(0.45 * n):]) ** 2))
    return c1, c2, i1, i2, top


def db(x):
    return 10.0 * np.log10(x)


def run_case(name, amp, phi, levels, meta):
    rows = []
    for tin in levels:
        res = {}
        for n in (2 ** 16, 2 ** 18):
            res[n] = two_tone(amp, phi, tin, n)
        c1, c2, i1, i2, top = res[2 ** 18]
        carrier = 0.5 * (c1 + c2)
        im3 = 0.5 * (i1 + i2)
        d = res[2 ** 16]
        carrier_s = 0.5 * (d[0] + d[1])
        im3_s = 0.5 * (d[2] + d[3])
        rows.append(
            {
                "totalInputDbm": tin,
                "perToneOutputDbm": float(db(carrier)),
                "im3Dbm": float(db(im3)),
                "carrierToIm3Db": float(db(carrier) - db(im3)),
                "toneAsymmetryDb": float(abs(db(c1) - db(c2))),
                "im3AsymmetryDb": float(abs(db(i1) - db(i2))),
                "gridChangeDb": float(max(abs(db(carrier) - db(carrier_s)), abs(db(im3) - db(im3_s)))),
                "nyquistSideBinDbm": float(db(top)) if top > 0 else None,
            }
        )
    return {"name": name, "model": meta, "rows": rows}


def real_polynomial_cubic(a_amp, g, c, n=2 ** 16):
    """Real passband y = g x - c x^3 on the coherent grid; returns (carrier, im3) powers, harmonics ignored by bin choice."""
    t = np.arange(n) / n
    f1, f2 = F1_BIN, F1_BIN + SPACING
    x = a_amp * (np.cos(2 * np.pi * f1 * t) + np.cos(2 * np.pi * f2 * t))
    y = g * x - c * x ** 3
    s = 2.0 * np.fft.rfft(y) / n
    return 0.5 * (abs(s[f1]) ** 2 + abs(s[f2]) ** 2), 0.5 * (abs(s[2 * f1 - f2]) ** 2 + abs(s[2 * f2 - f1]) ** 2)


def main(path):
    levels = [-50.0, -40.0, -30.0, -20.0, -10.0, -5.0, 0.0, 3.0, 6.0, 8.0, 10.0, 14.0, 20.0]
    cases = []
    g, ps = 30.0, 40.0  # Saleh single-carrier P1dB at 35.885 dBm output, 1 dB compression near 6.9 dBm input
    amp, phi = curve("saleh", g, ps)
    cases.append(run_case("saleh-noampm", amp, phi, levels, {"kind": "saleh", "gainDb": g, "psatDbm": ps}))
    ampm = (np.pi / 3.0, 1.0)
    amp, phi = curve("saleh", g, ps, am_pm=ampm)
    cases.append(run_case("saleh-ampm", amp, phi, levels, {"kind": "saleh", "gainDb": g, "psatDbm": ps, "amPm": {"alphaPhi": ampm[0], "betaPhi": ampm[1]}}))
    for s in (1.0, 2.0, 5.0):
        amp, phi = curve("rapp", g, ps, smooth=s)
        cases.append(run_case(f"rapp-s{s:g}", amp, phi, levels, {"kind": "rapp", "gainDb": g, "psatDbm": ps, "smoothness": s}))

    # Assumption study 1: real passband cubic vs envelope model with cubic AM/AM A = g r - (3/4) c r^3 (exact identity in the narrowband limit)
    study = []
    gv, cc = 10.0, 0.5
    for a_amp in (0.01, 0.05, 0.1, 0.3):
        car, im = real_polynomial_cubic(a_amp, gv, cc)
        env_car = (gv * a_amp - 0.75 * cc * 3.0 * a_amp ** 3) ** 2  # envelope: carrier amp = g a - (3/4) c * 3 a^3 ... see note
        study.append({"toneAmplitude": a_amp, "polyCarrier": float(car), "polyIm3": float(im), "closedFormCarrier": float((gv * a_amp - 2.25 * cc * a_amp ** 3) ** 2), "closedFormIm3": float((0.75 * cc * a_amp ** 3) ** 2)})
    # Assumption study 2: Saleh no-AM/PM (g=1 amplitude small-signal) vs its matched real cubic, C/IM3 at low drive
    v = 10.0 ** (g / 20.0)
    a0 = np.sqrt(mw(ps))
    bA = (v / (2.0 * a0)) ** 2
    c_match = (4.0 / 3.0) * v * bA
    match = []
    for tin in (-50.0, -40.0, -30.0, -20.0):
        a_amp = np.sqrt(mw(tin) / 2.0)
        car, im = real_polynomial_cubic(a_amp, v, c_match)
        match.append({"totalInputDbm": tin, "polyCarrierToIm3Db": float(db(car) - db(im))})
    # Assumption study 3: harmonic overlap. Same Saleh envelope model, but carrier centre moved close to the beat spacing
    # (here the real-signal spectrum folds the envelope's negative-frequency image onto the bins); the grid change flags it.
    overlap = []
    global F1_BIN
    keep = F1_BIN
    amp, phi = curve("saleh", g, ps)
    for f1 in (8000, 200, 60, 24):
        F1_BIN = f1
        c1, c2, i1, i2, _ = two_tone(amp, phi, 6.0, 2 ** 16)
        overlap.append({"f1Bin": f1, "spacingBins": SPACING, "carrierToIm3Db": float(db(0.5 * (c1 + c2)) - db(0.5 * (i1 + i2)))})
    F1_BIN = keep

    doc = {
        "schema": "rftk-two-tone-timedomain/1",
        "generator": "validation/benchmarks/two-tone-timedomain.py",
        "numpy": np.__version__,
        "grid": {"nPrimary": 2 ** 18, "nCheck": 2 ** 16, "f1Bin": F1_BIN, "spacingBins": SPACING, "window": "none (coherent)"},
        "powerConvention": "peak complex amplitude squared, mW (Rapp 1991 eqs 9-10)",
        "cases": cases,
        "assumptionStudy": {"realCubic": study, "salehMatchedCubic": match, "harmonicOverlap": overlap, "cubicGain": gv, "cubicC": cc, "matchedC": float(c_match), "salehGainAmplitude": float(v)},
    }
    with open(path, "w") as fh:
        json.dump(doc, fh, indent=1)
        fh.write("\n")


if __name__ == "__main__":
    main(sys.argv[1])
