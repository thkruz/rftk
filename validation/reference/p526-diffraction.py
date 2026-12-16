"""Independent reference for test/diffraction-obstacles.test.ts. Writes p526-diffraction-reference.json next to this file.

Run (pinned environment: validation/requirements.txt; mpmath 1.3.0):
    python -I validation/reference/p526-diffraction.py

Nothing here imports or calls rftk. Equations 26 to 31 (section 4.1), 49 to 57 (section 4.5.1) and 58 to 66
(section 4.5.2) of ITU-R P.526-16 are typed from the rendered pages of the Recommendation and evaluated at 40 digits with
mpmath (Fresnel integrals mpmath.fresnelc / fresnels, with the argument convention of equation 7). The spherical-Earth term
of equation 66 is equations 21 to 25 of section 3.2, evaluated in double precision on top of the standard-library
transcription of section 3.1.1 in validation/benchmarks/smooth-earth-p526.py (horizontal and vertical polarization).
"""
import contextlib
import importlib.util
import io
import json
import math
import os
import random

from mpmath import mp, mpf, sqrt, exp, log10, fresnelc, fresnels

mp.dps = 40
HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, "p526-diffraction-reference.json")
C0 = mpf(299792458)

spec = importlib.util.spec_from_file_location("se", os.path.join(HERE, "..", "benchmarks", "smooth-earth-p526.py"))
se = importlib.util.module_from_spec(spec)
with contextlib.redirect_stdout(io.StringIO()):
    spec.loader.exec_module(se)


def J_exact(nu):  # eq 30; mpmath fresnelc/s use the cos(pi t^2/2) convention of eq 7
    nu = mpf(nu)
    c, s = fresnelc(nu), fresnels(nu)
    return -20 * log10(sqrt((1 - c - s) ** 2 + (c - s) ** 2) / 2)


def J(nu):  # eq 31 for nu > -0.78, else 0
    nu = mpf(nu)
    if nu <= mpf("-0.78"):
        return mpf(0)
    return mpf("6.9") + 20 * log10(sqrt((nu - mpf("0.1")) ** 2 + 1) + nu - mpf("0.1"))


def bullington(dd, hh, hta, hra, f, re):
    dd = [mpf(x) for x in dd]
    hh = [mpf(x) for x in hh]
    n = len(dd)
    d = dd[-1]
    hts, hrs = hh[0] + mpf(hta), hh[-1] + mpf(hra)
    ce = 1 / mpf(re)
    lam = C0 / mpf(f)
    idx = range(1, n - 1)
    stim = max((hh[i] + 500 * ce * dd[i] * (d - dd[i]) - hts) / dd[i] for i in idx)  # 49
    str_ = (hrs - hts) / d  # 50
    if stim < str_:
        numax = max(
            (hh[i] + 500 * ce * dd[i] * (d - dd[i]) - (hts * (d - dd[i]) + hrs * dd[i]) / d)
            * sqrt(mpf("0.002") * d / (lam * dd[i] * (d - dd[i])))
            for i in idx
        )  # 51
        luc, los = J(numax), True  # 52
    else:
        srim = max((hh[i] + 500 * ce * dd[i] * (d - dd[i]) - hrs) / (d - dd[i]) for i in idx)  # 53
        db = (hrs - hts + srim * d) / (stim + srim)  # 54
        nub = (hts + stim * db - (hts * (d - db) + hrs * db) / d) * sqrt(mpf("0.002") * d / (lam * db * (d - db)))  # 55
        luc, los = J(nub), False  # 56
    return los, luc, luc + (1 - exp(-luc / 6)) * (10 + mpf("0.02") * d)  # 57


def first_term(f, d, h1, h2, ae, pol, ground):
    eps, sig = se.GROUNDS[ground]
    return se.row(ground, pol, f / 1e6, d, h1, h2, ae)[5]


def sec32(f, d, h1, h2, ae, pol, ground):
    """P.526-16 section 3.2, equations 21 to 25 (metres inside, first term from section 3.1.1)."""
    aem_ = ae * 1000.0
    dm = d * 1000.0
    dlos = math.sqrt(2 * aem_) * (math.sqrt(h1) + math.sqrt(h2))  # 21
    if dm >= dlos:
        return first_term(f, d, h1, h2, ae, pol, ground)
    m = dm * dm / (4 * aem_ * (h1 + h2))  # 22e
    c = (h1 - h2) / (h1 + h2)  # 22d
    b = 2 * math.sqrt((m + 1) / (3 * m)) * math.cos(math.pi / 3 + math.acos(1.5 * c * math.sqrt(3 * m / (m + 1) ** 3)) / 3)  # 22c
    d1 = dm / 2 * (1 + b)  # 22a
    d2 = dm - d1  # 22b
    h = ((h1 - d1 * d1 / (2 * aem_)) * d2 + (h2 - d2 * d2 / (2 * aem_)) * d1) / dm  # 22
    lam = 299792458.0 / f
    hreq = 0.552 * math.sqrt(d1 * d2 * lam / dm)  # 23
    if h > hreq:
        return 0.0
    aemod = 0.5 * (dm / (math.sqrt(h1) + math.sqrt(h2))) ** 2 / 1000.0  # 24
    ah = first_term(f, d, h1, h2, aemod, pol, ground)
    if ah < 0:
        return 0.0
    return (1 - h / hreq) * ah  # 25


def delta_bullington(dd, hh, hta, hra, f, re, pol, ground):
    dd_ = [mpf(x) for x in dd]
    hh_ = [mpf(x) for x in hh]
    n = len(dd_)
    d = dd_[-1]
    hts, hrs = hh_[0] + mpf(hta), hh_[-1] + mpf(hra)
    _, _, lba = bullington(dd, hh, hta, hra, f, re)
    v1 = sum((dd_[i] - dd_[i - 1]) * (hh_[i] + hh_[i - 1]) for i in range(1, n))  # 58
    v2 = sum((dd_[i] - dd_[i - 1]) * (hh_[i] * (2 * dd_[i] + dd_[i - 1]) + hh_[i - 1] * (dd_[i] + 2 * dd_[i - 1])) for i in range(1, n))  # 59
    hstip = (2 * v1 * d - v2) / d ** 2  # 60a
    hsrip = (v2 - v1 * d) / d ** 2  # 60b
    hobi = [hh_[i] - (hts * (d - dd_[i]) + hrs * dd_[i]) / d for i in range(1, n - 1)]  # 61d
    hobs = max(hobi)  # 61a
    aobt = max(hobi[i - 1] / dd_[i] for i in range(1, n - 1))  # 61b
    aobr = max(hobi[i - 1] / (d - dd_[i]) for i in range(1, n - 1))  # 61c
    if hobs <= 0:
        hstp, hsrp = hstip, hsrip  # 62a, b
    else:
        gt, gr = aobt / (aobt + aobr), aobr / (aobt + aobr)  # 62e, f
        hstp, hsrp = hstip - hobs * gt, hsrip - hobs * gr  # 62c, d
    hst = hh_[0] if hstp > hh_[0] else hstp  # 63a, b
    hsr = hh_[-1] if hsrp > hh_[-1] else hsrp  # 63c, d
    h1p, h2p = hts - hst, hrs - hsr  # 64
    _, _, lbs = bullington(dd, [0] * n, h1p, h2p, f, re)  # smooth path: all h_i = 0
    lsph = sec32(f, float(d), float(h1p), float(h2p), float(re), pol, ground)  # 65, 25
    return lba, lbs, lsph, hst, hsr, lba + max(mpf(lsph) - lbs, 0)  # 66


rng = random.Random(526)
nus = [-5, -2, -1, -0.78, -0.7, -0.5, -0.1, 0, 0.1, 0.5, 1, 2.4, 5, 10, 30]
knife = [{"nu": v, "exact": float(J_exact(v)), "approx": float(J(v))} for v in nus]

geo = []
for h, d1, d2, lam in [(10, 5000, 7000, 0.3), (-3, 800, 1500, 0.05), (25, 12000, 3000, 2.0), (0, 1000, 1000, 1.0)]:
    h, d1, d2, lam = mpf(h), mpf(d1), mpf(d2), mpf(lam)
    geo.append({"h": float(h), "d1": float(d1), "d2": float(d2), "lambda": float(lam),
                "nu": float(h * sqrt(2 / lam * (1 / d1 + 1 / d2)))})  # eq 26

cases = []
for k in range(70):
    n = rng.randint(5, 14)
    d = rng.uniform(20, 160) if k < 40 else rng.uniform(8, 40)
    pts = sorted(rng.uniform(0.5, d - 0.5) for _ in range(n - 2))
    dd = [0.0] + [round(p, 3) for p in pts] + [round(d, 3)]
    if any(dd[i] >= dd[i + 1] for i in range(len(dd) - 1)):
        continue
    amp = rng.choice([30, 120, 400]) if k < 40 else rng.choice([3, 10, 25])
    hh = [round(rng.uniform(0, amp), 2) for _ in dd]
    hta, hra = (round(rng.uniform(5, 60), 2), round(rng.uniform(5, 60), 2)) if k < 40 else (round(rng.uniform(60, 250), 2), round(rng.uniform(60, 250), 2))
    f = rng.choice([100e6, 450e6, 2e9, 6e9])
    pol = rng.choice(["H", "V"])
    ground = rng.choice(["land", "sea", "dry"])
    re = 8500.0
    los, luc, lb = bullington(dd, hh, hta, hra, f, re)
    lba, lbs, lsph, hst, hsr, ltot = delta_bullington(dd, hh, hta, hra, f, re, pol, ground)
    cases.append({"d": dd, "h": hh, "hta": hta, "hra": hra, "f": f, "pol": pol, "ground": ground, "re": re,
                  "los": los, "luc": float(luc), "lb": float(lb), "lba": float(lba), "lbs": float(lbs),
                  "lsph": float(lsph), "hst": float(hst), "hsr": float(hsr), "loss": float(ltot)})

# Smooth-Earth basic transmission loss: free-space loss (P.525-5, 20 log10(4 pi d / lambda), exact, 40 digits) plus the
# section 3.2 diffraction loss, the composition of ITU-R P.452-18 equation (43) (Lbd50 = Lbfsg + Ld50).
links = []
lr = random.Random(452)
for k in range(30):
    f = lr.choice([30e6, 100e6, 450e6, 2e9, 10e9])
    d = lr.choice([5, 15, 40, 80, 150, 300])
    h1, h2 = lr.choice([2, 10, 30, 100, 300]), lr.choice([2, 10, 30, 100, 300])
    pol, ground = lr.choice(["H", "V"]), lr.choice(["land", "sea", "dry"])
    ae = lr.choice([8500.0, 6371.0, 4247.0])
    lfs = 20 * log10(4 * mp.pi * mpf(d) * 1000 * mpf(f) / C0)
    ld = sec32(f, float(d), float(h1), float(h2), ae, pol, ground)
    dlos = math.sqrt(2 * ae * 1000) * (math.sqrt(h1) + math.sqrt(h2))
    links.append({"f": f, "d": d, "h1": h1, "h2": h2, "pol": pol, "ground": ground, "ae": ae, "freeSpace": float(lfs),
                  "p452Form": 92.5 + 20 * math.log10(f / 1e9) + 20 * math.log10(d), "diffraction": ld,
                  "total": float(lfs + mpf(ld)), "beyondHorizon": d * 1000 >= dlos})

with open(OUT, "w") as fh:
    json.dump({"knife": knife, "geometry": geo, "profiles": cases, "links": links}, fh, indent=1)
print("wrote", os.path.basename(OUT), len(cases), "profiles;", sum(c["los"] for c in cases), "LoS")
