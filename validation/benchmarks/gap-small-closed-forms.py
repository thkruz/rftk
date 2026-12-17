"""Independent expected values for im3ProductsDbm, dvbS2PlFrameRateHz and impliedSeriesCarrierToNoiseDb
(test/gap-small-closed-forms.test.ts). Run: python -I validation/benchmarks/gap-small-closed-forms.py
Nothing here uses rftk.
1. IM3: a memoryless cubic y = x + c3 x^3 is driven by three tones of different amplitude on integer FFT bins
   (N = 2048); the product at 2 f_i - f_j is read from the FFT amplitude, not from the rftk formula. Tone power is
   P = 10 log10(a^2) + 10 dBm (a = 1 is 10 dBm); only differences matter. Reference equal-tone condition: three tones
   of amplitude 0.5; its C/IM3 is also read from the FFT.
2. DVB-S2: PLFRAME symbols from ETSI EN 302 307-1 V1.4.1 clause 5.5 / Table 11 with exact integers.
3. Implied series C/N: 40-digit mpmath, N = -10 log10(10^(-total/10) - 10^(-known/10))."""
import numpy as np
from fractions import Fraction
import mpmath as mp

# ---- 1. IM3 ----
N = 2048
t = np.arange(N) / N
c3 = -0.002
def tones(amps, bins):
    return sum(a * np.cos(2 * np.pi * b * N / N * t * 1.0) for a, b in zip(amps, bins))
bins = [100, 130, 170]
def amp_at(x, k):
    return 2 * abs(np.fft.rfft(x)[k]) / N
def run(amps):
    x = tones(amps, bins)
    y = x + c3 * x ** 3
    return y
P = lambda a: 10 + 10 * np.log10(a ** 2)
eq = run([0.5, 0.5, 0.5])
fund_eq = amp_at(eq, 100)
im_eq = amp_at(eq, 70)
peq = P(0.5)
cim3 = 20 * np.log10(0.5 / im_eq)  # drive-referred: the formula is the small-signal law, compression is not in it
print('EQ perToneEquivalentDbm=%r carrierToIm3Db=%r' % (float(peq), float(cim3)))
amps = [1.0, 0.5, 0.25]
y = run(amps)
print('AMPS', amps, 'powerDbm', [float(P(a)) for a in amps])
for i in range(3):
    for j in range(3):
        if i == j:
            continue
        k = 2 * bins[i] - bins[j]
        print('PRODUCT i=%d j=%d freqBin=%d powerDbm=%r' % (i, j, k, float(10 + 20 * np.log10(amp_at(y, k)))))
# The test feeds drive-referred powers: the cubic product is exactly 3/4 |c3| a_i^2 a_j of the drive amplitudes,
# which is the law the formula states; output-fundamental compression is outside it.

# ---- 2. DVB-S2 ----
print('PLFRAME (nldpc, bps, pilots) -> symbols')
for nldpc in (64800, 16200):
    for bps in (2, 3, 4, 5):
        S = Fraction(nldpc, bps * 90)
        assert S.denominator == 1
        S = int(S)
        for pil in (False, True):
            pl = 90 * (S + 1) + (36 * ((S - 1) // 16) if pil else 0)
            print('PL', nldpc, bps, pil, pl, 'rate_at_30e6=%r' % (30e6 / pl))

# ---- 3. implied series C/N ----
mp.mp.dps = 40
print('IMPLIED totalDb knownDb -> N')
for total, known in ((10, 12), (10, 20), (10, 10.001), (-3, 0), (7.5, 30), (20, 60), (13.2, 14.9)):
    n = -10 * mp.log10(mp.mpf(10) ** (-mp.mpf(total) / 10) - mp.mpf(10) ** (-mp.mpf(known) / 10))
    print('IMP', total, known, mp.nstr(n, 20))
