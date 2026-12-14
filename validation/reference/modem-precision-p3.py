"""References for test/p3modem-precision.test.ts (Phase 1 modem precision fixes). Writes modem-precision-p3-reference.json.

Run (pinned environment: validation/requirements.txt):
    python -I validation/reference/modem-precision-p3.py

Nothing here imports or calls rftk. Everything is evaluated in mpmath at 50 digits (120 for the QAM rows, whose literal 1 - (1 - Pc)^2 cancels) from the exact double inputs:
- square M-QAM symbol error rate: Pc = 2 (1 - 1/sqrt(M)) Q(sqrt(3 Es/N0 / (M - 1))), SER = 1 - (1 - Pc)^2 (evaluated in 50 digits, so no cancellation).
- raised-cosine and root-raised-cosine impulse (Rs = 1) from the closed forms of docs/validation/modem-notes.md section 6,
  p = sinc(x) cos(pi a x) / (1 - (2 a x)^2), h = [sin(pi x (1 - a)) + 4 a x cos(pi x (1 + a))] / [pi x (1 - (4 a x)^2)],
  at x = x0 +- d, x0 = 1/(2a) or 1/(4a), d = 1e-14 ... 1e-3, x rounded to the nearest double first (the value rftk is given).
  One point per family is cross-checked against the ETSI inverse Fourier transform (independent route) to 1e-30.
"""
import json
import os

from mpmath import mp, mpf, erfc, sqrt as msqrt, sin as msin, cos as mcos, pi as mpi, quad

mp.dps = 120  # the QAM rows keep 1 - (1 - Pc)^2 literally, so they need digits beyond the smallest SER (1e-60)
OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "modem-precision-p3-reference.json")


def q(x):
    return erfc(x / msqrt(2)) / 2


def ser(m, esn0_db):
    esn0 = mpf(10) ** (mpf(esn0_db) / 10)
    pc = 2 * (1 - 1 / msqrt(m)) * q(msqrt(3 * esn0 / (m - 1)))
    return 1 - (1 - pc) ** 2


qam = []
for m in (4, 16, 64, 256):
    rows = []
    for db in (6, 10, 14, 18, 22, 26, 30, 34, 38, 42):
        d = db + {4: 0, 16: 3.0, 64: 6.0, 256: 9.0}[m] * 0  # same dB grid for every M
        v = ser(m, d)
        if v > mpf("1e-60"):
            rows.append({"esN0Db": d, "ser": float(v)})
    qam.append({"m": m, "rows": rows})


mp.dps = 50


def sinc(x):
    return mpf(1) if x == 0 else msin(mpi * x) / (mpi * x)


def rc(x, a):
    x, a = mpf(x), mpf(a)
    return sinc(x) * mcos(mpi * a * x) / (1 - (2 * a * x) ** 2)


def rrc(x, a):  # per sqrt(Rs)
    x, a = mpf(x), mpf(a)
    return (msin(mpi * x * (1 - a)) + 4 * a * x * mcos(mpi * x * (1 + a))) / (mpi * x * (1 - (4 * a * x) ** 2))


def etsi_h(u, a):
    u = abs(mpf(u)); a = mpf(a)
    if u < (1 - a) / 2: return mpf(1)
    if u > (1 + a) / 2: return mpf(0)
    return msqrt(mpf(1) / 2 + mpf(1) / 2 * msin(mpi / 2 * (mpf(1) / 2 - u) / (a / 2)))


def inv_ft(fun, a, t):
    edges = sorted(set([0, (1 - mpf(a)) / 2, (1 + mpf(a)) / 2]))
    return 2 * quad(lambda u: fun(u, a) * mcos(2 * mpi * u * mpf(t)), edges)


DS = [1e-14, 1e-13, 1e-12, 1e-11, 1e-10, 1e-9, 1e-8, 1e-7, 1e-6, 1e-5, 1e-4, 1e-3]
impulse = []
for a in (0.01, 0.05, 0.2, 0.25, 0.35, 0.5, 1.0):
    pts = []
    for fam, x0 in (("rc", 1 / (2 * mpf(a))), ("rrc", 1 / (4 * mpf(a)))):
        bd = (mpf(1) / 4 if fam == "rc" else mpf(1) / 8) / mpf(a)  # |1 - 2 a x| = 1/2 (RC) or |1 - 4 a x| = 1/2 (RRC): the switch point
        for d in DS + [1e-2, 1e-1, float(bd * (1 - mpf("1e-9"))), float(bd * (1 + mpf("1e-9")))]:
            for s in (1, -1):
                x = float(x0 + s * mpf(d))  # nearest double: the input rftk receives
                pts.append({"family": fam, "d": d, "sign": s, "x": x, "value": float(rc(x, a) if fam == "rc" else rrc(x, a))})
        xs = float(x0)  # the double nearest the singularity; evaluated at 50 digits (exactly singular only when x0 is a double)
        try:
            v0 = rc(xs, a) if fam == "rc" else rrc(xs, a)
        except ZeroDivisionError:
            v0 = rc(xs + mpf("1e-30"), a) if fam == "rc" else rrc(xs + mpf("1e-30"), a)  # removable: continuous limit
        pts.append({"family": fam, "d": 0, "sign": 0, "x": xs, "value": float(v0)})
    impulse.append({"rollOff": a, "points": pts})

# cross-check the closed forms against the inverse Fourier transform of the ETSI H(f)
mp.dps = 40
for fam, a, x in (("rc", 0.35, 1 / (2 * 0.35) + 1e-3), ("rrc", 0.35, 1 / (4 * 0.35) + 1e-3), ("rc", 0.2, 2.4), ("rrc", 0.2, 1.1)):
    ift = inv_ft(lambda u, aa: etsi_h(u, aa) ** 2, a, x) if fam == "rc" else inv_ft(etsi_h, a, x)
    cf = rc(x, a) if fam == "rc" else rrc(x, a)
    assert abs(ift - cf) < mpf("1e-30"), (fam, a, x, ift - cf)

with open(OUT, "w") as fh:
    json.dump({"qam": qam, "impulse": impulse}, fh, indent=1)
print("wrote", OUT)
