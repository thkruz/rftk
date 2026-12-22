"""Independent 40-digit references for test/tdoa-fdoa.test.ts (straight-line TDOA / FDOA forward model).

Run: python -I validation/reference/tdoa-fdoa.py   (needs mpmath)

The range rate is NOT taken from the analytic formula (p_e - p_r) . (v_e - v_r) / R used by the library: it is the
numerical derivative d/dt |p_e(t) - p_r(t)| of the straight-line motion at 40 digits (mpmath.diff).
"""
import json, random, pathlib
from mpmath import mp, mpf, sqrt, diff

mp.dps = 40
C = mpf(299792458)
rng = random.Random(2026)


def vec(lo, hi):
    return [rng.uniform(lo, hi) for _ in range(3)]


def rng_t(pe, ve, pr, vr, t):
    return sqrt(sum(((mpf(pe[i]) + mpf(ve[i]) * t) - (mpf(pr[i]) + mpf(vr[i]) * t)) ** 2 for i in range(3)))


cases = []
for k in range(30):
    leo = k % 2 == 0
    # two receivers on LEO-like orbits (7 km/s) or two airborne platforms (250 m/s), emitter on or near the ground
    if leo:
        r1 = [7.0e6 * x for x in (0.9, 0.3, 0.2)]; r1 = [rng.uniform(-1, 1) * 1e6 + v for v in r1]
        r2 = [rng.uniform(-1, 1) * 1e6 + 7.0e6 * x for x in (0.85, 0.35, 0.25)]
        v1, v2 = vec(-7500, 7500), vec(-7500, 7500)
        pe = [6.371e6 * x for x in (0.95, 0.2, 0.1)]
        ve = [0.0, 0.0, 0.0] if k % 4 == 0 else vec(-400, 400)
    else:
        r1, r2 = vec(-50e3, 50e3), vec(-50e3, 50e3)
        v1, v2 = vec(-250, 250), vec(-250, 250)
        pe = [rng.uniform(100e3, 300e3), rng.uniform(-100e3, 100e3), rng.uniform(-1e3, 1e3)]
        ve = [0.0, 0.0, 0.0] if k % 4 == 1 else vec(-30, 30)
    f0 = rng.uniform(0.1e9, 14e9)
    R1 = rng_t(pe, ve, r1, v1, mpf(0)); R2 = rng_t(pe, ve, r2, v2, mpf(0))
    rr1 = diff(lambda t: rng_t(pe, ve, r1, v1, t), 0); rr2 = diff(lambda t: rng_t(pe, ve, r2, v2, t), 0)
    cases.append({'pe': pe, 've': ve, 'r1': r1, 'v1': v1, 'r2': r2, 'v2': v2, 'f0': f0,
                  'rangeDifferenceM': str(R1 - R2), 'tdoaS': str((R1 - R2) / C),
                  'rangeRate1': str(rr1), 'rangeRate2': str(rr2), 'rangeRateDifference': str(rr1 - rr2),
                  'fdoaHz': str(-mpf(f0) / C * (rr1 - rr2))})
pathlib.Path(__file__).with_name('tdoa-fdoa-reference.json').write_text(json.dumps({'cases': cases}, indent=1) + '\n')
print('cases', len(cases))
