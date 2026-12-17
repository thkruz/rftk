"""References for test/filters-numerics-audit.test.ts: elliptic low-pass response at orders 1 to 30 for 61 ripple and
rejection pairs, at the pass-band edge and nearby frequencies. Writes elliptic-mpmath-reference.json.

Run (pinned environment plus mpmath):
    python -I validation/reference/elliptic-mpmath.py

Nothing here imports or calls rftk. Construction (Orfanidis, Lecture Notes on Elliptic Filter Design, 2006; Analog Devices,
Basic Linear Design, ch. 8): eps^2 = 10^(Rp/10) - 1, k1^2 = eps^2 / (10^(Rs/10) - 1), the degree equation
n K'(m) / K(m) = K'(k1^2) / K(k1^2) solved exactly through the nome q = exp(-pi K'(k1^2) / (n K(k1^2))) and
m = (theta2(q) / theta3(q))^4, zeros z_j = 1 / (sqrt(m) sn(j K / n | m)), poles from sn, cn, dn at j K / n (parameter m) and at
v0 = K(m) F(atan(1 / eps) | 1 - k1^2) / (n K(k1^2)) (parameter 1 - m), all in 60-digit mpmath arithmetic with mpmath's own
Jacobi functions. The response at w is then evaluated as the product form
    |H|^2 = gain^2 prod (z^2 - w^2)^2 / prod ((w - Im p)^2 + (Re p)^2),   delay = sum -Re p / ((w - Im p)^2 + (Re p)^2),
    phase = -sum atan2(w - Im p, -Re p) + sum (pi / 2)(sign(w - z) + sign(w + z)),
with gain = prod |p| / prod z^2 (divided by sqrt(1 + eps^2) for even order). Only pairs whose 1 - m exceeds the binary64 unit
roundoff (2^-52) are written; rftk rejects the others with RftkDomainError.
"""
import json
import os

import mpmath as mp

mp.mp.dps = 60

RP = [0.01, 0.05, 0.1, 0.25, 0.5, 1, 2, 3, 6, 10, 20]
RS = [3, 20, 40, 60, 80, 100]
WS = [0.9, 0.99, 1.0, 1.01, 1.5, 20]
EPS_RT = mp.mpf(2) ** -52


def design(n, rp, rs):
    rp = mp.mpf(rp)
    rs = mp.mpf(rs)
    eps2 = mp.mpf(10) ** (rp / 10) - 1
    eps = mp.sqrt(eps2)
    k1sq = eps2 / (mp.mpf(10) ** (rs / 10) - 1)
    k1 = mp.ellipk(k1sq)
    k1p = mp.ellipk(1 - k1sq)
    q = mp.e ** (-mp.pi * k1p / (n * k1))
    m = (mp.jtheta(2, 0, q) / mp.jtheta(3, 0, q)) ** 4
    cap_k = mp.ellipk(m)
    v0 = cap_k * mp.ellipf(mp.atan(1 / eps), 1 - k1sq) / (n * k1)
    sp = mp.ellipfun('sn', v0, m=1 - m)
    cp = mp.ellipfun('cn', v0, m=1 - m)
    dp = mp.ellipfun('dn', v0, m=1 - m)
    zeros = []
    poles = []
    for j in range(1 - n % 2, n, 2):
        u = j * cap_k / n
        sn = mp.ellipfun('sn', u, m=m)
        cn = mp.ellipfun('cn', u, m=m)
        dn = mp.ellipfun('dn', u, m=m)
        if j != 0:
            zeros.append(1 / (mp.sqrt(m) * sn))
        dd = 1 - (dn * sp) ** 2
        re = -(cn * dn * sp * cp) / dd
        im = -(sn * dp) / dd
        poles.append((re, im))
        if j != 0:
            poles.append((re, -im))
    gain = mp.mpf(1)
    for re, im in poles:
        gain *= mp.sqrt(re * re + im * im)
    for z in zeros:
        gain /= z * z
    if n % 2 == 0:
        gain /= mp.sqrt(1 + eps2)
    return m, zeros, poles, gain


def response(zeros, poles, gain, w):
    w = mp.mpf(w)
    num = gain ** 2
    for z in zeros:
        num *= (z * z - w * w) ** 2
    den = mp.mpf(1)
    delay = mp.mpf(0)
    phase = mp.mpf(0)
    for re, im in poles:
        x = w - im
        den *= x * x + re * re
        delay += -re / (x * x + re * re)
        phase -= mp.atan2(x, -re)
    for z in zeros:
        phase += mp.pi / 2 * (mp.sign(w - z) + mp.sign(w + z))
    return num / den, phase, delay


def main():
    out = []
    for n in range(1, 31):
        for rp in RP:
            for rs in RS:
                if rs <= rp:
                    continue
                m, zeros, poles, gain = design(n, rp, rs)
                if n > 1 and 1 - m <= EPS_RT:
                    continue
                rows = []
                for w in WS:
                    p, ph, tau = response(zeros, poles, gain, w)
                    rows.append({"w": w, "p": float(p), "ph": float(ph), "tau": float(tau)})
                out.append({"n": n, "rp": rp, "rs": rs, "omm": float(1 - m) if n > 1 else None, "rows": rows})
    path = os.path.join(os.path.dirname(os.path.abspath(__file__)), "elliptic-mpmath-reference.json")
    with open(path, "w") as fh:
        json.dump(out, fh, separators=(",", ":"))
    print(len(out), "designs")


main()
