"""Independent reference values for the Phase 2 link/core/mixer verification tests.

Written from the printed equations (ITU-R P.372-16 section 1.2.1, ITU-R P.525-4 eq. 3,
NAWCWD TP 8347 4th ed.), not from rftk. Uses mpmath at 50 digits.
Run:  python -I validation/benchmarks/link-core-p2.py
Every printed number is pasted as a literal into test/p2-link-core.test.ts.
"""

from mpmath import mp, mpf, log10, pi, sqrt

mp.dps = 50
C = mpf(299792458)
K = mpf("1.380649e-23")
T0 = mpf(290)


def db10(x):
    return 10 * log10(x)


def show(name, v):
    print(f"{name} = {mp.nstr(v, 20)}")


# --- core/fundamentals
for d in (3, 10, 20, -10, 0):
    show(f"power ratio {d} dB", mpf(10) ** (mpf(d) / 10))
    show(f"field ratio {d} dB", mpf(10) ** (mpf(d) / 20))
show("10log10(2)", db10(mpf(2)))
show("20log10(2)", 20 * log10(mpf(2)))
show("20log10(3.16227766)", 20 * log10(mpf("3.1622776601683795")))
show("wattsToDbm(0.001)", db10(mpf("0.001")) + 30)
show("wattsToDbw(100)", db10(mpf(100)))
show("lambda 10 GHz", C / mpf(10) ** 10)
show("lambda 1 Hz", C / 1)
# FSPL, P.525-4 eq (3): 20 log(4 pi d / lambda)
nm = mpf(1852)
show("FSPL 7.5 GHz 100 NM", 20 * log10(4 * pi * 100 * nm * mpf("7.5e9") / C))
show("FSPL 5 GHz 31 km", 20 * log10(4 * pi * 31000 * mpf(5e9) / C))
show("FSPL 7 GHz 31 km", 20 * log10(4 * pi * 31000 * mpf(7e9) / C))
show("FSPL 1 GHz 1 km (eq 4 const check)", 20 * log10(4 * pi * 1000 * mpf(1e9) / C))
show("32.4 + 20log(1000)+20log(1)", mpf("32.4") + 60)
show("FSPL at d = lambda/(4 pi)", mpf(0))
show("FSPL 1 GHz at 1 m (below lambda/4pi)", 20 * log10(4 * pi * 1 * mpf(1e9) / C))
# mismatch from VSWR (TP 8347 section 6-2)
for v in ("1.15", "1.25", "1.5", "1.75", "1.9", "2", "2.5", "3", "3.5", "4", "4.5", "5", "10", "20", "100"):
    g = (mpf(v) - 1) / (mpf(v) + 1)
    print(f"vswr {v}: gamma={mp.nstr(g, 8)} ML={mp.nstr(-db10(1 - g * g), 8)} RL={mp.nstr(-20 * log10(g), 8)}")
g = mpf(1) / 3
show("gamma 100 ohm on 50", g)
show("ML gamma 1/3", -db10(1 - g * g))
show("RL gamma 1/3", -20 * log10(g))
show("reflected power 1/3", g * g)
show("75 on 50: gamma", mpf(25) / 125)
show("75 on 50: ML", -db10(1 - (mpf(25) / 125) ** 2))
# Doppler (non-relativistic, TP 8347 section 2-6)
show("doppler 1 m/s 10 GHz", mpf(1) / C * mpf(10) ** 10)
show("doppler 500 km/h 10 GHz", mpf(500) / mpf("3.6") / C * mpf(10) ** 10)
show("doppler relativistic 7.5 km/s 2 GHz", mpf(2e9) * (sqrt((1 + mpf(7500) / C) / (1 - mpf(7500) / C)) - 1))
show("doppler nonrel 7.5 km/s 2 GHz", mpf(2e9) * mpf(7500) / C)

# --- link/noise
show("kTB 290 K 1 Hz dBW (-204 printed)", db10(K * T0))
show("kTB 290 K 1 MHz dBm (-114 printed)", db10(K * T0 * mpf(1e6)) + 30)
show("kTB 290 K 1 GHz dBm (-84 printed)", db10(K * T0 * mpf(1e9)) + 30)
show("kTB 290 K 1 Hz W (4e-21 printed)", K * T0)
show("kTB 290 K 4 GHz band(96 dB-Hz) dBm (-78 printed)", db10(K * T0 * mpf(10) ** mpf("9.6")) + 30)
show("kTB 100 K 2 MHz W", K * 100 * mpf(2e6))
show("N0 100 K dBW/Hz", db10(K * 100))
show("N0 290 K dBW/Hz", db10(K * T0))
show("N0 2.7 K dBW/Hz", db10(K * mpf("2.7")))
show("k dBW/K/Hz", db10(K))
# P.372 eq (3)/(4): f = 1 + (l-1) T/T0  -> Te = (l-1) T
for ldb, tp in ((1, 290), (0.5, 270), (3, 290), (10, 290)):
    l = mpf(10) ** (mpf(ldb) / 10)
    show(f"passive {ldb} dB at {tp} K", (l - 1) * tp)
# noise figure <-> temperature
for nf in ("0.8", "3.0102999566398120", "1", "10"):
    f = mpf(10) ** (mpf(nf) / 10)
    show(f"NF {nf} dB -> Te", T0 * (f - 1))
for te in (50, 290, 138, 870):
    show(f"Te {te} K -> NF dB", db10(1 + mpf(te) / T0))
# P.372-16 eq (1) cascade (feeder lc at T0, then receiver fr), eq (5)
lc = mpf(10) ** mpf("0.1")  # 1 dB
fr = 1 + mpf(50) / T0
show("eq5 Te = T0 (lc fr - 1), 1 dB feed at T0 then 50 K LNA", T0 * (lc * fr - 1))
lt = mpf(10) ** mpf("0.05")  # 0.5 dB
show("eq5 Te = T0 (lc lt fr - 1), 1 dB + 0.5 dB at T0 then 50 K", T0 * (lc * lt * fr - 1))
# eq (1) with Tc = Tt = T0 and a gain stage: f - 1 = (fc-1) + lc (ft-1) + lc lt (fr-1)
f_lna = 1 + mpf(50) / T0
f_rx = 1 + mpf(400) / T0
g_lna = mpf(10) ** mpf(2)  # 20 dB gain
# direct Friis in noise-factor form: feed (gain 1/lc, F=lc), LNA (G, F), receiver (F)
F1 = lc
F2 = f_lna
F3 = f_rx
G1 = 1 / lc
G2 = g_lna
Ftot = F1 + (F2 - 1) / G1 + (F3 - 1) / (G1 * G2)
show("Friis F form: 1 dB feed, 50 K/20 dB LNA, 400 K rx -> Te", T0 * (Ftot - 1))
show("Friis gain dB", db10(G1 * G2))
# two-stage no loss
F2b = 1 + mpf(120) / T0
Ftot2 = (1 + mpf(30) / T0) + (F2b - 1) / mpf(10) ** mpf("1.5")
show("Friis 30 K/15 dB then 120 K -> Te", T0 * (Ftot2 - 1))
# sky temperature P.618 eq (69)
for a, tm, tb in (("0", 275, "2.7"), ("3", 275, "2.7"), ("30", 275, "2.7"), ("10", 260, "2.7")):
    t = mpf(10) ** (-mpf(a) / 10)
    show(f"sky A={a} Tm={tm}", tm * (1 - t) + mpf(tb) * t)
show("G/T 40 dBi 100 K", 40 - db10(mpf(100)))
show("G/T 30 dBi 290 K", 30 - db10(T0))
show("C/N0 -150 dBW 100 K", -150 - db10(K * 100))
show("C/N0 -120 dBW 290 K", -120 - db10(K * T0))
show("C/N 70 dBHz 36 MHz", 70 - db10(mpf(36e6)))
show("Eb/N0 70 dBHz 2 Mbps", 70 - db10(mpf(2e6)))

# --- mixers
show("LO error 1 ppm 10.6 GHz", mpf("1e-6") * mpf("10.6e9"))
show("LO error -2.5 ppm 12.8 GHz", mpf("-2.5e-6") * mpf("12.8e9"))
