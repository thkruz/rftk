"""Independent 40-digit references for test/fundamentals.test.ts. Run: python -I validation/benchmarks/fundamentals.py"""
from mpmath import mp, mpf, log10, pi
mp.dps = 40
c = mpf(299792458); k = mpf('1.380649e-23')
print('FUND-FSPL-01', 20 * log10(4 * pi * mpf(35786000) * mpf(4e9) / c))
print('NOISE-K-01', 10 * log10(k))
print('NOISE-KTB-01', 10 * log10(k * 290 * 1e6) + 30)
print('NOISE-NF-01', 290 * (10 ** (mpf('0.8') / 10) - 1))
L = 10 ** (mpf(1) / 10); print('NOISE-CASCADE-01', (L - 1) * 290 + 50 * L)
g = 10 ** (mpf(60) / 10); print('NOISE-CASCADE-02', 50 + 1000 / g + 2000 / (g * 10 ** (mpf(-7) / 10)))
print('LINK-COMBINE-01', -10 * log10(10 ** (mpf(-15) / 10) + 10 ** (mpf(-20) / 10)))
print('NOISE-SKY-01', 2.7 * 10 ** (-mpf('0.3')) + 275 * (1 - 10 ** (-mpf('0.3'))))
