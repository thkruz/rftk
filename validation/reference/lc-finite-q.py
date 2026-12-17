"""Independent reference for test/lc-finite-q.test.ts. Writes lc-finite-q-reference.json next to this file.

Run: python -I validation/reference/lc-finite-q.py        (mpmath only, 40 digits)

Nothing here imports or calls rftk. Written from the source texts, not from the implementation.

Published (Robertson, "Simple Discrete-Time Modeling of Lossy LC Filters", DSPRelated 2023-04-19, eqs 1 to 5, 7, and the
example): C = Cnorm / (2 pi fc Rs), L = Lnorm Rs / (2 pi fc); R_series = 2 pi fc L / QL (constant over frequency, Q defined
at fc); capacitor admittance Y = j w C + G, inductor impedance Z = j w L + R_series. Steer, Microwave and RF Design III:
Networks, section 5.2.2: Q = w L / R for an inductor and Q = w C / G for a capacitor.
Published example values: fc = 20 MHz, Rs = RL = 50 ohm, QL = 30 at fc, ideal capacitors, fifth-order Butterworth,
C1 = 98.4 pF, C3 = 31.8 pF, C5 = 98.4 pF, L2 = 644 nH, L4 = 644 nH, Rseries = 2.70 ohm, insertion loss about 3.8 dB at 20 MHz
(3.01 dB ideal). Butterworth prototype g_k = 2 sin((2k-1) pi / (2n)): 0.618, 1.618, 2, 1.618, 0.618.

Derived: R = w0 L / Q, G = w0 C / Q; |S21|^2 = |2 / (A + B/Z0 + C Z0 + D)|^2 of the ABCD chain between equal terminations.

Printed-value check: each printed value must equal the exact value rounded to its printed digits. A mismatch is recorded as
a suspected publication error; the exact value is never altered to match the print.
"""
import json
import os

from mpmath import mp, mpf, mpc, sin, pi, floor, log10, nstr

mp.dps = 40
OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "lc-finite-q-reference.json")


def prototype(n):
    return [2 * sin((2 * k - 1) * pi / (2 * n)) for k in range(1, n + 1)]


def lowpass(g, first, z0, fc):
    wc = 2 * pi * mpf(fc)
    out = []
    for i, gk in enumerate(g):
        if (i % 2 == 0) == (first == "series"):
            out.append(("series", "inductor", gk * z0 / wc, None))
        else:
            out.append(("shunt", "capacitor", None, gk / (wc * z0)))
    return out


def bandstop(g, first, z0, f0, bw):
    w0, b, z0 = 2 * pi * mpf(f0), 2 * pi * mpf(bw), mpf(z0)
    out = []
    for i, gk in enumerate(g):
        if (i % 2 == 0) == (first == "series"):
            out.append(("series", "parallel", z0 * b * gk / w0**2, 1 / (z0 * gk * b)))
        else:
            out.append(("shunt", "series", z0 / (b * gk), b * gk / (z0 * w0**2)))
    return out


def power(br, z0, f, fref, ql, qc):
    w = 2 * pi * mpf(f)
    w0 = 2 * pi * mpf(fref)
    s = mpc(0, w)
    a, b, c, d = mpc(1), mpc(0), mpc(0), mpc(1)

    def zl(L):
        return s * L + w0 * L / ql  # inductor: jwL + R, R = w0 L / Q

    def yc(C):
        return s * C + (w0 * C / qc if qc is not None else 0)  # capacitor: jwC + G

    for place, kind, L, C in br:
        if kind == "inductor":
            z = zl(L)
        elif kind == "capacitor":
            z = 1 / yc(C)
        elif kind == "parallel":
            z = 1 / (yc(C) + 1 / zl(L))
        else:
            z = zl(L) + 1 / yc(C)
        if place == "series":
            b, d = a * z + b, c * z + d
        else:
            y = 1 / z
            a, c = a + b * y, c + d * y
    t = 2 / (a + b / z0 + c * z0 + d)
    return abs(t) ** 2


def rnd(x, unit):
    return floor(x / unit + mpf(1) / 2) * unit


# Robertson example, printed values (SI), last printed digit, name, exact value.
fc, rs, QL = mpf(20e6), mpf(50), mpf(30)
g5 = prototype(5)
ex = lowpass(g5, "shunt", rs, fc)
wc = 2 * pi * fc
Rser = wc * ex[1][2] / QL
exact = {"C1": g5[0] / (wc * rs), "C3": g5[2] / (wc * rs), "C5": g5[4] / (wc * rs),
         "L2": g5[1] * rs / wc, "L4": g5[3] * rs / wc, "Rseries": Rser}
spec = [
    ("C1", mpf("98.4e-12"), mpf("1e-13"), "98.4 pF"),
    ("C3", mpf("31.8e-12"), mpf("1e-13"), "31.8 pF"),
    ("C5", mpf("98.4e-12"), mpf("1e-13"), "98.4 pF"),
    ("L2", mpf("644e-9"), mpf("1e-9"), "644 nH"),
    ("L4", mpf("644e-9"), mpf("1e-9"), "644 nH"),
    ("Rseries", mpf("2.70"), mpf("0.01"), "2.70 ohm"),
]
printed = []
for name, pv, unit, text in spec:
    ev = exact[name]
    r = rnd(ev, unit)
    printed.append({"name": name, "printedText": text, "printed": nstr(pv, 6), "lastDigit": nstr(unit, 3),
                    "exact": nstr(ev, 30), "roundedExact": nstr(r, 12), "passes": bool(abs(r - pv) < unit / 1000),
                    "ratioPrintedToExact": nstr(pv / ev, 8)})
il_lossy = -10 * log10(power(ex, rs, 20e6, 20e6, QL, None))
il_ideal = -10 * log10(power(ex, rs, 20e6, 20e6, mpf("1e30"), None))
il = {"lossyDb": nstr(il_lossy, 20), "idealDb": nstr(il_ideal, 20), "printedLossyDb": "about 3.8", "printedIdealDb": "3.01",
      "lossyRoundsToPrinted": bool(abs(rnd(il_lossy, mpf("0.1")) - mpf("3.8")) < mpf("1e-9")),
      "idealRoundsToPrinted": bool(abs(rnd(il_ideal, mpf("0.01")) - mpf("3.01")) < mpf("1e-9"))}

cases = []
inf = None
specs = [
    # name, topology, order, first, z0, f (cutoff or centre), bw, fref, QL, QC
    ("robertson-5-ql30", "lowpass", 5, "shunt", 50, 20e6, None, 20e6, 30, None),
    ("robertson-5-ql30-fref-offset", "lowpass", 5, "shunt", 50, 20e6, None, 10e6, 30, None),
    ("lowpass-4-both-q-shunt-first", "lowpass", 4, "shunt", 75, 100e6, None, 100e6, 50, 200),
    ("lowpass-3-low-q", "lowpass", 3, "series", 50, 1e6, None, 1.5e6, 8, 12),
    ("lowpass-1-qc-only", "lowpass", 1, "shunt", 50, 5e6, None, 5e6, 1e30, 40),
    ("bandstop-4-ex86-q80", "bandstop", 4, "series", 50, 900e6, 5e6, 900e6, 80, 400),
    ("bandstop-3-q25-fref-offset", "bandstop", 3, "shunt", 50, 400e6, 20e6, 300e6, 25, 25),
]
for name, topo, n, first, z0, f0, bw, fref, ql, qc in specs:
    g = prototype(n)
    z0m = mpf(z0)
    br = lowpass(g, first, z0m, f0) if topo == "lowpass" else bandstop(g, first, z0m, f0, bw)
    qlm = mpf(ql)
    qcm = None if qc is None else mpf(qc)
    f0m = mpf(f0)
    fs = [f0m * mpf(x) for x in ("0.001", "0.1", "0.5", "0.9", "0.99", "1", "1.01", "1.1", "2", "5")]
    if topo == "bandstop":
        fs += [f0m - mpf(bw) / 2, f0m + mpf(bw) / 2, f0m * (1 - mpf("1e-5"))]
    pts = []
    for f in fs:
        pts.append({"f": nstr(f, 30), "power": nstr(power(br, z0m, f, fref, qlm, qcm), 30)})
    cases.append({"name": name, "topology": topo, "order": n, "firstElement": first, "impedanceOhm": z0, "cornerHz": f0,
                  "bandwidthHz": bw, "referenceHz": fref, "inductorQ": ql, "capacitorQ": qc,
                  "branches": [{"placement": p, "resonator": k, "inductanceH": None if L is None else nstr(L, 30),
                                "capacitanceF": None if C is None else nstr(C, 30)} for p, k, L, C in br],
                  "points": pts})

# Helper checks: R and G from Q
helpers = []
for L, C, q, fr in [(mpf("6.43795268500605e-7"), mpf("98.4e-12"), mpf(30), mpf(20e6)), (mpf("1e-9"), mpf("1e-12"), mpf("123.5"), mpf(2.4e9))]:
    helpers.append({"inductanceH": nstr(L, 20), "capacitanceF": nstr(C, 20), "q": nstr(q, 6), "referenceHz": nstr(fr, 12),
                    "resistanceOhm": nstr(2 * pi * fr * L / q, 30), "conductanceS": nstr(2 * pi * fr * C / q, 30)})

with open(OUT, "w", newline="\n") as fh:
    json.dump({"mpmath": __import__("mpmath").__version__, "printed": printed, "insertionLoss": il, "helpers": helpers, "cases": cases}, fh, indent=1)
print("wrote", OUT)
for p in printed:
    print(p["name"], p["printedText"], p["exact"][:14], p["roundedExact"], p["passes"], p["ratioPrintedToExact"])
print(il)
