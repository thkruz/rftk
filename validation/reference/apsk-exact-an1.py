"""References for test/apsk-exact-an1.test.ts (exact uncoded SER and BER of APSK constellations).
Writes apsk-exact-an1-reference.json.

Run (pinned environment: validation/requirements.txt):
    python -I validation/reference/apsk-exact-an1.py

Nothing here imports or calls rftk. Method, chosen to differ from the implementation (which integrates vertical slices):
the probability T[i, j] that point i is sent and point j decided is the integral over the direction theta of the ray
leaving p_i of the exact radial Gaussian mass  exp(-t_in^2 / (2 s^2)) - exp(-t_out^2 / (2 s^2))  over the part
[t_in, t_out] of the ray inside the convex decision cell of j (Loyka, Kostina, Gagnon, arXiv:1304.8102, sec. II,
eqs. (4) to (9): integral of the Gaussian over the cell). The angular integral uses scipy.integrate.quad between the
angles of the cell vertices as seen from p_i, where the integrand is smooth. Labels are typed from ETSI EN 302 307-1
V1.4.1 figures 11 and 12 (MSB first). Closed forms: QPSK SER 2Q - Q^2 and Gray BER Q(sqrt(Es/N0)); square 16-QAM
Gray SER 1 - (1 - p)^2, p = 2 (3/4) Q(sqrt(Es/(5 N0))), evaluated with scipy.stats.norm.sf.
"""
import json
import math
import os

import numpy as np
from scipy import integrate
from scipy.stats import norm

L16 = [0b1100, 0b1110, 0b1111, 0b1101, 0b0100, 0b0000, 0b1000, 0b1010, 0b0010, 0b0110, 0b0111, 0b0011, 0b1011,
       0b1001, 0b0001, 0b0101]
L32 = [0b10001, 0b10101, 0b10111, 0b10011,
       0b10000, 0b00000, 0b00001, 0b00101, 0b00100, 0b10100, 0b10110, 0b00110, 0b00111, 0b00011, 0b00010, 0b10010,
       0b11000, 0b01000, 0b11001, 0b01001, 0b01101, 0b11101, 0b01100, 0b11100, 0b11110, 0b01110, 0b11111, 0b01111,
       0b01011, 0b11011, 0b01010, 0b11010]


def rings(spec):
    pts = []
    for n, r, ph in spec:
        for k in range(n):
            a = ph + 2 * math.pi * k / n
            pts.append(r * complex(math.cos(a), math.sin(a)))
    pts = np.array(pts)
    return pts / math.sqrt(np.mean(np.abs(pts) ** 2))


def apsk16(g):
    return rings([(4, 1, math.pi / 4), (12, g, math.pi / 12)])


def apsk32(g1, g2):
    return rings([(4, 1, math.pi / 4), (12, g1, math.pi / 12), (16, g2, 0)])


def cell(pts, j, box=60.0):
    poly = [(-box, -box), (box, -box), (box, box), (-box, box)]
    pj = pts[j]
    for k, pk in enumerate(pts):
        if k == j:
            continue
        a, b = 2 * (pk - pj).real, 2 * (pk - pj).imag
        c = abs(pk) ** 2 - abs(pj) ** 2
        out = []
        for idx in range(len(poly)):
            p, q = poly[idx], poly[(idx + 1) % len(poly)]
            fp, fq = a * p[0] + b * p[1] - c, a * q[0] + b * q[1] - c
            if fp <= 0:
                out.append(p)
            if (fp < 0) != (fq < 0) and fp != 0 and fq != 0:
                t = fp / (fp - fq)
                out.append((p[0] + t * (q[0] - p[0]), p[1] + t * (q[1] - p[1])))
        poly = out
    return poly


def transition(pts, esn0_db):
    g = 10 ** (esn0_db / 10)
    s = math.sqrt(1 / (2 * g))
    m = len(pts)
    T = np.zeros((m, m))
    for j in range(m):
        poly = cell(pts, j)
        hp = []
        for k, pk in enumerate(pts):
            if k != j:
                hp.append((2 * (pk - pts[j]).real, 2 * (pk - pts[j]).imag, abs(pk) ** 2 - abs(pts[j]) ** 2))
        for i in range(m):
            if i == j:
                continue
            p = pts[i]

            def f(th):
                d = complex(math.cos(th), math.sin(th))
                lo, hi = 0.0, math.inf
                for a, b, c in hp:
                    den = a * d.real + b * d.imag
                    num = c - (a * p.real + b * p.imag)
                    if abs(den) < 1e-300:
                        if num < 0:
                            return 0.0
                    elif den > 0:
                        hi = min(hi, num / den)
                    else:
                        lo = max(lo, num / den)
                if hi <= lo:
                    return 0.0
                return math.exp(-lo * lo / (2 * s * s)) - (0.0 if hi == math.inf else math.exp(-hi * hi / (2 * s * s)))

            ang = sorted({math.atan2(v[1] - p.imag, v[0] - p.real) for v in poly})
            ang = [a for a in ang] + [ang[0] + 2 * math.pi]
            tot = 0.0
            for lo_a, hi_a in zip(ang[:-1], ang[1:]):
                if hi_a - lo_a < 1e-15:
                    continue
                tot += integrate.quad(f, lo_a, hi_a, epsabs=1e-16, epsrel=1e-13, limit=200)[0]
            T[i, j] = tot / (2 * math.pi)
    return T


def rates(pts, labels, esn0_db):
    pts = np.asarray(pts) / math.sqrt(np.mean(np.abs(pts) ** 2))
    T = transition(pts, esn0_db)
    m = len(pts)
    b = int(round(math.log2(m)))
    ser = sum(T[i, j] for i in range(m) for j in range(m) if i != j) / m
    ber = sum(T[i, j] * bin(labels[i] ^ labels[j]).count("1") for i in range(m) for j in range(m) if i != j) / (m * b)
    return ser, ber


out = {"apsk": [], "synthetic": None, "qpsk": [], "qam16": []}
for esn0 in (0.0, 6.0, 10.0, 14.0, 18.0):
    for g in (2.57, 3.15):
        s, b = rates(apsk16(g), L16, esn0)
        out["apsk"].append({"family": "16APSK", "ratios": [g], "esn0": esn0, "ser": s, "ber": b})
    for g1, g2 in ((2.84, 5.27), (2.53, 4.30)):
        s, b = rates(apsk32(g1, g2), L32, esn0)
        out["apsk"].append({"family": "32APSK", "ratios": [g1, g2], "esn0": esn0, "ser": s, "ber": b})

# synthetic check from the evidence guide: 4 + 12 points, radii 1/sqrt7 and 3/sqrt7, angles 2 pi (k + 0.5) / n, natural labels
syn = np.array([a * np.exp(1j * 2 * math.pi * (k + 0.5) / n) for a, n in ((1, 4), (3, 12)) for k in range(n)]) / math.sqrt(7)
s, b = rates(syn, list(range(16)), 10.0)
out["synthetic"] = {"esn0": 10.0, "ser": s, "ber": b, "guide_ser": 0.229499943396254, "guide_ber": 0.103595897104374}
assert abs(s - 0.229499943396254) < 1e-12 and abs(b - 0.103595897104374) < 1e-12, (s, b)

for esn0 in (0.0, 5.0, 10.0, 15.0):
    g = 10 ** (esn0 / 10)
    q = norm.sf(math.sqrt(g))
    qpsk = np.array([complex(1, 1), complex(-1, 1), complex(-1, -1), complex(1, -1)])
    gray = [0b00, 0b01, 0b11, 0b10]
    s, b = rates(qpsk, gray, esn0)
    out["qpsk"].append({"esn0": esn0, "ser": s, "ber": b, "ser_closed": 2 * q - q * q, "ber_closed": q})
    pam = [-3, -1, 1, 3]
    q16 = np.array([complex(x, y) for x in pam for y in pam])
    g4 = [0b00, 0b01, 0b11, 0b10]
    lab = [g4[a] * 4 + g4[c] for a in range(4) for c in range(4)]
    s, b = rates(q16, lab, esn0)
    p = 2 * 0.75 * norm.sf(math.sqrt(g / 5))
    out["qam16"].append({"esn0": esn0, "ser": s, "ber": b, "ser_closed": 1 - (1 - p) ** 2})

for r in out["qpsk"]:
    assert abs(r["ser"] / r["ser_closed"] - 1) < 1e-10 and abs(r["ber"] / r["ber_closed"] - 1) < 1e-10, r
for r in out["qam16"]:
    assert abs(r["ser"] / r["ser_closed"] - 1) < 1e-10, r

path = os.path.join(os.path.dirname(os.path.abspath(__file__)), "apsk-exact-an1-reference.json")
with open(path, "w") as fh:
    json.dump(out, fh, indent=1)
print("wrote", path)
