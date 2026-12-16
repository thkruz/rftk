"""Independent reference for test/diffraction-shapes.test.ts. Writes p526-shapes-reference.json next to this file.

Run: python -I validation/reference/p526-shapes.py

Nothing here imports or calls rftk. Equations 32 to 43 (sections 4.2 and 4.3), 45 to 48 and 107 to 129 (section 4.4,
Attachments 1 and 2 to Annex 1) and 67 to 70 (section 4.6) of ITU-R P.526-16 are typed from the rendered pages of the
Recommendation and evaluated in double precision with the standard library. The knife-edge loss is equation 31.
"""
import json
import math
import os

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, "p526-shapes-reference.json")
log10, sqrt, pi = math.log10, math.sqrt, math.pi


def J(nu):  # eq 31
    return 0.0 if nu <= -0.78 else 6.9 + 20 * log10(sqrt((nu - 0.1) ** 2 + 1) + nu - 0.1)


def nu26(h, d1, d2, lam):  # eq 26
    return h * sqrt(2 / lam * (1 / d1 + 1 / d2))


def rounded(h, d1, d2, lam, R):
    nu = nu26(h, d1, d2, lam)
    m = R * ((d1 + d2) / (d1 * d2)) / (pi * R / lam) ** (1 / 3)  # 35
    n = h * (pi * R / lam) ** (2 / 3) / R  # 36
    if m * n <= 4:  # 34a
        T = 7.2 * m**0.5 - (2 - 12.5 * n) * m + 3.6 * m**1.5 - 0.8 * m * m
    else:  # 34b
        T = -6 - 20 * log10(m * n) + 7.2 * m**0.5 - (2 - 17 * n) * m + 3.6 * m**1.5 - 0.8 * m * m
    return {"nu": nu, "J": J(nu), "T": T, "loss": J(nu) + T}


def similar(a, b, c, h1, h2, lam):
    h1p = h1 - h2 * a / (a + b)
    h2p = h2 - h1 * c / (b + c)
    L1 = J(nu26(h1p, a, b, lam))
    L2 = J(nu26(h2p, b, c, lam))
    Lc = 10 * log10((a + b) * (b + c) / (b * (a + b + c)))  # 39
    return {"h1p": h1p, "h2p": h2p, "L1": L1, "L2": L2, "Lc": Lc, "loss": L1 + L2 + Lc}


def dominant(a, b, c, h1, h2, lam):
    t = a + b + c
    r1 = sqrt(lam * a * (b + c) / t)
    r2 = sqrt(lam * (a + b) * c / t)
    main = 2 if h2 / r2 > h1 / r1 else 1
    if main == 2:
        a, c, h1, h2 = c, a, h2, h1
    h2p = h2 - h1 * c / (b + c)
    L1 = J(nu26(h1, a, b + c, lam))
    L2 = J(nu26(h2p, b, c, lam))
    p = sqrt(2 / lam * t / ((b + c) * a)) * h1  # 42a
    q = sqrt(2 / lam * t / ((a + b) * c)) * h2  # 42b
    alpha = math.atan(sqrt(b * t / (a * c)))  # 42c
    Tc = (12 - 20 * log10(2 / (1 - alpha / pi))) * (q / p) ** (2 * p)  # 41
    return {"main": main, "L1": L1, "L2": L2, "Tc": Tc, "loss": L1 + L2 - Tc}


def cyl_corr(cyl):  # 46 to 48, bare s1 read as (s1)_1
    s1 = cyl[0][0]
    prod2 = math.prod(c[1] for c in cyl)
    pa = s1 * prod2 * (s1 + sum(c[1] for c in cyl))
    pb = cyl[0][0] * cyl[-1][1] * math.prod(c[0] + c[1] for c in cyl)
    return sqrt(pa / pb)


def cyl_params(w, x, y, z, p, q, single, ae, lam):
    dwx, dwy, dyz, dwz, dxy = x[0] - w[0], y[0] - w[0], z[0] - y[0], z[0] - w[0], y[0] - x[0]
    aw = (x[1] - w[1]) / dwx - dwx / (2 * ae)  # 108
    az = (y[1] - z[1]) / dyz - dyz / (2 * ae)  # 109
    ae_ = dwz / ae  # 110
    th = aw + az + ae_  # 107
    if single:
        dwv, hv = dwx, x[1]
    else:
        dwv = ((az + ae_ / 2) * dwz + z[1] - w[1]) / th if th * ae >= dxy else (dwx + dwy) / 2
        hv = dwv * aw + w[1] + dwv**2 / (2 * ae)
    dvz = dwz - dwv
    h = hv + dwv * dvz / (2 * ae) - (w[1] * dvz + z[1] * dwv) / dwz  # 116
    dpx, dyq, dpq = x[0] - p[0], q[0] - y[0], q[0] - p[0]
    t = (x[1] - p[1]) / dpx + (y[1] - q[1]) / dyq - dpq / ae  # 122
    nu = nu26(h, dwv, dvz, lam)
    R = dpq / t * (1 - math.exp(-4 * nu)) ** 3  # 123
    return {"theta": th, "dwv": dwv, "hv": hv, "s1": dwv, "s2": dvz, "h": h, "R": R}


def subpath(prof, pi_, qi, ae, lam):
    if pi_ == qi:
        return 0.0
    u, v = prof[0], prof[-1]
    duv = v[0] - u[0]
    cf = 1e99
    for i in range(pi_, qi + 1):
        d, hh = prof[i]
        dui, div = d - u[0], v[0] - d
        hr = (u[1] * div + v[1] * dui) / duv  # 127
        ht = hh + dui * div / (2 * ae)  # 128
        f1 = sqrt(lam * dui * div / duv)  # 126
        cf = min(cf, (hr - ht) / f1)  # 124-125
    return J(-cf * sqrt(2))  # 129


def le(a1, a2, d, lam):  # 67
    x = pi * a1 * a2 * d / lam
    return -40 * log10(sqrt(x + 1) - sqrt(x))


def le68(a1, h, lam):
    x = pi * a1 * h / lam
    return -40 * log10(sqrt(x + 1) - sqrt(x))


def slant(h, d1, d2, a1, a2, d, lam):
    nu = h * sqrt(2 / lam * (1 / d1 + (0 if d2 is None else 1 / d2)))
    Le = le(a1, a2, d, lam)
    kb = max((Le - 26) / 70, 0)  # 70
    Leb = kb * J(nu) + (1 - kb) * Le if nu > -0.78 else 0.0  # 69
    return {"nu": nu, "Le": Le, "kb": kb, "loss": Leb}


out = {"rounded": [], "similar": [], "dominant": [], "radius": {}, "cyl": {}, "slant": [], "le68": []}
for h, d1, d2, lam, R in [(10, 5000, 7000, 0.3, 25), (30, 2e4, 1e4, 0.1, 100), (-5, 3000, 3000, 1.0, 50), (50, 8e3, 2e3, 0.03, 300),
                          (2, 1000, 4000, 3.0, 5), (80, 1e4, 1e4, 0.2, 800), (15, 4e3, 6e3, 0.5, 1e-3)]:
    out["rounded"].append({"h": h, "d1": d1, "d2": d2, "lam": lam, "R": R, **rounded(h, d1, d2, lam, R)})
for a, b, c, h1, h2, lam in [(5000, 3000, 6000, 40, 45, 0.3), (2e4, 5e3, 1e4, 120, 90, 0.1), (3000, 1000, 3000, 60, 20, 1.0),
                             (8000, 2000, 5000, 15, 75, 0.2), (1e4, 1e4, 1e4, 100, 100, 0.5)]:
    out["similar"].append({"a": a, "b": b, "c": c, "h1": h1, "h2": h2, "lam": lam, **similar(a, b, c, h1, h2, lam)})
    out["dominant"].append({"a": a, "b": b, "c": c, "h1": h1, "h2": h2, "lam": lam, **dominant(a, b, c, h1, h2, lam)})
xs = [-30, -10, 10, 40]
ys = [1.5, 0.2, 0.1, 3.0]
out["radius"] = {"x": xs, "y": ys, "r": sum(x * x / (2 * y) for x, y in zip(xs, ys)) / len(xs)}
cyls = [[(3000, 4000), (4000, 2500), (2500, 6000)], [(1000, 2000)], [(500, 1200), (1200, 700)]]
out["cyl"]["corr"] = [{"cyl": c, "cn": cyl_corr(c)} for c in cyls]
ae = 8500e3
lam = 0.3
cases = []
for (w, x, y, z, p, q, single) in [
    ((0, 100), (6000, 160), (6000, 160), (14000, 90), (5000, 140), (7000, 150), True),
    ((0, 100), (5000, 150), (7000, 155), (15000, 80), (4000, 120), (8000, 130), False),
    ((2000, 95), (9000, 210), (9500, 205), (20000, 120), (8000, 190), (10000, 200), False),
]:
    cases.append({"w": w, "x": x, "y": y, "z": z, "p": p, "q": q, "single": single, "ae": ae, "lam": lam, **cyl_params(w, x, y, z, p, q, single, ae, lam)})
out["cyl"]["params"] = cases
prof = [(0, 100), (1000, 130), (2500, 190), (4000, 180), (5500, 140), (7000, 110), (10000, 120)]
out["cyl"]["sub"] = [{"profile": prof, "p": pp, "q": qq, "ae": ae, "lam": lam, "loss": subpath(prof, pp, qq, ae, lam)} for pp, qq in [(1, 5), (2, 4), (3, 3), (1, 2)]]
prof2 = [(0, 100), (3000, 100), (5000, 100), (7000, 100), (10000, 100)]
out["cyl"]["sub"].append({"profile": prof2, "p": 1, "q": 3, "ae": 6371e3, "lam": 0.01, "loss": subpath(prof2, 1, 3, 6371e3, 0.01)})
out["cyl"]["total"] = {"cyl": cyls[0], "lp": [12.5, 8.0, 15.25], "wx": 1.75, "yz": [0.5, 2.25, 0.0],
                       "total": 12.5 + 8.0 + 15.25 + 1.75 + 0.5 + 2.25 + 0.0 - 20 * log10(cyl_corr(cyls[0]))}
for h, d1, d2, a1, a2, d, lam in [(30, 2e3, 5e4, 0.02, 0.15, 5e4, 0.05), (-4, 800, None, 0.01, 0.05, 4e4, 0.1),
                                  (5, 300, 1e6, 0.4, 0.9, 1e6, 0.02), (-30, 1000, 1e5, 0.02, 0.1, 1e5, 0.05),
                                  (200, 500, None, 0.5, 1.2, 2e5, 0.03), (1, 1e3, 1e9, 0.002, 0.003, 1e9, 0.3)]:
    out["slant"].append({"h": h, "d1": d1, "d2": d2, "a1": a1, "a2": a2, "d": d, "lam": lam, **slant(h, d1, d2, a1, a2, d, lam)})
for a1, h, lam in [(0.05, 100, 0.1), (0.2, 3, 0.3), (0.01, 1e4, 0.03)]:
    out["le68"].append({"a1": a1, "h": h, "lam": lam, "Le": le68(a1, h, lam)})
with open(OUT, "w", encoding="utf8", newline="\n") as f:
    json.dump(out, f, indent=1)
    f.write("\n")
print("ok")
