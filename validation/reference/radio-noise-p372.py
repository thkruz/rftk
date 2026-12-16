"""Independent reference values for test/radio-noise.test.ts (matrix batch C). Prints values; each is pasted as a literal into the test.

Written from the printed equations, not from rftk (mpmath, 50 digits):
  ITU-R P.372-16 eq. (9), (13), (14), (15) with Table 1 (P.372-18: eqs 9, 15, 16, 17, same Table 1)
  ITU-R P.618-14 eq. (70)
  ITU Handbook on Satellite Communications (FSS) 3rd ed. eqs (22), (23)
  MIT 6.661 Lecture 9: I = 2kT/lambda^2, S = integral I dOmega, kTa = (1/2) S Ae, Ae = G lambda^2/(4 pi)
Run:  python -I validation/reference/radio-noise-p372.py
"""
from mpmath import mp, mpf, log10, pi

mp.dps = 50
T0 = mpf(290)
K = mpf("1.380649e-23")
C = mpf(299792458)


def show(name, v):
    print(f"{name} = {mp.nstr(v, 20)}")


# P.372 eq (13): galactic Fam = 52 - 23 log f
for f in ("0.01", "1", "10", "30", "100"):
    fa = 52 - 23 * log10(mpf(f))
    show(f"galactic Fa f={f} MHz", fa)
    show(f"  Ta from eq 9", T0 * mpf(10) ** (fa / 10))
# eq (9) inverse
show("Fa for Ta = 1154 K", 10 * log10(mpf(1154) / T0))
show("Ta for Fa = -41.9", T0 * mpf(10) ** (mpf("-41.9") / 10))
# eq (14): Tb(fi) = Tb(f0) (fi/f0)^-2.75 + 2.7
show("Tb 1 GHz from 200 K at 408 MHz", 200 * (mpf(1e9) / mpf(408e6)) ** mpf("-2.75") + mpf("2.7"))
show("Tb 5 GHz from 50 K at 408 MHz", 50 * (mpf(5e9) / mpf(408e6)) ** mpf("-2.75") + mpf("2.7"))
show("Tb 150 MHz from 300 K at 408 MHz", 300 * (mpf(150e6) / mpf(408e6)) ** mpf("-2.75") + mpf("2.7"))
# eq (15) + Table 1
cd = {"city": (mpf("76.8"), mpf("27.7")), "residential": (mpf("72.5"), mpf("27.7")),
      "rural": (mpf("67.2"), mpf("27.7")), "quiet-rural": (mpf("53.6"), mpf("28.6"))}
for env, (c, d) in cd.items():
    for f in ("0.3", "1", "10", "100", "250"):
        show(f"manmade {env} f={f}", c - d * log10(mpf(f)))
# P.618-14 eq (70)
for ts in (250, 273.15, 288.15, 300, 1):
    show(f"Tmr Ts={ts}", mpf("37.34") + mpf("0.81") * mpf(ts))
# Handbook (23) with TR removed
for ta, l, tp in ((50, 0.5, 290), (100, 1, 290), (25, 3, 270), (50, 0, 290), (0, 0.1, 290)):
    a = mpf(10) ** (mpf(l) / 10)
    show(f"T at LNA TA={ta} L={l} Tp={tp}", mpf(ta) / a + mpf(tp) * (1 - 1 / a))
# Handbook: 7 K per 0.1 dB
show("0.1 dB feed contribution at 290 K", T0 * (1 - mpf(10) ** (mpf("-0.01"))))
# Handbook (22) discretised
show("regions 0.9*(20)+0.06*(290)+0.02*(3)", mpf("0.9") * 20 + mpf("0.06") * 290 + mpf("0.02") * 3)
# Solar: flux -> Ta, Ta = S Ae/(2k); and via brightness Ta = Tb Omega G/(4 pi)
def ant(sjy, gdbi, f):
    lam = C / mpf(f)
    g = mpf(10) ** (mpf(gdbi) / 10)
    return mpf(sjy) * mpf("1e-26") * g * lam**2 / (4 * pi) / (2 * K)
for sjy, g, f in ((1e6, 40, 10e9), (5e4, 30, 2e9), (1, 0, 1e9), (1e4, 50, 12e9)):
    show(f"Ta S={sjy} Jy G={g} dBi f={f}", ant(sjy, g, f))
# S from Tb: 2 k Tb Omega / lambda^2
def flux(tb, om, f):
    lam = C / mpf(f)
    return 2 * K * mpf(tb) * mpf(om) / lam**2 / mpf("1e-26")
om_sun = pi * (mpf("0.2666") * pi / 180) ** 2  # 0.5333 deg diameter disc, small angle
for tb, om, f in ((1e4, om_sun, 10e9), (210, om_sun, 4e9), (1, 1e-6, 1e9)):
    show(f"S Tb={tb} Omega={mp.nstr(om,8)} f={f} Jy", flux(tb, om, f))
# cross-check: Ta via flux equals Tb*Omega*G/(4 pi)
tb, om, f, g = 1e4, om_sun, 10e9, 40
show("Ta via flux", ant(flux(tb, om, f), g, f))
show("Ta via Tb Omega G/4pi", mpf(tb) * om * mpf(10) ** (mpf(g) / 10) / (4 * pi))
