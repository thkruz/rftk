"""F.1245-3 at Gmax = G1 and just above (mpmath 40 digits, formulas from the Recommendation, not from rftk).
Prints where the printed formulas are undefined, exceed Gmax or jump."""
from mpmath import mp, mpf, log10, sqrt

mp.dps = 40
phi_r = lambda dl: mpf('12.02') * dl ** mpf('-0.6')
g1 = lambda dl: 2 + 15 * log10(dl)


def seg(dl, gmax, phi):
    """printed formula, low range, phi > 0"""
    pm = 20 / dl * sqrt(gmax - g1(dl))
    if phi < pm:
        return gmax - mpf('0.0025') * (dl * phi) ** 2
    if dl > 100:
        return g1(dl) if phi < max(pm, phi_r(dl)) else 29 - 25 * log10(phi)
    return 39 - 5 * log10(dl) - 25 * log10(phi)


print("Gmax = G1: phi_m = 0, main-lobe segment empty")
for dl in [mpf(10), mpf(50), mpf(100)]:
    star = mpf(10) ** ((37 - 20 * log10(dl)) / 25)  # where 39 - 5 log dl - 25 log phi = G1
    print(f"D/lambda={dl}: G1={mp.nstr(g1(dl), 8)} dBi; log segment exceeds Gmax for 0 < phi < {mp.nstr(star, 6)} deg;",
          "values at phi = 0.001, 0.01, 0.1:", [mp.nstr(seg(dl, g1(dl), p), 6) for p in (mpf('0.001'), mpf('0.01'), mpf('0.1'))])
for dl in [mpf(300), mpf(1000)]:
    print(f"D/lambda={dl}: G1={mp.nstr(g1(dl), 8)} dBi flat from 0 to phi_r = {mp.nstr(phi_r(dl), 6)} deg, then 29 - 25 log10(phi); Note 7 half-power angle 35/dl = {mp.nstr(35 / dl, 4)} deg")

print("Gmax = G1 + d, D/lambda <= 100: step at phi_m between the main lobe (-> G1) and the log segment")
for dl in [mpf(50), mpf(100)]:
    for d in [mpf('0.001'), mpf('0.1'), mpf(1), mpf(5), mpf('5.7') + 5 * log10(dl)]:
        gm = g1(dl) + d
        pm = 20 / dl * sqrt(d)
        step = (39 - 5 * log10(dl) - 25 * log10(pm)) - g1(dl)
        print(f"D/lambda={dl} Gmax-G1={mp.nstr(d, 5)} phi_m={mp.nstr(pm, 5)} deg: log segment at phi_m minus main lobe at phi_m = {mp.nstr(step, 5)} dB",
              "(Note 2 default Gmax)" if abs(d - (mpf('5.7') + 5 * log10(dl))) < mpf('1e-9') else "")
dl = mpf(100)
# Gmax - G1 that makes the segments meet at phi_m (continuity): 39 - 5 log dl - 25 log(20/dl sqrt(d)) = G1
f = lambda d: (39 - 5 * log10(dl) - 25 * log10(20 / dl * sqrt(d))) - g1(dl)
from mpmath import findroot
print("D/lambda=100 segments meet when Gmax - G1 =", mp.nstr(findroot(f, 16), 8), "dB (Note 2 default gives", mp.nstr(mpf('5.7') + 5 * log10(dl), 8), ")")
