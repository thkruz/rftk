"""Independent references for the Rapp P1dB gap at large smoothness s (test/amplifier.test.ts).
Run: python -I validation/benchmarks/amplifier-rapp-large-s.py
Nothing here uses rftk. The gap is the output power of the Rapp curve A(r) = r/(1+r^(2s))^(1/(2s)) (unit Psat,
unity gain) at 1 dB gain compression, in dB below Psat. It is evaluated from the curve definition with enough
digits that 10^(0.1 s) does not overflow, and cross-checked by root-finding on the curve at s = 50 and 200."""
from mpmath import mp, mpf, log10, findroot, power

mp.dps = 4000
db = lambda p: 10 * log10(p)

def gap_definition(s):
    # 1 dB compression: (1 + u^(2s))^(1/s) = 10^0.1 in power  =>  u^(2s) = 10^(0.1 s) - 1; Pout/Psat = u^2 / 10^0.1
    s = mpf(s)
    u2 = (power(10, s / 10) - 1) ** (1 / s)
    return -db(u2 / power(10, mpf(1) / 10))

def gap_rootfound(s):
    s = mpf(s)
    A = lambda r: r / (1 + r ** (2 * s)) ** (1 / (2 * s))
    f = lambda r: db((A(r) / r) ** 2) + 1
    r = findroot(f, mpf('0.98'))
    return -db(A(r) ** 2)

mp.dps = 60
for s in (50, 200):
    assert abs(gap_definition(s) - gap_rootfound(s)) < mpf(10) ** -40, s
mp.dps = 4000
for s in (50, 200, 1000, 3000, 5000, 20000):
    print('RAPP-P1DB-GAP s=%d' % s, mp.nstr(gap_definition(s), 20))
