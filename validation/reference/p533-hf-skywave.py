"""Independent 40-digit references for the closed-form pieces of ITU-R P.533-14 used by test/hf-skywave.test.ts.

Run: python -I validation/reference/p533-hf-skywave.py   (needs mpmath)

Equations 12 and 13 are NOT transcribed: the elevation angle and the angle of incidence come from vector geometry
(Earth centre, transmitter, mirror point above the hop midpoint at radius R0 + h_r), so they check the printed
closed forms. Equations 3 to 6 are transcribed from the Recommendation.
"""
import json, random, pathlib
from mpmath import mp, mpf, sin, cos, acos, atan2, sqrt, pi

mp.dps = 40
R0 = mpf(6371)


def geometry(d, h):
    th = mpf(d) / (2 * R0)
    t = (R0, mpf(0))
    m = ((R0 + h) * cos(th), (R0 + h) * sin(th))
    v = (m[0] - t[0], m[1] - t[1])
    # elevation: angle of the ray above the local horizontal at the transmitter (radial = x axis)
    elev = atan2(v[0], v[1])
    # incidence: angle between the ray and the local vertical at the mirror point
    rm = (cos(th), sin(th))
    inc = acos((v[0] * rm[0] + v[1] * rm[1]) / sqrt(v[0] ** 2 + v[1] ** 2))
    return elev * 180 / pi, inc * 180 / pi


def cdist(d, dmax):
    z = 1 - 2 * mpf(d) / dmax
    return mpf('0.74') - mpf('0.591') * z - mpf('0.424') * z**2 - mpf('0.090') * z**3 + mpf('0.088') * z**4 + mpf('0.181') * z**5 + mpf('0.096') * z**6


def f2muf(fof2, foe, m, fh, d):
    fof2, foe, m, fh, d = map(mpf, (fof2, foe, m, fh, d))
    x = max(fof2 / foe, mpf(2))
    b = m - mpf('0.124') + (m**2 - 4) * (mpf('0.0215') + mpf('0.005') * sin(mpf('7.854') / x - mpf('1.9635')))
    dmax = 4780 + (12610 + 2140 / x**2 - 49720 / x**4 + 688900 / x**6) * (1 / b - mpf('0.303'))
    c3000 = cdist(3000, dmax)
    cd = cdist(d, dmax)
    muf = (1 + cd / c3000 * (b - 1)) * fof2 + fh / 2 * (1 - d / dmax)
    return muf, b, dmax, cd, c3000


rng = random.Random(533)
geo = []
for d, h in [(500, 110), (1000, 110), (2000, 110), (3000, 110), (4000, 110), (1500, 250), (3000, 300), (4000, 350), (200, 110), (2500, 400)]:
    e, i = geometry(d, mpf(h))
    geo.append({'d': d, 'h': h, 'elevationDeg': str(e), 'incidenceDeg': str(i)})
for _ in range(20):
    d = rng.uniform(100, 4500)
    h = rng.uniform(100, 450)
    e, i = geometry(d, mpf(h))
    geo.append({'d': d, 'h': h, 'elevationDeg': str(e), 'incidenceDeg': str(i)})

muf = []
n = 0
while n < 40:
    foe = rng.uniform(1.0, 4.0)
    fof2 = rng.uniform(3.0, 16.0)
    m = rng.uniform(2.2, 4.5)
    fh = rng.uniform(0.8, 1.6)
    try:
        mu, b, dmax, cd, c3 = f2muf(fof2, foe, m, fh, 0)
    except Exception:
        continue
    if dmax <= 100 or b <= 0:
        continue
    d = rng.uniform(0, float(dmax))
    mu, b, dmax, cd, c3 = f2muf(fof2, foe, m, fh, d)
    muf.append({'foF2': fof2, 'foE': foe, 'm3000': m, 'fH': fh, 'd': d, 'mufMHz': str(mu), 'b': str(b), 'dMaxKm': str(dmax), 'cd': str(cd), 'c3000': str(c3)})
    n += 1

out = pathlib.Path(__file__).with_name('p533-hf-skywave-reference.json')
out.write_text(json.dumps({'geometry': geo, 'f2muf': muf}, indent=1) + '\n')
print('geometry', len(geo), 'f2muf', len(muf))
