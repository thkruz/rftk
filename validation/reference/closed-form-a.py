"""Independent references for test/closed-form-a.test.ts. Writes closed-form-a-reference.json.

Run (pinned environment: validation/requirements.txt; mpmath 1.3.0, NumPy 2.2.6, SciPy 1.15.1):
    python -I validation/reference/closed-form-a.py

Every expected value comes from the source text or from a different numerical route, never from rftk:
  cascade     Friis noise factors in mpmath (60 digits); cross-check through noise temperatures Te = T0 (F - 1).
  noiserise   10 log10 of the ratio of noise powers k (T + dT) B / (k T B), mpmath.
  interf      Ti = P / (k B) and dT/T, mpmath, k = 1.380649e-23 (SI 2019 exact).
  flux        P = Phi A_e with A_e = G lambda^2 / (4 pi), G = 1, mpmath, c exact.
  jammer      J/S as J (one-way link, TP 8347 eq. [6]) over S (radar echo, eq. [7]) in linear power with
              lambda^2/(4 pi)^n factors, the frequency chosen freely (it cancels); burn-through range by
              root finding on that link-budget J/S, not by the closed form.
  line        NumPy complex arithmetic: Gamma = (ZL - Z0)/(ZL + Z0); the input impedance by the lossy
              telegrapher's equation with tanh(gamma l) (not through Gamma_in); powers from the phasor
              voltages and currents along the line, 1/2 Re(V I*).
  sumdb       mpmath 60 digits, sum of 10^(x/10).
  rs          scipy.stats.binom.sf and an mpmath exact sum (80 digits); inverse by mpmath bisection.
  sigma       Monte Carlo (fixed seed): complex Gaussian noise of N0 per complex sample against unit-energy symbols.
  ip3         Time-domain simulation of y = x - k x^3 with FFT amplitude extraction (single tone compression,
              two-tone IM3 and small-signal extrapolation), brentq root finding.
  pads        Resistors of T and Pi pads by numerical solution (scipy.optimize.fsolve) of S11 = 0 and |S21| = target
              on the ABCD matrix of the network; coupler through loss by brentq on the unitarity of the 4-port S matrix.
"""

import json
import os

import numpy as np
from mpmath import mp, mpf, log10, pi, sqrt, exp, log, findroot, binomial
from scipy import optimize, stats

mp.dps = 60
OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "closed-form-a-reference.json")
C = mpf(299792458)
K = mpf("1.380649e-23")
T0 = mpf(290)


def f(x):
    return float(x)


def db10(x):
    return 10 * log10(x)


out = {}

# ---- cascade of noise figures (Steer, Modules, section 4.3, Friis's formula)
cascades = [
    [(-3.0, 3.0)],
    [(20.0, 1.0)],
    [(-3.0, 3.0), (20.0, 1.0)],
    [(20.0, 1.0), (-3.0, 3.0)],
    [(-1.0, 1.0), (30.0, 0.5), (-6.0, 6.0), (25.0, 8.0)],
    [(15.0, 2.0), (10.0, 5.0), (-10.0, 10.0), (40.0, 12.0)],
    [(0.0, 0.0), (0.0, 0.0)],
    [(-20.0, 20.0), (-20.0, 20.0)],
    [(60.0, 3.0), (60.0, 3.0), (60.0, 3.0)],
]
out["cascade"] = []
for stages in cascades:
    F = mpf(0)
    G = mpf(1)
    Te = mpf(0)
    for i, (g, nf) in enumerate(stages):
        Fi = mpf(10) ** (mpf(nf) / 10)
        F = Fi if i == 0 else F + (Fi - 1) / G
        Te += T0 * (Fi - 1) / G  # temperature route
        G *= mpf(10) ** (mpf(g) / 10)
    assert abs((1 + Te / T0) - F) < mpf(10) ** -50
    out["cascade"].append({"stages": [list(s) for s in stages], "gainDb": f(db10(G)), "noiseFigureDb": f(db10(F))})

# ---- noise rise (ratio of k T B noise powers at one bandwidth)
out["noiserise"] = []
for base, add in [(100, 0), (100, 100), (290, 29), (50, 1e-3), (500, 4500), (1e-3, 1e-3), (75, 1e6)]:
    r = db10((mpf(base) + mpf(add)) / mpf(base))
    out["noiserise"].append({"baseK": base, "addedK": add, "riseDb": f(r)})
out["noiserise_inverse"] = []
for base, r in [(100, 0), (100, 3), (290, 0.5), (50, 10), (500, 40), (1e-3, 20), (75, 0.0044)]:
    out["noiserise_inverse"].append({"baseK": base, "riseDb": r, "addedK": f(mpf(base) * (mpf(10) ** (mpf(r) / 10) - 1))})

# ---- interference temperature and dT/T
out["interf"] = []
for p, b in [(1e-12, 1e6), (4.00388e-21, 1.0), (1e-15, 36e6), (0.0, 1e3), (1e-9, 1e3)]:
    out["interf"].append({"powerW": p, "bandwidthHz": b, "temperatureK": f(mpf(p) / (K * mpf(b)))})
out["deltaT"] = [
    {"tiK": ti, "tsK": ts, "ratio": f(mpf(ti) / mpf(ts))} for ti, ts in [(0, 100), (6, 100), (29, 290), (1e-3, 55.5), (500, 100)]
]

# ---- flux density and isotropic received power
out["flux"] = []
for fr in (1e6, 1.5e9, 2.2e9, 8.4e9, 12.5e9, 30e9, 100e9):
    lam = C / mpf(fr)
    ae = lam * lam / (4 * pi)
    phi = mpf(-120)  # dBW/m^2
    out["flux"].append(
        {"frequencyHz": fr, "apertureDbM2": f(db10(ae)), "fluxDbwPerM2": -120, "isoPowerDbw": f(phi + db10(ae))}
    )

# ---- jammer to signal: independent link budgets
def js_links(pj_dbw, gj_dbi, pt_dbw, gt_dbi, sigma, rng, freq=mpf("5e9")):
    lam = C / freq
    pj, gj, pt, gt = (mpf(10) ** (mpf(x) / 10) for x in (pj_dbw, gj_dbi, pt_dbw, gt_dbi))
    gr = gt  # the radar receives on the antenna it transmits with
    j = pj * gj * gr * lam**2 / ((4 * pi) ** 2 * rng**2)  # one-way link (TP 8347 eq. [6])
    s = pt * gt * gr * lam**2 * sigma / ((4 * pi) ** 3 * rng**4)  # radar echo (eq. [7])
    return db10(j / s)


jam_cases = [
    # pj dBW, gj dBi, pt dBW, gt dBi, sigma, range m
    (0.0, -5.0, 40.0, 40.0, 9.0, 31000.0),  # TP 8347 section 4-7 example in dBW: 30 dBm = 0 dBW, 70 dBm = 40 dBW
    (10.0, 3.0, 60.0, 35.0, 1.0, 1000.0),
    (20.0, 0.0, 50.0, 30.0, 0.01, 250000.0),
    (-10.0, 6.0, 30.0, 25.0, 100.0, 5000.0),
]
out["jammer"] = []
for pj, gj, pt, gt, sg, r in jam_cases:
    js = js_links(pj, gj, pt, gt, mpf(sg), mpf(r))
    # burn-through for a required J/S by root finding on the link budget (range in log space)
    req = 10.0
    g = lambda lr: js_links(pj, gj, pt, gt, mpf(sg), exp(lr)) - req
    lr = findroot(g, log(mpf(r)))
    out["jammer"].append(
        {
            "jammerPowerDbw": pj,
            "jammerGainDbi": gj,
            "radarPowerDbw": pt,
            "radarGainDbi": gt,
            "rcsM2": sg,
            "rangeM": r,
            "jsDb": f(js),
            "requiredDb": req,
            "burnThroughM": f(exp(lr)),
            "crossoverM": f(exp(findroot(lambda x: js_links(pj, gj, pt, gt, mpf(sg), exp(x)), log(mpf(r))))),
        }
    )

# ---- transmission line: complex Gamma, impedance, lossy line
z0 = 50.0
loads = [(75, 0), (50, 0), (25, 0), (10, 40), (100, -60), (0, 50), (0, -50), (0.0, 0.0), (200, 150), (50, 100), (5, 0.2)]
out["gamma"] = []
for zr, zi in loads:
    zl = complex(zr, zi)
    g = (zl - z0) / (zl + z0)
    out["gamma"].append({"zRe": zr, "zIm": zi, "gRe": g.real, "gIm": g.imag, "mag": abs(g)})

line_cases = [
    # load re, im, matched loss dB, beta l rad
    (75, 0, 0.0, 0.3),
    (75, 0, 1.5, 0.3),
    (10, 40, 3.0, 2.0),
    (200, 150, 0.5, 7.5),
    (50, 0, 6.0, 1.0),
    (0, 0, 2.0, np.pi / 2),
    (30, -20, 10.0, 4.4),
    (1000, 0, 0.25, 12.3),
]
out["line"] = []
for zr, zi, ldb, bl in line_cases:
    zl = complex(zr, zi)
    al = ldb * np.log(10) / 20  # alpha l, Np (one-way matched loss L dB = 20 log10(e) alpha l)
    gam_l = al + 1j * bl  # gamma l
    # lossy telegrapher's equation (section 2.5.3)
    zin = z0 * (zl + z0 * np.tanh(gam_l)) / (z0 + zl * np.tanh(gam_l))
    gin_from_z = (zin - z0) / (zin + z0)
    # phasor solution: total V and I at distance d from the load, d = 0 load, d = l input; load reference V(0) = zl I(0)
    il = 1.0 + 0j
    vl = zl * il
    # V(d) = V_L cosh(gamma d) + Z0 I_L sinh(gamma d); I(d) = I_L cosh(gamma d) + V_L sinh(gamma d)/Z0
    vin = vl * np.cosh(gam_l) + z0 * il * np.sinh(gam_l)
    iin = il * np.cosh(gam_l) + vl * np.sinh(gam_l) / z0
    p_in_net = 0.5 * (vin * np.conj(iin)).real
    p_load = 0.5 * (vl * np.conj(il)).real
    # forward wave power at the input: |V+|^2 / (2 Z0), V+ = (V + Z0 I)/2
    vplus = (vin + z0 * iin) / 2
    p_fwd = abs(vplus) ** 2 / (2 * z0)
    out["line"].append(
        {
            "loadRe": zr,
            "loadIm": zi,
            "lossDb": ldb,
            "betaL": bl,
            "zinRe": zin.real,
            "zinIm": zin.imag,
            "ginRe": gin_from_z.real,
            "ginIm": gin_from_z.imag,
            "ginMag": abs(gin_from_z),
            "gammaLoadMag": abs((zl - z0) / (zl + z0)),
            "forwardW": p_fwd,
            "loadW": p_load,
            "inputNetW": p_in_net,
            "lineLossW": p_in_net - p_load,
            "reflectedW": p_fwd - p_in_net,
        }
    )

# ---- sum of incoherent levels
out["sumdb"] = []
for lv in ([-30.0], [-30.0, -30.0], [0.0, 0.0, 0.0, 0.0], [-100.0, 0.0], [-90.0, -85.0, -80.0, -75.0, -70.0], [1000.0, 1000.0], [10.0, -float("inf"), 10.0], [-300.0, -300.5], [3.0, 3.0, 3.0]):
    s = sum((mpf(0) if x == -float("inf") else mpf(10) ** (mpf(x) / 10)) for x in lv)
    out["sumdb"].append({"levelsDb": [("-Infinity" if x == -float("inf") else x) for x in lv], "totalDb": f(db10(s))})

# ---- Reed-Solomon block failure
mp.dps = 80
rs_cases = [(255, 223, 0.01), (255, 223, 0.05), (255, 223, 1e-3), (255, 223, 1e-4), (255, 239, 0.01), (255, 191, 0.1), (255, 255, 0.001), (255, 254, 0.01), (15, 11, 0.05), (63, 51, 0.02), (31, 25, 1e-6), (1023, 959, 0.03), (255, 223, 0.0625), (255, 223, 1.0), (255, 223, 0.0), (7, 3, 0.5)]
out["rs"] = []
for n, k, p in rs_cases:
    t = (n - k) // 2
    pm = mpf(p)
    exact = sum(binomial(n, j) * pm**j * (1 - pm) ** (n - j) for j in range(t + 1, n + 1))
    sci = stats.binom.sf(t, n, p)
    out["rs"].append({"n": n, "k": k, "t": t, "p": p, "failure": f(exact), "scipy": float(sci)})
    assert abs(float(exact) - float(sci)) <= 1e-9 * max(float(exact), 1e-300) + 1e-300 or float(exact) < 1e-290, (n, k, p, float(exact), float(sci))
out["rs_inverse"] = []
for n, k, target in [(255, 223, 1e-3), (255, 223, 1e-9), (255, 223, 0.5), (255, 239, 1e-6), (255, 253, 1e-3), (255, 255, 1e-3), (15, 11, 0.1), (1023, 959, 1e-12)]:
    t = (n - k) // 2
    tgt = mpf(target)

    def tail(lp):
        pm = exp(lp)
        return sum(binomial(n, j) * pm**j * (1 - pm) ** (n - j) for j in range(t + 1, n + 1))

    lo, hi = log(mpf("1e-60")), mpf(0) - mpf("1e-30")
    for _ in range(300):
        mid = (lo + hi) / 2
        if tail(mid) < tgt:
            lo = mid
        else:
            hi = mid
    out["rs_inverse"].append({"n": n, "k": k, "target": target, "p": f(exp((lo + hi) / 2))})

# ---- constellation noise sigma by Monte Carlo
rng = np.random.default_rng(20261216)
N = 4_000_000
out["sigma"] = []
for esn0_db in (-3.0, 0.0, 6.0, 10.0, 13.0, 20.0):
    esn0 = 10 ** (esn0_db / 10)
    es = 1.0  # unit-energy symbols
    n0 = es / esn0
    # white noise of density N0/2 per real dimension: variance N0/2 per axis (Gallager 7.65)
    nz = rng.normal(0.0, np.sqrt(n0 / 2), size=(N, 2))
    measured = float(np.sqrt(np.mean(nz**2)))
    # the standard error of a standard deviation estimated from 2N Gaussian samples is sigma / sqrt(2 * 2N)
    out["sigma"].append({"esN0Db": esn0_db, "esN0": esn0, "monteCarlo": measured, "samples": 2 * N, "sigmaExact": float(sqrt(mpf(1) / (2 * mpf(esn0))))})

# ---- cubic IP3 versus compression by simulation (y = x - k x^3)
kc = 0.1
nfft = 8192
t_s = np.arange(nfft)


def fund_single(a):
    x = a * np.cos(2 * np.pi * 101 * t_s / nfft)
    y = x - kc * x**3
    spec = np.fft.rfft(y) * 2 / nfft
    return abs(spec[101])


def two_tone(a):
    x = a * (np.cos(2 * np.pi * 101 * t_s / nfft) + np.cos(2 * np.pi * 107 * t_s / nfft))
    y = x - kc * x**3
    spec = np.fft.rfft(y) * 2 / nfft
    return abs(spec[101]), abs(spec[2 * 101 - 107])  # fundamental, IM3 at 2 f1 - f2


out["ip3"] = []
a0 = 1e-3
fund0, im0 = two_tone(a0)
a_ip3 = float(np.sqrt((fund0 / a0) / (im0 / a0**3)))  # fundamental slope = IM3 cubic coefficient x A^2
for c in (0.5, 1.0, 3.0):
    target = 10 ** (-c / 20)
    root = optimize.brentq(lambda a: fund_single(a) / (fund_single(a0) / a0 * a) - target, 1e-3, 3.0, xtol=1e-14, rtol=1e-14)
    out["ip3"].append({"compressionDb": c, "inputOffsetDb": 20 * np.log10(a_ip3 / root), "outputOffsetDb": 20 * np.log10(a_ip3 / root) + c})

# ---- pads and coupler by numerical network solution
def abcd_tee(rs, rsh):
    s = np.array([[1, rs], [0, 1]], dtype=complex)
    sh = np.array([[1, 0], [1 / rsh, 1]], dtype=complex)
    return s @ sh @ s


def abcd_pi(rsr, rsh):
    sh = np.array([[1, 0], [1 / rsh, 1]], dtype=complex)
    s = np.array([[1, rsr], [0, 1]], dtype=complex)
    return sh @ s @ sh


def s_params(m, z):
    a, b, c_, d = m[0, 0], m[0, 1], m[1, 0], m[1, 1]
    den = a + b / z + c_ * z + d
    return (a + b / z - c_ * z - d) / den, 2 / den  # S11, S21 (reciprocal symmetric network)


out["pads"] = []
for att in (1.0, 3.0, 6.0, 10.0, 20.0, 30.0):
    for z in (50.0, 75.0):
        target = 10 ** (-att / 20)
        tee = optimize.fsolve(lambda v: [s_params(abcd_tee(v[0], v[1]), z)[0].real, s_params(abcd_tee(v[0], v[1]), z)[1].real - target], [z * 0.1, z * 2], xtol=1e-13)
        pi_ = optimize.fsolve(lambda v: [s_params(abcd_pi(v[0], v[1]), z)[0].real, s_params(abcd_pi(v[0], v[1]), z)[1].real - target], [z * 1, z * 5], xtol=1e-13)
        s11t, s21t = s_params(abcd_tee(*tee), z)
        s11p, s21p = s_params(abcd_pi(*pi_), z)
        assert abs(s11t) < 1e-12 and abs(abs(s21t) - target) < 1e-12 and abs(s11p) < 1e-12 and abs(abs(s21p) - target) < 1e-12
        out["pads"].append({"attDb": att, "zOhm": z, "teeSeries": float(tee[0]), "teeShunt": float(tee[1]), "piSeries": float(pi_[0]), "piShunt": float(pi_[1])})

out["coupler"] = []
for cdb in (3.0, 6.0, 10.0, 20.0, 30.0, 40.0):
    cpl = 10 ** (-cdb / 20)  # |S31|

    def unitarity(t):
        s = np.array(
            [
                [0, t, 1j * cpl, 0],
                [t, 0, 0, 1j * cpl],
                [1j * cpl, 0, 0, t],
                [0, 1j * cpl, t, 0],
            ]
        )
        return np.linalg.norm(s.conj().T @ s - np.eye(4))

    res = optimize.minimize_scalar(unitarity, bounds=(0.0, 1.0), method="bounded", options={"xatol": 1e-14})
    t = res.x
    assert res.fun < 1e-7, (cdb, res.fun)
    out["coupler"].append({"couplingDb": cdb, "throughLossDb": float(-20 * np.log10(t))})

# two-way ideal Wilkinson S-matrix: equal power to both outputs, loss of one output in a lossless split
w = np.array([[0, -1j / np.sqrt(2), -1j / np.sqrt(2)], [-1j / np.sqrt(2), 0, 0], [-1j / np.sqrt(2), 0, 0]])
out["split"] = [{"ways": 2, "lossDb": float(-20 * np.log10(abs(w[1, 0])))}] + [{"ways": n, "lossDb": f(db10(mpf(n)))} for n in (1, 3, 4, 8, 16, 64)]

with open(OUT, "w", encoding="utf-8") as fh:
    json.dump(out, fh, indent=1, sort_keys=True)
    fh.write("\n")
print("wrote", OUT)
