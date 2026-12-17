"""Independent check of the raised-cosine carrier read through a Gaussian RBW; no rftk code.

Reading(o) = P + 10 log10( (1/Rs) * integral RC(f) exp(-4 ln2 (f - o)^2 / RBW^2) df ), with RC the unit-peak raised
cosine of EN 302 307-1 clause 5.6 (integral of RC over f = Rs). mpmath adaptive quadrature at 40 digits, with
breakpoints at the RC corner frequencies; the exponent is split so a far tail keeps its precision.
Run: python validation/benchmarks/rc-gaussian-rbw.py
"""
from mpmath import mp, mpf, quad, exp, log, cos, pi

mp.dps = 40


def reading_dbm(p_dbm, rs, a, rbw, off):
    rs, a, rbw, off = mpf(rs), mpf(a), mpf(rbw), mpf(off)
    inner = (1 - a) * rs / 2
    outer = (1 + a) * rs / 2
    k = 4 * log(2) / rbw**2
    d0 = max(0, abs(off) - outer)  # distance from the offset to the nearest point of the support

    def g(f):  # Gaussian scaled by exp(+k d0^2) so a far tail does not underflow
        return exp(-k * ((f - off) ** 2 - d0**2))

    def rc(f):
        f = abs(f)
        if f <= inner:
            return mpf(1)
        if f >= outer:
            return mpf(0)
        return (1 + cos(pi / (a * rs) * (f - inner))) / 2

    pts = sorted({-outer, -inner, inner, outer, off})
    # refine each segment so quad sees the Gaussian peak
    total = mpf(0)
    for lo, hi in zip(pts[:-1], pts[1:]):
        total += quad(lambda f: rc(f) * g(f), [lo, (lo + hi) / 2, hi])
    return mpf(p_dbm) + 10 * log(total / rs, 10) - 10 * k * d0**2 / log(10)


CASES = [
    ("a 0.35 rbw 100k offset 0", -20, 1e6, 0.35, 1e5, 0),
    ("a 0.35 rbw 1M offset 400k", -20, 1e6, 0.35, 1e6, 4e5),
    ("a 0.2 rbw 200k offset 1M", -20, 1e6, 0.2, 2e5, 1e6),
    ("a 1 rbw 500k offset 300k", -20, 1e6, 1.0, 5e5, 3e5),
    ("a 0.35 rbw 30k offset 600k", -20, 1e6, 0.35, 3e4, 6e5),
    ("a 0.35 rbw 10k offset 2M", -20, 1e6, 0.35, 1e4, 2e6),
    ("a 0.5 rbw 20k offset -700k", -20, 1e6, 0.5, 2e4, -7e5),
    ("a 0.25 rbw 4M offset 1.5M", -10, 1e6, 0.25, 4e6, 1.5e6),
]
for name, p, rs, a, rbw, off in CASES:
    print(f"{name}: {mp.nstr(reading_dbm(p, rs, a, rbw, off), 15)}")
