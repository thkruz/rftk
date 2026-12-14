"""Independent references for test/refs-antenna.test.ts. Run: python -I validation/benchmarks/antenna-refs.py
Prints JSON pasted as literals into the test. Nothing here uses rftk (mpmath, 40 digits).

1. Ruze efficiency. GBT Memo 302 (Frayer et al., 2019-06-05) eq. (8): eta_a = eta_0 exp[-(4 pi sigma / lambda)^2],
   eta_0 = 0.71 (long-wavelength GBT aperture efficiency). Table 2 (86 GHz): sigma = 235 +/- 15 um, eta_a = 0.347 +/- 0.032.
   rftk's ruzeEfficiency is the exponential factor only (no eta_0); the check is eta_0 * exp(...) against the printed 0.347.
2. Blockage. Uniform aperture field over a circular aperture of radius 1; field zero where blocked; the feed power is
   fixed (the blocked power is not recovered), so the normalising power is the full-aperture power:
   eta = |integral E dA|^2 / (A * integral |E_unblocked|^2 dA) with E_unblocked = 1. The aperture integrals are done
   numerically (annulus in polar coordinates; off-centre disc by ray intersection), not from the closed form.
3. ITU-R F.1245-3 (01/2019) recommends 2.1 and 2.2: the printed piecewise formulas evaluated in mpmath.
"""
import json
from mpmath import mp, mpf, quad, exp, log10, pi, sqrt, asin, cos, sin, acos

mp.dps = 40
C = mpf(299792458)
out = {}

# 1. Ruze / GBT
ruze = []
for f, s in ((86e9, 235e-6), (86e9, 230e-6), (86e9, 0.0), (43e9, 235e-6), (10e9, 235e-6), (115e9, 235e-6)):
    lam = C / mpf(f)
    x = (4 * pi * mpf(s) / lam) ** 2
    e = exp(-x)
    ruze.append({"f": f, "sigma": s, "ruze": str(e), "lossDb": str(-10 * log10(e)), "gbtAperture": str(mpf("0.71") * e)})
out["ruze"] = ruze

# 2. Blockage by numerical aperture integration
def annulus(b):
    b = mpf(b)
    field = quad(lambda th: quad(lambda r: r, [b, 1]), [0, 2 * pi])
    return field ** 2 / (pi * pi)  # A = pi (unit radius), |E|^2 integral over full aperture = pi
def offcentre(cx, rb):
    cx, rb = mpf(cx), mpf(rb)
    def blocked(th):
        d = rb**2 - (cx * sin(th)) ** 2
        if d <= 0:
            return mpf(0)
        r1 = cx * cos(th) - sqrt(d)
        r2 = cx * cos(th) + sqrt(d)
        return (r2**2 - r1**2) / 2
    a = asin(rb / cx)
    pts = [-pi / 2 - 0, -a, 0, a, pi / 2]
    blk = quad(blocked, [-a, 0, a])
    field = pi - blk
    return field ** 2 / (pi * pi), blk / pi
out["blockageAnnulus"] = [{"ratio": r, "efficiency": str(annulus(r)), "areaFraction": str(mpf(r) ** 2)} for r in ("0", "0.1", "0.2", "0.316227766016837933199889354443271853372", "0.5")]
out["blockageOffCentre"] = []
for cx, rb in (("0.5", "0.2"), ("0.6", "0.3")):
    e, af = offcentre(cx, rb)
    out["blockageOffCentre"].append({"cx": cx, "rb": rb, "efficiency": str(e), "areaFraction": str(af)})

# 3. F.1245-3
def f1245(dl, gmax, phi, band="low"):
    dl, gmax, phi = mpf(dl), mpf(gmax), mpf(phi)
    hi = band == "high"
    edge = 120 if hi else 48
    g1 = 2 + 15 * log10(dl)
    phim = 20 / dl * sqrt(gmax - g1)
    if phi < phim:
        return gmax - mpf("2.5e-3") * (dl * phi) ** 2
    if dl > 100:
        phir = mpf("12.02") * dl ** mpf("-0.6")
        if phi < max(phim, phir):
            return g1
        if phi < edge:
            return 29 - 25 * log10(phi)
        return mpf(-23 if hi else -13)
    if phi < edge:
        return 39 - 5 * log10(dl) - 25 * log10(phi)
    return (-13 if hi else -3) - 5 * log10(dl)

cases = [
    # D/lambda > 100, phi_m < phi_r, 1 to 70 GHz
    (300, 57.2, p, "low") for p in (0, 0.1, 0.2, 0.3, 0.5, 2, 10, 47.9, 48, 100, 180)
] + [
    # phi_r < phi_m
    (1000, 67.7, p, "low") for p in (0.05, 0.15, 0.3, 1, 30)
] + [
    (50, 41.7, p, "low") for p in (0, 0.5, 1.2, 2, 20, 48, 90)
] + [
    (100, 47.7, p, "low") for p in (0.5, 0.9, 5, 60)
] + [
    (2000, 73.7, p, "high") for p in (0.1, 0.5, 5, 119.9, 120, 170)
] + [
    (80, 45.7, p, "high") for p in (0.5, 1.5, 10, 119, 120, 150)
]
out["f1245"] = [{"dl": c[0], "gmax": c[1], "phi": c[2], "band": c[3], "g": str(f1245(*c))} for c in cases]
# Note 7: the angle where the main-lobe gain is 3 dB below Gmax, exact and printed approximation 35 lambda / D
out["f1245HalfAngle"] = {"exactTimesDl": str(sqrt(mpf(3) / mpf("2.5e-3"))), "printed": 35}
print(json.dumps(out, indent=1))
