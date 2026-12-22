"""Independent 40-digit references for test/hf-skywave-higher.test.ts (ITU-R P.533-14).

Run: python -I validation/reference/p533-hf-higher.py   (needs mpmath)

Typed from the rendered Recommendation (pages 7, 9 to 12 of the PDF): equations 3 to 8, 14 to 16, 20, 21 and 23.
Polynomials are written with explicit powers, not Horner form, and the piecewise cases follow the printed layout.
No rftk code is imported and no ITU reference code is used (it follows P.533-12).
"""
import json, random, pathlib
from mpmath import mp, mpf, sin, cos, pi, fabs

mp.dps = 40
D2R = pi / 180


def cdist(d, dmax):
    z = 1 - 2 * mpf(d) / dmax
    return (mpf('0.74') - mpf('0.591') * z - mpf('0.424') * z**2 - mpf('0.09') * z**3
            + mpf('0.088') * z**4 + mpf('0.181') * z**5 + mpf('0.096') * z**6)


def bdmax(fof2, foe, m):
    x = max(fof2 / foe, mpf(2))
    b = m - mpf('0.124') + (m**2 - 4) * (mpf('0.0215') + mpf('0.005') * sin(mpf('7.854') / x - mpf('1.9635')))
    dmax = 4780 + (12610 + 2140 / x**2 - 49720 / x**4 + 688900 / x**6) * (1 / b - mpf('0.303'))
    return b, dmax


def f2muf(fof2, foe, m, fh, d, cap=None):
    fof2, foe, m, fh, d = map(mpf, (fof2, foe, m, fh, d))
    b, dmax = bdmax(fof2, foe, m)
    if cap is not None:
        dmax = min(dmax, mpf(cap))
    return (1 + cdist(d, dmax) / cdist(3000, dmax) * (b - 1)) * fof2 + fh / 2 * (1 - d / dmax)


def higher(fof2, foe, m, fh, D, n, n0):
    # equation 7: n F2(D)MUF = n0 F2(dmax)MUF * Mn/Mn0 ; equation 8: Mn/Mn0 = nF2(D)MUF / n0F2(D)MUF
    b, dmax = bdmax(mpf(fof2), mpf(foe), mpf(m))
    base = f2muf(fof2, foe, m, fh, min(dmax, 4000), cap=4000)
    ratio = f2muf(fof2, foe, m, fh, mpf(D) / n) / f2muf(fof2, foe, m, fh, mpf(D) / n0)
    return base * ratio, ratio, base, dmax


def mirror(fof2, foe, m3, r12, f, d):
    fof2, foe, m3, r12, f, d = map(mpf, (fof2, foe, m3, r12, f, d))
    x = fof2 / foe
    xr = f / fof2
    y = max(x, mpf('1.8'))
    dm = mpf('0.18') / (y - mpf('1.4')) + mpf('0.096') * (r12 - 25) / 150
    H = 1490 / (m3 + dm) - 316
    if x > mpf('3.33') and xr >= 1:
        br = 'a'
        E1 = -mpf('0.09707') * xr**3 + mpf('0.6870') * xr**2 - mpf('0.7506') * xr + mpf('0.6')
        if xr <= mpf('1.71'):
            F1 = -mpf('1.862') * xr**4 + mpf('12.95') * xr**3 - mpf('32.03') * xr**2 + mpf('33.50') * xr - mpf('10.91')
        else:
            F1 = mpf('1.21') + mpf('0.2') * xr
        if xr <= mpf('3.7'):
            G = -mpf('2.102') * xr**4 + mpf('19.50') * xr**3 - mpf('63.15') * xr**2 + mpf('90.47') * xr - mpf('44.73')
        else:
            G = mpf('19.25')
        ds = 160 + (H + 43) * G
        a = (d - ds) / (H + 140)
        A1 = 140 + (H - 47) * E1
        B1 = 150 + (H - 17) * F1 - A1
        h = A1 + B1 * mpf('2.4') ** (-a) if (B1 >= 0 and a >= 0) else A1 + B1
    elif x > mpf('3.33'):
        br = 'b'
        Z = max(xr, mpf('0.1'))
        E2 = mpf('0.1906') * Z**2 + mpf('0.00583') * Z + mpf('0.1936')
        F2 = mpf('0.645') * Z**2 + mpf('0.883') * Z + mpf('0.162')
        A2 = 151 + (H - 47) * E2
        B2 = 141 + (H - 24) * F2 - A2
        df = min(mpf('0.115') * d / (Z * (H + 140)), mpf('0.65'))
        bb = -mpf('7.535') * df**4 + mpf('15.75') * df**3 - mpf('8.834') * df**2 - mpf('0.378') * df + 1
        h = A2 + B2 * bb if B2 >= 0 else A2 + B2
    else:
        br = 'c'
        J = -mpf('0.7126') * y**3 + mpf('5.863') * y**2 - mpf('16.13') * y + mpf('16.07')
        U = mpf('8e-5') * (H - 80) * (1 + 11 * y ** mpf('-2.2')) + mpf('1.2e-3') * H * y ** mpf('-3.6')
        h = 115 + H * J + U * d
    return min(h, mpf(800)), br, H, dm


def absorption(f, inc, r12, pts):
    f, inc, r12 = map(mpf, (f, inc, r12))
    tot = mpf(0)
    for p in pts:
        chi = min(mpf(p['chi']), 102)
        chin = min(mpf(p['chiNoon']), 102)
        pe = mpf(p['p'])
        F = max(cos(mpf('0.881') * chi * D2R) ** pe, mpf('0.02'))
        Fn = max(cos(mpf('0.881') * chin * D2R) ** pe, mpf('0.02'))
        tot += mpf(p['at']) / (f + mpf(p['fL'])) ** 2 * F / Fn * mpf(p['phi'])
    return (1 + mpf('0.0067') * r12) / cos(inc * D2R) * tot


rng = random.Random(5330)
mir = []
for br in 'abc':
    n = 0
    while n < 14:
        foe = rng.uniform(1.5, 4.0)
        if br == 'c':
            fof2 = foe * rng.uniform(1.2, 3.3)
        else:
            fof2 = foe * rng.uniform(3.4, 6.0)
        m3 = rng.uniform(2.4, 4.2)
        r12 = rng.uniform(0, 150)
        if br == 'b':
            f = fof2 * rng.uniform(0.3, 0.99)
        elif br == 'a':
            f = fof2 * rng.uniform(1.0, 4.5)
        else:
            f = fof2 * rng.uniform(0.5, 3.0)
        d = rng.uniform(100, 4000)
        h, b, H, dm = mirror(fof2, foe, m3, r12, f, d)
        mir.append({'foF2': fof2, 'foE': foe, 'm3000': m3, 'r12': r12, 'f': f, 'd': d,
                    'hr': str(h), 'branch': b, 'H': str(H), 'dM': str(dm)})
        n += 1
for args in [(9.0, 2.0, 1.45, 100.0, 12.0, 3500.0), (9.0, 2.0, 1.45, 100.0, 7.0, 3500.0), (5.0, 2.0, 1.45, 20.0, 6.0, 3000.0)]:
    h, b, H, dm = mirror(*args)
    mir.append({'foF2': args[0], 'foE': args[1], 'm3000': args[2], 'r12': args[3], 'f': args[4], 'd': args[5],
                'hr': str(h), 'branch': b, 'H': str(H), 'dM': str(dm)})
# explicit cases: a-branch with a >= 0 and a < 0, B1 < 0 or the 800 km cap are checked by the test through the counts
cap_hits = sum(1 for c in mir if mpf(c['hr']) == 800)

hi = []
n = 0
while n < 25:
    foe = rng.uniform(1.0, 4.0)
    fof2 = rng.uniform(3.0, 16.0)
    m = rng.uniform(2.2, 4.5)
    fh = rng.uniform(0.8, 1.6)
    b, dmax = bdmax(mpf(fof2), mpf(foe), mpf(m))
    if b <= 0 or dmax < 1500:
        continue
    D = rng.uniform(float(min(dmax, 4000)) * 1.01, 9000)
    n0 = 1
    while D / n0 > float(dmax):
        n0 += 1
    nn = n0 + rng.randint(0, 3)
    mu, ratio, base, dm = higher(fof2, foe, m, fh, D, nn, n0)
    hi.append({'foF2': fof2, 'foE': foe, 'm3000': m, 'fH': fh, 'D': D, 'n': nn, 'n0': n0,
               'mufMHz': str(mu), 'ratio': str(ratio), 'base': str(base), 'dMax': str(dm)})
    n += 1

ab = []
for _ in range(20):
    k = rng.randint(1, 6)
    pts = []
    for _ in range(k):
        pts.append({'at': rng.uniform(40, 360), 'chi': rng.uniform(0, 125), 'chiNoon': rng.uniform(0, 80),
                    'fL': rng.uniform(0, 1.6), 'phi': rng.uniform(0.2, 1.0), 'p': rng.uniform(0.5, 1.5)})
    f = rng.uniform(3, 28)
    inc = rng.uniform(0, 80)
    r12 = rng.uniform(0, 150)
    ab.append({'f': f, 'inc': inc, 'r12': r12, 'points': pts, 'lossDb': str(absorption(f, inc, r12, pts))})

# Two control points, owner-preferred reading of equations 7 and 8 (2026-12-16): the lower of the two basic MUFs
# n0F2(dmax)MUF times the lower of the two ratios Mn/Mn0, min(B1,B2) * min(R1,R2), not min(B1*R1, B2*R2).
rng2 = random.Random(5330)
hi2 = []
while len(hi2) < 20:
    pts = []
    for _ in range(2):
        pts.append({'foF2': rng2.uniform(3.0, 16.0), 'foE': rng2.uniform(1.0, 4.0), 'm3000': rng2.uniform(2.2, 4.5),
                    'fH': rng2.uniform(0.8, 1.6)})
    ok = True
    for q in pts:
        b, dm = bdmax(mpf(q['foF2']), mpf(q['foE']), mpf(q['m3000']))
        if b <= 0 or dm < 1500:
            ok = False
    if not ok:
        continue
    dms = [bdmax(mpf(q['foF2']), mpf(q['foE']), mpf(q['m3000']))[1] for q in pts]
    lo = float(min(min(dms), 4000)) * 1.01
    D = rng2.uniform(lo, 9000)
    n0 = 1
    while any(D / n0 > float(dm) for dm in dms):
        n0 += 1
    nn = n0 + rng2.randint(0, 3)
    res = [higher(q['foF2'], q['foE'], q['m3000'], q['fH'], D, nn, n0) for q in pts]
    bs = [r[2] for r in res]
    rs = [r[1] for r in res]
    combined = min(bs) * min(rs)
    per_point = min(r[0] for r in res)
    differs = abs(combined - per_point) > mpf('1e-6')
    # keep a mix: at least the first 12 must be cases where the two formulas differ
    if len(hi2) < 12 and not differs:
        continue
    hi2.append({'points': pts, 'D': D, 'n': nn, 'n0': n0, 'mufMHz': str(combined), 'minBase': str(min(bs)),
                'minRatio': str(min(rs)), 'perPointMin': str(per_point), 'differs': bool(differs),
                'splitMinima': bool(bs.index(min(bs)) != rs.index(min(rs)))})

out = pathlib.Path(__file__).with_name('p533-hf-higher-reference.json')
out.write_text(json.dumps({'mirror': mir, 'higher': hi, 'higher2': hi2, 'absorption': ab}, indent=1) + '\n')
from collections import Counter
print(Counter(c['branch'] for c in mir), 'cap hits', cap_hits, 'higher', len(hi), 'abs', len(ab))
