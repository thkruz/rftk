"""Independent references for test/antenna.test.ts. Run: python -I validation/benchmarks/antenna-misc.py
Nothing here uses rftk.
1. F.699-6 recommends 2.1 and 2.2: first side-lobe gain G1 = 2 + 15 log10(D/lambda) dBi.
2. Circular polarization efficiency of an elliptical antenna of axial ratio r (major/minor) receiving an ideal
   circular wave, computed with Jones vectors and a complex inner product (no closed form)."""
from math import log10, sqrt
import cmath

for ratio in (10, 50, 100, 114, 1000):
    print('G1 D/lambda=%d  %.15f dBi' % (ratio, 2 + 15 * log10(ratio)))

def jones_eff(r, same_hand):
    wave = (1 / sqrt(2), 1j / sqrt(2))                 # ideal circular wave, one hand
    n = sqrt(r * r + 1)
    ant = (r / n, (1j if same_hand else -1j) / n)      # ellipse, major axis along x, ratio r : 1
    ip = ant[0].conjugate() * wave[0] + ant[1].conjugate() * wave[1]
    return abs(ip) ** 2

for adb in (0, 1, 3, 6):
    r = 10 ** (adb / 20)
    m = jones_eff(r, True)
    print('AR %d dB r=%.12f matched=%.15f loss=%.15f dB opposite=%.15f' % (adb, r, m, -10 * log10(m), jones_eff(r, False)))
