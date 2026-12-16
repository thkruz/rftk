"""Model-validity comparisons for test/p3dish-validity.test.ts (Phase 3, dishPatternGainDbi and dishPointingLossDb).
Writes dish-validity-p3-reference.json. Run: python -I validation/reference/dish-validity-p3.py
Nothing here imports rftk. No measured antenna data is used; the comparisons are between rftk's documented model and
(1) the uniform circular aperture pattern |2 J1(u)/u|^2, u = pi (D/lambda) sin(theta), the textbook Fraunhofer result,
(2) the Gaussian beam 10 log10 exp(-4 ln2 (theta/theta3)^2), (3) ITU-R S.672-4 eq. (1) (read from the PDF),
(4) the sidelobe peaks of the uniform aperture against G1 = 2 + 15 log10(D/lambda) and the S.580 / S.465 envelopes.
All in mpmath, 40 digits."""
import json, os
from mpmath import mp, mpf, besselj, log10, pi, sin, asin, findroot, exp, log, diff, degrees, radians
mp.dps = 40
OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "dish-validity-p3-reference.json")

def unif_rel_db(u):  # gain relative to peak, dB
    u = mpf(u)
    if u == 0: return mpf(0)
    return 20 * log10(abs(2 * besselj(1, u) / u))

u3 = findroot(lambda u: unif_rel_db(u) + 3, 1.6)       # half-power u
x_of_u = lambda u: u / (2 * u3)                         # theta/theta3 in the small-angle limit (u ~ pi (D/lambda) theta)
parab = lambda x: -12 * mpf(x) ** 2
gauss = lambda x: 10 * log10(exp(-4 * log(2) * mpf(x) ** 2))
# agreement ranges: parabola (theta3 = Bessel's own) vs Bessel, in x = theta/theta3
def first_exceed(f, lim):
    x = mpf(0)
    while x < mpf("1.18"):
        x += mpf("0.0005")
        if abs(f(x)) > lim: return float(x - mpf("0.0005"))
    return float(x)
bess_x = lambda x: unif_rel_db(2 * u3 * x)
rng = {str(l): first_exceed(lambda x: parab(x) - bess_x(x), l) for l in (0.05, 0.1, 0.25, 0.5, 1.0)}
grid = [0.05 * i for i in range(0, 24)]
rows = [{"x": x, "bessel": float(bess_x(x)), "parabola": float(parab(x)), "gaussian": float(gauss(x))} for x in grid if x == 0 or bess_x(x) > -60]
# first null and first sidelobe of the uniform aperture
null1 = findroot(lambda u: besselj(1, u), 3.83)
sl1 = findroot(lambda u: diff(lambda v: 2 * besselj(1, v) / v, u), 5.1)
first_sl_db = float(unif_rel_db(sl1))
# true uniform HPBW in units of lambda/D (degrees), small-angle: theta3 = 2 u3 / pi rad
k_uniform_deg = float(degrees(2 * u3 / pi))
# sidelobe peaks of the uniform aperture vs G1 and envelopes, for D/lambda in (50,120,300,1000); gain peak = 20 log10(pi D/lambda) (eta = 1)
def env580(t):
    t = mpf(t)
    return 29 - 25 * log10(t) if t <= 20 else (mpf("-3.5") if t <= 26.3 else (32 - 25 * log10(t) if t < 48 else mpf(-10)))
def env465(t):
    t = mpf(t)
    return 32 - 25 * log10(t) if t < 48 else mpf(-10)
side = []
for r in (50, 120, 300, 1000):
    peak = 20 * log10(pi * r)
    g1 = 2 + 15 * log10(r)
    zeros = [findroot(lambda u: besselj(1, u), z) for z in (3.83, 7.02, 10.17, 13.32, 16.47)]
    peaks = [findroot(lambda u: diff(lambda v: 2 * besselj(1, v) / v, u), z) for z in (5.14, 8.42, 11.62, 14.80, 17.96)]
    for n, u in enumerate(peaks, 1):
        t = degrees(asin(u / (pi * r)))
        g = peak + unif_rel_db(u)
        side.append({"dOverLambda": r, "n": n, "thetaDeg": float(t), "uniformDbi": float(g), "g1Dbi": float(g1), "s580Dbi": float(env580(t)), "s465Dbi": float(env465(t)),
                     "s580Defined": bool(t >= max(1, 100 / mpf(r)))})
# S.672-4 eq (1) equivalence samples: psi_b = theta3/2
s672 = [{"x": x, "s672": float(-3 * (mpf(x) / mpf("0.5")) ** 2), "rftk12": float(parab(x))} for x in (0.1, 0.25, 0.5, 1.0, 1.29)]
# pointing loss: ratio of Bessel-true loss (own theta3) to 12 x^2 at pointing errors of 0.05..0.5 theta3
pl = [{"x": x, "uniformLossDb": float(-bess_x(x)), "parabolaLossDb": float(-parab(x)), "gaussianLossDb": float(-gauss(x))} for x in (0.05, 0.1, 0.2, 0.3, 0.5, 0.75, 1.0)]
json.dump({"u3": float(u3), "kUniformDeg": k_uniform_deg, "agreementXMax": rng, "rows": rows, "firstNullX": float(null1 / (2 * u3)), "firstSidelobeDb": first_sl_db,
           "firstSidelobeX": float(sl1 / (2 * u3)), "sidelobes": side, "s672": s672, "pointing": pl, "gaussianCoeff": float(40 * log10(2) * log(10) / log(10) * 0 + 4 * log(2) * 10 * log10(exp(1)))}, open(OUT, "w"), indent=1)
print(rng, k_uniform_deg, first_sl_db, float(null1/(2*u3)), float(sl1/(2*u3)))
for s in side:
    if s["n"] <= 2: print(s)
for p in pl: print(p)
