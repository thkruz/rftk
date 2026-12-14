"""F.1245-3 applicability thresholds (mpmath 40 digits, from the printed formulas, not from rftk).
Prints, per (D/lambda, Gmax): G1, phi_m, log segment at phi_m, step at phi_m, angle below which the log segment
exceeds Gmax, plateau end and exact half-power angle. Values are typed into test/f1245-applicability.test.ts."""
from mpmath import mp, mpf, log10, sqrt

mp.dps = 40
n = lambda x: mp.nstr(x, 16)
g1 = lambda dl: 2 + 15 * log10(dl)

print("D/lambda <= 100: dl, gmax -> g1, phi_m, log@phi_m, step, exceed-below-angle")
for dl, gm in [(100, 32), (100, 33), (50, g1(mpf(50))), (50, 20 * log10(mpf(50)) + mpf('7.7')),
               (100, 20 * log10(mpf(100)) + mpf('7.7')), (10, g1(mpf(10))), (100, mpf('46.4')), (100, mpf('47.7'))]:
    dl, gm = mpf(dl), mpf(gm)
    d = gm - g1(dl)
    pm = 20 / dl * sqrt(d)
    if pm == 0:
        print(dl, n(gm), n(g1(dl)), "phi_m=0 log@=inf", "exceed<", n(mpf(10) ** ((39 - 5 * log10(dl) - gm) / 25)))
        continue
    lg = 39 - 5 * log10(dl) - 25 * log10(pm)
    print(n(dl), n(gm), "g1", n(g1(dl)), "phi_m", n(pm), "log@", n(lg), "step", n(lg - g1(dl)), "exceed<", n(mpf(10) ** ((39 - 5 * log10(dl) - gm) / 25)))

print("D/lambda > 100: dl, gmax -> g1, phi_m, plateau end, exact half power")
for dl, gm in [(300, g1(mpf(300))), (1000, g1(mpf(1000))), (300, g1(mpf(300)) + 2), (300, g1(mpf(300)) + 3), (300, 20 * log10(mpf(300)) + mpf('7.7'))]:
    dl, gm = mpf(dl), mpf(gm)
    pm = 20 / dl * sqrt(gm - g1(dl))
    pr = mpf('12.02') * dl ** mpf('-0.6')
    print(n(dl), n(gm), "g1", n(g1(dl)), "phi_m", n(pm), "plateau end", n(max(pm, pr)), "half power", n(sqrt(1200) / dl))
