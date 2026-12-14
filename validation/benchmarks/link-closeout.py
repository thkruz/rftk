"""Independent reference values for the link closeout (six link rows and the polarization XPD row).

Written from the derivations in docs/validation/derivations.md (sections link-noise-sum and polarization-xpd-phase-average),
the ITU-R Handbook on the Mobile-satellite service (2002) page 83 / PDF page 97 (Table 12 and the equations before it) and
JHU APL Technical Digest 20(3) (1999) p. 291 (C/N0 = (Eb/N0) R). Not from rftk. mpmath at 50 digits; numpy only for the
seeded Monte Carlo cross-check.
Run:  python -I validation/benchmarks/link-closeout.py
Every printed number is pasted as a literal into test/link-closeout.test.ts.
"""

from mpmath import mp, mpf, log10, pi, quad, cos, sin, sqrt

mp.dps = 50
K = mpf("1.380649e-23")  # Boltzmann constant, exact SI value (2019 redefinition)
C = mpf(299792458)


def db10(x):
    return 10 * log10(x)


def show(name, v):
    print(f"{name} = {mp.nstr(v, 20)}")


def combine_db(xs):
    return -db10(sum(mpf(10) ** (-mpf(x) / 10) for x in xs))


print("# link-noise-sum: C/(N + sum I), linear powers")
for label, c, n, ints in (
    ("C 1e-12, N 2e-14, I 3e-14 + 5e-14", "1e-12", "2e-14", ("3e-14", "5e-14")),
    ("C 1e-12, N 2e-14, no interference", "1e-12", "2e-14", ()),
    ("C 1e-9, N 1e-12, I 4e-13", "1e-9", "1e-12", ("4e-13",)),
    ("C 3.7e-11, N 1.1e-13, I 2e-13 + 7e-14 + 9e-15", "3.7e-11", "1.1e-13", ("2e-13", "7e-14", "9e-15")),
):
    c_, n_ = mpf(c), mpf(n)
    # reciprocal-sum form: 1 / (1/(C/N) + sum 1/(C/I_k)), the form that has no I-sum inside
    inv = n_ / c_ + sum(mpf(i) / c_ for i in ints)
    ratio = 1 / inv
    show(f"[{label}] C/(N+I)", ratio)
    show(f"[{label}] C/(N+I) dB", db10(ratio))

print("# combine C/N (series), dB")
for xs in ((49.3, 67.0, 54.5), (15, 20), (10, 10), (30, 40, 50), (13.5,), (25, 25, 25, 25), (-3, 6)):
    show(f"combine{xs}", combine_db(xs))
print("# Table 12 (ITU Handbook MSS 2002), no rounding of inputs")
tab_up = combine_db((49.3, 67.0, 54.5))
show("Table 12 combined from printed hop values", tab_up)
show("Table 12 shift bound check: combine + 0.05 on every input", combine_db((49.35, 67.05, 54.55)))
show("Table 12 shift bound check: combine - 0.05 on every input", combine_db((49.25, 66.95, 54.45)))

print("# ebN0Db: Eb/N0 = C/N0 / R")
for cn0, r in ((80, 1e6), (63.2, 9600), (57.5, 2400), (57.5, 24000), (45, 1), (100, 5e7)):
    show(f"cn0 {cn0} dBHz, R {r}", mpf(cn0) - db10(mpf(r)))

print("# one-hop C/N0")
k_db = db10(K)
show("10log10(k)", k_db)
# ITU Handbook Table 12: C/N0th = eirp - L + G/T - 10 log k - M
show("Table 12 uplink 30.0 - 190.3 - 14.0 - 5.0 - 10log k", mpf("30.0") - mpf("190.3") - mpf("5.0") + mpf("-14.0") - k_db)
show("Table 12 downlink -4.5 - 197.6 - 1.0 + 29.0 - 10log k", mpf("-4.5") - mpf("197.6") - mpf("1.0") + mpf("29.0") - k_db)
# printed-inputs arithmetic with k = -228.6 dB, as the handbook arithmetic closes
show("Table 12 uplink with k=-228.6", mpf("30.0") - mpf("190.3") - mpf("5.0") + mpf("-14.0") + mpf("228.6"))
show("Table 12 downlink with k=-228.6", mpf("-4.5") - mpf("197.6") - mpf("1.0") + mpf("29.0") + mpf("228.6"))
# a GEO budget from first principles in linear power: C/N0 = EIRP G/T / (k L), 12 GHz, 38000 km slant range
f, d = mpf("12e9"), mpf("38000e3")
fspl_lin = (4 * pi * d * f / C) ** 2
show("GEO FSPL dB (4 pi d f / c)^2", db10(fspl_lin))
eirp_w = mpf(10) ** (mpf("52") / 10)  # 52 dBW
gt = mpf(10) ** (mpf("17.5") / 10)  # 17.5 dB/K
extra = mpf(10) ** (mpf("2.3") / 10)  # 2.3 dB other losses
cn0_lin = eirp_w * gt / (K * fspl_lin * extra)
show("GEO C/N0 dB-Hz (52 dBW, 17.5 dB/K, 2.3 dB other, linear)", db10(cn0_lin))
show("GEO C/N0 dB-Hz with no other losses", db10(eirp_w * gt / (K * fspl_lin)))

print("# polarization XPD phase average")
for psi_deg, xpd in ((0, 20), (10, 20), (30, 25), (45, 20), (45, 30), (60, 15), (80, 30), (89, 30), (90, 25), (90, 40), (20, 10)):
    psi = mpf(psi_deg) * pi / 180
    s = sqrt(mpf(10) ** (-mpf(xpd) / 10))  # cross-polar field amplitude ratio sqrt(L)
    mean = quad(lambda ph: abs(cos(psi) + s * sin(psi) * mp.expj(ph)) ** 2, [0, 2 * pi]) / (2 * pi)
    best = (cos(psi) + s * sin(psi)) ** 2
    worst = (cos(psi) - s * sin(psi)) ** 2
    show(f"psi {psi_deg} xpd {xpd}: mean loss dB", -db10(mean))
    show(f"psi {psi_deg} xpd {xpd}: coherent best loss dB", -db10(max(best, worst)))
    show(f"psi {psi_deg} xpd {xpd}: coherent worst loss dB", -db10(min(best, worst)) if min(best, worst) > 0 else mpf("inf"))

print("# polarization Monte Carlo over uniform phase (numpy, seeds 1..20, 1e6 draws each)")
import numpy as np

for psi_deg, xpd in ((10, 20), (30, 25), (45, 20), (60, 15), (80, 30), (89, 30)):
    psi = np.deg2rad(psi_deg)
    s = 10 ** (-xpd / 20)
    exact = np.cos(psi) ** 2 + (10 ** (-xpd / 10)) * np.sin(psi) ** 2  # mean of |.|^2 over phase (derivation)
    zs, means = [], []
    for seed in range(1, 21):
        ph = np.random.default_rng(seed).uniform(0, 2 * np.pi, 1_000_000)
        p = np.abs(np.cos(psi) + s * np.sin(psi) * np.exp(1j * ph)) ** 2
        zs.append((p.mean() - exact) / (p.std(ddof=1) / np.sqrt(p.size)))
        means.append(p.mean())
    pooled = float(np.mean(means))
    print(
        f"psi {psi_deg} xpd {xpd}: pooled MC loss {-10 * np.log10(pooled):.6f} dB, analytic {-10 * np.log10(exact):.6f} dB, "
        f"mean z {np.mean(zs):+.2f}, rms z {np.sqrt(np.mean(np.square(zs))):.2f} (20 seeds; expect mean 0, rms 1)"
    )
