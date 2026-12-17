"""Independent 40-digit references for the relayed (two-hop) TDOA / FDOA tests in test/tdoa-fdoa-relayed.test.ts.

Run: python -I validation/reference/tdoa-fdoa-relayed.py   (needs mpmath)

Does not import rftk. The path length through relay k is L_k(t) = |p_e(t) - p_k(t)| + |p_k(t) - p_s(t)| for linear motion
p(t) = p0 + v t; the path-rate is the 40-digit numerical derivative (mpmath.diff) of L_k, not the analytic range-rate
formula the library uses. TDOA = (L_primary - L_adjacent) / c. A transponder translates the carrier, so the uplink leg
U_k = |p_e - p_k| carries the uplink frequency f_up and the downlink leg D_k = |p_k - p_s| the downlink frequency f_dn:
FDOA = -(1/c)[f_up (dU_1/dt - dU_2/dt) + f_dn (dD_1/dt - dD_2/dt)]. Each leg derivative is its own 40-digit numerical
derivative. Random cases use independent f_up and f_dn; the last cases are an equal-frequency case (reduces to
-(f0/c)(dL_1/dt - dL_2/dt)) and a C-band GEO case (6 GHz up, 3.775 GHz down) with metre-per-second relay drifts.
"""
import json, random, pathlib
from mpmath import mp, mpf, sqrt, diff

mp.dps = 40
C = mpf(299792458)
rng = random.Random(20261217)


def vec(lo, hi):
    return [rng.uniform(lo, hi) for _ in range(3)]


def dist(a, va, b, vb, t):
    return sqrt(sum(((mpf(a[i]) + mpf(va[i]) * t) - (mpf(b[i]) + mpf(vb[i]) * t)) ** 2 for i in range(3)))


def path(pe, ve, ps, vs, pk, vk, t):
    return dist(pe, ve, pk, vk, t) + dist(pk, vk, ps, vs, t)


def fdoa(pe, ve, ps, vs, p1, v1, p2, v2, fup, fdn):
    du = lambda pk, vk: diff(lambda t: dist(pe, ve, pk, vk, t), 0)
    dd = lambda pk, vk: diff(lambda t: dist(pk, vk, ps, vs, t), 0)
    return -(mpf(fup) * (du(p1, v1) - du(p2, v2)) + mpf(fdn) * (dd(p1, v1) - dd(p2, v2))) / C


cases = []
for k in range(24):
    geo = k % 2 == 0
    # relays: GEO-like (4.2e7 m, ~3 km/s drift) or LEO-like (7.0e6 m, 7.5 km/s); ground emitter and station near Earth radius
    scale, speed = (4.2e7, 3.0e3) if geo else (7.0e6, 7.5e3)
    p1 = [scale * x + rng.uniform(-2e5, 2e5) for x in (0.9, 0.3, 0.2)]
    p2 = [scale * x + rng.uniform(-2e5, 2e5) for x in (0.85, 0.35, 0.25)]
    v1, v2 = vec(-speed, speed), vec(-speed, speed)
    pe = [6.371e6 * x for x in (0.95, 0.2, 0.1)]
    ve = [0.0, 0.0, 0.0] if k % 3 == 0 else vec(-300, 300)
    ps = [6.371e6 * x for x in (0.9, 0.35, 0.15)]
    vs = [0.0, 0.0, 0.0] if k % 3 != 2 else vec(-30, 30)
    fup = rng.uniform(0.1e9, 14e9)
    fdn = fup if k % 4 == 3 else rng.uniform(0.1e9, 14e9)
    L1 = path(pe, ve, ps, vs, p1, v1, mpf(0)); L2 = path(pe, ve, ps, vs, p2, v2, mpf(0))
    d1 = diff(lambda t: path(pe, ve, ps, vs, p1, v1, t), 0); d2 = diff(lambda t: path(pe, ve, ps, vs, p2, v2, t), 0)
    fd = fdoa(pe, ve, ps, vs, p1, v1, p2, v2, fup, fdn)
    cases.append({'pe': pe, 've': ve, 'ps': ps, 'vs': vs, 'p1': p1, 'v1': v1, 'p2': p2, 'v2': v2, 'fUpHz': fup, 'fDownHz': fdn,
                  'pathPrimaryM': str(L1), 'pathAdjacentM': str(L2), 'tdoaS': str((L1 - L2) / C),
                  'pathRatePrimary': str(d1), 'pathRateAdjacent': str(d2),
                  'fdoaHz': str(fd)})
# reviewer C-band GEO case: fixed emitter and station, GEO relays drifting at metre-per-second rates
cb = dict(pe=[6.378e6, 0.0, 0.0], ve=[0.0] * 3, ps=[6.0e6, 2.0e6, 0.5e6], vs=[0.0] * 3,
          p1=[4.2164e7, 0.0, 0.0], v1=[1.5, 2.5, 0.8],
          p2=[4.2164e7 * float(mp.cos(mpf('0.035'))), 4.2164e7 * float(mp.sin(mpf('0.035'))), 0.0], v2=[-0.7, 0.4, -2.2])
cb_fdoa = fdoa(cb['pe'], cb['ve'], cb['ps'], cb['vs'], cb['p1'], cb['v1'], cb['p2'], cb['v2'], 6e9, 3.775e9)
cb_equal = fdoa(cb['pe'], cb['ve'], cb['ps'], cb['vs'], cb['p1'], cb['v1'], cb['p2'], cb['v2'], 6e9, 6e9)
cb.update({'fUpHz': 6e9, 'fDownHz': 3.775e9, 'fdoaHz': str(cb_fdoa), 'fdoaEqualHz': str(cb_equal)})
print('C-band FDOA Hz', mp.nstr(cb_fdoa, 15), 'equal-frequency (6 GHz both)', mp.nstr(cb_equal, 15))
pathlib.Path(__file__).with_name('tdoa-fdoa-relayed-reference.json').write_text(json.dumps({'cases': cases, 'cband': cb}, indent=1) + '\n')
print('cases', len(cases))
