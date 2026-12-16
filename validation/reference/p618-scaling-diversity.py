"""Independent reference for test/rain-scaling-diversity.test.ts. Writes p618-scaling-diversity-reference.json next to this file.

Run (pinned environment: validation/requirements.txt; mpmath 1.3.0):
    python -I validation/reference/p618-scaling-diversity.py

Nothing here imports or calls rftk. Equations 19 to 26 (section 2.2.1.3) and 27 to 41 (section 2.2.4) of ITU-R P.618-14
are typed from the rendered pages of the Recommendation and evaluated at 40 digits with mpmath. Q^-1 is mpmath.erfinv
(Q(x) = erfc(x / sqrt 2) / 2). The bivariate normal upper-orthant probability of equations 28 and 30 is evaluated by
conditioning, P(X > h, Y > k) = integral_h^inf phi(x) Q((k - rho x) / sqrt(1 - rho^2)) dx, a different route from the
Plackett form used by the implementation.
"""
import json
import os
import random

from mpmath import mp, mpf, sqrt, exp, log, erfc, erfinv, quad, pi, inf

mp.dps = 40
HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, "p618-scaling-diversity-reference.json")
rng = random.Random(6182026)


def Q(x):
    return erfc(mpf(x) / sqrt(2)) / 2


def Qinv(p):
    return sqrt(2) * erfinv(1 - 2 * mpf(p))


def phi(x):
    return exp(-x * x / 2) / sqrt(2 * pi)


def upper_tail(h, k, rho):
    h, k, rho = mpf(h), mpf(k), mpf(rho)
    s = sqrt(1 - rho * rho)
    pts = [h, h + 1, h + 3, h + 6, h + 12, h + 40]
    return quad(lambda x: phi(x) * Q((k - rho * x) / s), pts)


def f(x):
    return float(x)


# Q^-1 over eight decades
invq = []
for e in range(0, 16):
    for m in (1, 3):
        p = mpf(m) * mpf(10) ** (-e) / (10 if m == 1 and e == 0 else 1)
        if 0 < p < 1:
            invq.append({"p": f(p), "x": f(Qinv(p))})
for p in (0.5, 0.4999, 0.7, 0.9, 0.99, 0.999999):
    invq.append({"p": p, "x": f(Qinv(mpf(p)))})

# Bivariate normal upper tail
bivariate = []
for _ in range(60):
    h = rng.uniform(-1.5, 5.0)
    k = rng.uniform(-1.5, 5.0)
    rho = rng.choice([rng.uniform(-0.9, 0.99), rng.uniform(0.9, 0.9999)])
    bivariate.append({"h": h, "k": k, "rho": rho, "value": f(upper_tail(h, k, rho))})
for h, k, rho in ((0.0, 0.0, 0.5), (1.0, 1.0, 0.0), (2.0, -1.0, 0.3), (7.0, 7.0, 0.95), (3.0, 3.0, 0.999)):
    bivariate.append({"h": h, "k": k, "rho": rho, "value": f(upper_tail(h, k, rho))})


# Equations 24 to 26
def phi_f(freq):
    freq = mpf(freq)
    return freq * freq / (1 + mpf("1e-4") * freq * freq)


empirical = []
for _ in range(50):
    f1 = rng.uniform(7, 55)
    f2 = rng.uniform(7, 55)
    a1 = rng.choice([rng.uniform(0.05, 5), rng.uniform(5, 40)])
    p1, p2 = phi_f(f1), phi_f(f2)
    H = mpf("1.12e-3") * sqrt(p2 / p1) * (p1 * mpf(a1)) ** mpf("0.55")
    empirical.append({"f1": f1, "f2": f2, "a1": a1, "a2": f(mpf(a1) * (p2 / p1) ** (1 - H))})

# Equations 19 to 23
conditional = []
for _ in range(40):
    f1 = rng.uniform(5, 30)
    f2 = f1 * rng.uniform(1.05, 3.0)
    mu1, mu2 = rng.uniform(-0.5, 1.5), rng.uniform(0.0, 2.2)
    s1, s2 = rng.uniform(0.6, 1.4), rng.uniform(0.6, 1.4)
    a1 = rng.uniform(0.3, 12)
    a2 = rng.uniform(0.3, 40)
    prob = rng.choice([rng.uniform(0.001, 0.999), 10 ** rng.uniform(-6, -2)])
    xi = mpf("0.19") * (mpf(f2) / f1 - 1) ** mpf("0.57")
    root = sqrt(1 - xi * xi)
    mu21 = (mpf(s2) / s1) * root * log(a1) + (mu2 - mpf(s2) * mu1 / s1 * root)
    s21 = s2 * xi
    conditional.append({
        "f1": f1, "f2": f2, "mu1": mu1, "sigma1": s1, "mu2": mu2, "sigma2": s2, "a1": a1, "a2": a2, "prob": prob,
        "xi": f(xi), "muGiven1": f(mu21), "sigmaGiven1": f(s21),
        "exceed": f(Q((log(a2) - mu21) / s21)), "attenuation2": f(exp(s21 * Qinv(prob) + mu21)),
    })

# Section 2.2.4.2
gain = []
for _ in range(40):
    d = rng.uniform(0, 20)
    A = rng.choice([rng.uniform(0, 3), rng.uniform(3, 30)])
    fr = rng.uniform(4, 30)
    th = rng.uniform(5, 90)
    ps = rng.uniform(0, 90)
    A, d = mpf(A), mpf(d)
    a = mpf("0.78") * A - mpf("1.94") * (1 - exp(-mpf("0.11") * A))
    b = mpf("0.59") * (1 - exp(-mpf("0.1") * A))
    gd = a * (1 - exp(-b * d))
    gf = exp(-mpf("0.025") * fr)
    gt = 1 + mpf("0.006") * th
    gp = 1 + mpf("0.002") * ps
    gain.append({"d": f(d), "A": f(A), "f": fr, "theta": th, "psi": ps, "a": f(a), "b": f(b), "gd": f(gd), "gf": f(gf),
                 "gTheta": f(gt), "gPsi": f(gp), "G": f(gd * gf * gt * gp)})

# Section 2.2.4.1
joint = []
for _ in range(30):
    d = rng.choice([rng.uniform(0, 30), rng.uniform(30, 400)])
    pr1, pr2 = rng.uniform(0.5, 8), rng.uniform(0.5, 8)
    m1, m2 = rng.uniform(-0.5, 1.8), rng.uniform(-0.5, 1.8)
    s1, s2 = rng.uniform(0.7, 1.3), rng.uniform(0.7, 1.3)
    a1, a2 = rng.uniform(1, 30), rng.uniform(1, 30)
    d_ = mpf(d)
    rho_r = mpf("0.7") * exp(-d_ / 60) + mpf("0.3") * exp(-(d_ / 700) ** 2)
    rho_a = mpf("0.94") * exp(-d_ / 30) + mpf("0.06") * exp(-(d_ / 500) ** 2)
    r1, r2 = Qinv(mpf(pr1) / 100), Qinv(mpf(pr2) / 100)
    pr = upper_tail(r1, r2, rho_r)
    pa = upper_tail((log(a1) - m1) / s1, (log(a2) - m2) / s2, rho_a)
    joint.append({"d": d, "prain1": pr1, "prain2": pr2, "m1": m1, "s1": s1, "m2": m2, "s2": s2, "a1": a1, "a2": a2,
                  "rhoR": f(rho_r), "rhoA": f(rho_a), "R1": f(r1), "R2": f(r2), "Pr": f(pr), "Pa": f(pa),
                  "joint": f(100 * pr * pa)})

# Least-squares log-normal fit (equation 34 and the steps that follow)
fits = []
for _ in range(12):
    prain = rng.uniform(1.5, 9)
    n = rng.randint(3, 12)
    percents = sorted(rng.uniform(0.001, prain * 0.95) for _ in range(n))
    mu, sg = rng.uniform(0, 1.5), rng.uniform(0.6, 1.3)
    pairs = []
    for p in percents:
        x = Qinv(mpf(p) / prain)
        att = exp(mu + sg * x + mpf(rng.uniform(-0.05, 0.05)))
        pairs.append({"percent": p, "attenuationDb": f(att)})
    xs = [Qinv(mpf(q["percent"]) / prain) for q in pairs]
    ys = [log(mpf(q["attenuationDb"])) for q in pairs]
    nn = len(xs)
    mx, my = sum(xs) / nn, sum(ys) / nn
    sxx = sum((x - mx) ** 2 for x in xs)
    sxy = sum((x - mx) * (y - my) for x, y in zip(xs, ys))
    slope = sxy / sxx
    fits.append({"prain": prain, "pairs": pairs, "sigma": f(slope), "mu": f(my - slope * mx)})

with open(OUT, "w", encoding="utf-8", newline="\n") as fh:
    json.dump({"invq": invq, "bivariate": bivariate, "empirical": empirical, "conditional": conditional, "gain": gain,
               "joint": joint, "fits": fits}, fh, indent=1)
    fh.write("\n")
print("wrote", os.path.basename(OUT), len(invq), len(bivariate), len(empirical), len(conditional), len(gain), len(joint), len(fits))
