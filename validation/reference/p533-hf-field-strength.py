"""Independent reference for the field-strength assembly of ITU-R P.533-14 (equations 17, 18, 19, 28, the L_h selection
of section 5.2.2 / Table 2 and the dipole geomagnetic latitude).

Run: python -I validation/reference/p533-hf-field-strength.py   (needs mpmath)

Typed from the rendered Recommendation (printed pp. 11-13 and 15-16). No rftk code and no ITU reference code (which
follows P.533-12) is used. Only the 22 Table 2 cells that the tests need are transcribed (CELLS below); they are also
written to test/fixtures/p533-14-table2-cells.json. The selection logic is written with explicit bin edges and month
lists, not formulas, so it does not share structure with the implementation.
"""
import json, random, pathlib
from mpmath import mp, mpf, sin, cos, asin, log10, pi

mp.dps = 40
here = pathlib.Path(__file__).resolve().parent

# (part a = 'short' <= 2500 km, b = 'long' > 2500 km; season; lower latitude edge; local time start hour) -> dB
CELLS = [
    ('short', 'winter', 77.5, 1, 2.0), ('short', 'winter', 62.5, 4, 16.0), ('short', 'winter', 67.5, 7, 12.8),
    ('short', 'winter', 42.5, 22, 0.3), ('short', 'winter', 52.5, 10, 0.3),
    ('short', 'equinox', 67.5, 7, 21.4), ('short', 'equinox', 62.5, 19, 10.9), ('short', 'equinox', 42.5, 13, 0.7),
    ('short', 'equinox', 77.5, 22, 3.3),
    ('short', 'summer', 62.5, 7, 9.0), ('short', 'summer', 72.5, 16, 4.2), ('short', 'summer', 42.5, 1, 0.8),
    ('short', 'summer', 77.5, 19, 4.2),
    ('long', 'winter', 62.5, 22, 10.0), ('long', 'winter', 67.5, 22, 9.6), ('long', 'winter', 77.5, 13, 0.0),
    ('long', 'winter', 52.5, 16, 1.0),
    ('long', 'equinox', 62.5, 10, 9.0), ('long', 'equinox', 47.5, 4, 0.6),
    ('long', 'summer', 62.5, 4, 8.5), ('long', 'summer', 57.5, 16, 1.6), ('long', 'summer', 42.5, 10, 0.3),
]
assert len(CELLS) == 22
LAT_EDGES = [42.5, 47.5, 52.5, 57.5, 62.5, 67.5, 72.5, 77.5]
TIME_STARTS = [1, 4, 7, 10, 13, 16, 19, 22]
N_MONTHS = {'winter': [12, 1, 2], 'equinox': [3, 4, 5, 9, 10, 11], 'summer': [6, 7, 8]}
S_MONTHS = {'winter': [6, 7, 8], 'equinox': [3, 4, 5, 9, 10, 11], 'summer': [12, 1, 2]}
cell = {(a, b, c, d): v for a, b, c, d, v in CELLS}

pathlib.Path(here.parent.parent / 'test' / 'fixtures' / 'p533-14-table2-cells.json').write_text(json.dumps(
    {'source': 'Recommendation ITU-R P.533-14, Table 2 (printed pp. 15-16), transcribed cells only',
     'latitudeEdges': LAT_EDGES, 'timeStarts': TIME_STARTS,
     'cells': [{'part': a, 'season': b, 'latLowerDeg': c, 'timeStartHour': d, 'valueDb': v} for a, b, c, d, v in CELLS]},
    indent=1) + '\n')


def lat_bin(g):
    g = abs(g)
    if g < 42.5:
        return None
    lo = None
    for e in LAT_EDGES:
        if g >= e:
            lo = e
    return lo


def time_bin(t):
    t = t % 24
    for s in TIME_STARTS:
        e = s + 3
        if s <= t < e:
            return s
        if s == 22 and (t >= 22 or t < 1):
            return 22
    raise AssertionError(t)


def season_of(month, hemi):
    tab = N_MONTHS if hemi == 'N' else S_MONTHS
    for k, v in tab.items():
        if month in v:
            return k


def lh_point(range_km, month, hemi, g, t):
    lo = lat_bin(g)
    if lo is None:
        return 0.0
    part = 'short' if range_km <= 2500 else 'long'
    return cell[(part, season_of(month, hemi), lo, time_bin(t))]


rng = random.Random(5335)
cell_list = list(cell.keys())


def pick_point():
    part, season, lo, ts = rng.choice(cell_list)
    hemi = rng.choice('NS')
    month = rng.choice((N_MONTHS if hemi == 'N' else S_MONTHS)[season])
    hi = 90.0 if lo == 77.5 else lo + 5
    g = rng.choice([lo, rng.uniform(lo, hi - 1e-9)]) * rng.choice([1, -1])
    t = rng.choice([float(ts), rng.uniform(ts, ts + 3 - 1e-9)])
    if ts == 22 and rng.random() < 0.4:
        t = rng.uniform(0, 1 - 1e-9)
    t += rng.choice([0, 24, -24])
    rk = rng.uniform(100, 2500) if part == 'short' else rng.uniform(2500.0001, 9000)
    return dict(part=part, hemi=hemi, month=month, g=g, t=t, rangeKm=rk)


points = []
for _ in range(200):
    p = pick_point()
    p['lhDb'] = lh_point(p['rangeKm'], p['month'], p['hemi'], p['g'], p['t'])
    points.append(p)
# explicit edge and zero cases
edge = []
for (rk, mo, hm, g, t) in [(2500, 1, 'N', 62.5, 4.0), (2500.0001, 1, 'N', 62.5, 4.0), (1000, 7, 'S', -62.5, 7.0),
                           (1000, 7, 'N', 62.5, 7.0), (1000, 4, 'N', 67.5, 7.0), (1000, 12, 'N', 42.5, 22.0),
                           (1000, 12, 'N', 42.5, 0.5), (1000, 12, 'N', 42.4999, 3.0), (1000, 1, 'N', 90.0, 2.0)]:
    try:
        v = lh_point(rk, mo, hm, g, t)
    except KeyError:
        continue  # cell not transcribed
    edge.append(dict(rangeKm=rk, month=mo, hemi=hm, g=g, t=t, lhDb=v))
zero = [dict(rangeKm=rk, month=mo, hemi='N', g=g, t=t, lhDb=0.0) for rk, mo, g, t in
        [(1000, 1, 42.4999, 3.0), (5000, 7, -30.0, 12.0), (1000, 4, 0.0, 22.0), (7000, 12, -42.49, 5.0)]]

# mean over control points: points share range and month
means = []
for _ in range(60):
    k = rng.randint(1, 5)
    part = rng.choice(['short', 'long'])
    month_season = rng.choice(['winter', 'equinox', 'summer'])
    rk = rng.uniform(100, 2500) if part == 'short' else rng.uniform(2500.0001, 9000)
    month = rng.choice(N_MONTHS[month_season])
    pts = []
    for _j in range(k):
        if rng.random() < 0.2:
            pts.append(dict(hemi='N', g=rng.uniform(-42.4, 42.4), t=rng.uniform(0, 24)))
            continue
        # choose a cell of the given part whose season is reachable for the (hemi, month) pair
        hemi = rng.choice('NS')
        season = season_of(month, hemi)
        opts = [c for c in cell_list if c[0] == part and c[1] == season]
        if not opts:
            hemi = 'N'
            season = season_of(month, hemi)
            opts = [c for c in cell_list if c[0] == part and c[1] == season]
        _p, _s, lo, ts = rng.choice(opts)
        g = rng.uniform(lo, (90.0 if lo == 77.5 else lo + 5) - 1e-9) * rng.choice([1, -1])
        pts.append(dict(hemi=hemi, g=g, t=rng.uniform(ts, ts + 3 - 1e-9)))
    vals = [lh_point(rk, month, p['hemi'], p['g'], p['t']) for p in pts]
    means.append(dict(rangeKm=rk, month=month, points=pts, lhDb=str(sum(mpf(v) for v in vals) / len(vals))))

# eq 19, 18, 17, 28
R0 = mpf(6371)
slant = []
for _ in range(40):
    n = rng.randint(1, 6)
    d = rng.uniform(300, 4000)
    delta = rng.uniform(0, 40)
    half = mpf(d) / (2 * R0)
    pp = 2 * R0 * sum(sin(half) / cos(mpf(delta) * pi / 180 + half) for _i in range(n))
    slant.append(dict(d=d, n=n, deltaDeg=delta, pKm=str(pp)))
assemble = []
for _ in range(60):
    f = rng.uniform(3, 30); pt = rng.uniform(-10, 20); gt = rng.uniform(-5, 20); pp = rng.uniform(500, 12000)
    li, lm, lg, lh, lz = (rng.uniform(0, 40), rng.uniform(0, 60), rng.uniform(0, 10), rng.uniform(0, 20), rng.uniform(0, 12))
    lb = 32.45 + 20 * log10(mpf(f)) + 20 * log10(mpf(pp)) + mpf(li) + mpf(lm) + mpf(lg) + mpf(lh) + mpf(lz)
    ew = mpf('136.6') + mpf(pt) + mpf(gt) + 20 * log10(mpf(f)) - lb
    assemble.append(dict(f=f, pt=pt, gt=gt, pPrime=pp, li=li, lm=lm, lg=lg, lh=lh, lz=lz, lbDb=str(lb), ewDb=str(ew)))
combine = []
for _ in range(40):
    k = rng.randint(1, 8)
    modes = [dict(e=rng.uniform(-20, 60), screened=rng.random() < 0.35) for _j in range(k)]
    live = [m for m in modes if not m['screened']]
    if not live:
        modes[0]['screened'] = False
        live = [modes[0]]
    es = 10 * log10(sum(mpf(10) ** (mpf(m['e']) / 10) for m in live))
    combine.append(dict(modes=modes, esDb=str(es)))
# dipole geomagnetic latitude, pole 78.5 N 68.2 W
geomag = []
for _ in range(60):
    la, lo = rng.uniform(-90, 90), rng.uniform(-180, 180)
    lp, lop = mpf('78.5') * pi / 180, mpf('-68.2') * pi / 180
    s = sin(mpf(la) * pi / 180) * sin(lp) + cos(mpf(la) * pi / 180) * cos(lp) * cos(mpf(lo) * pi / 180 - lop)
    geomag.append(dict(lat=la, lon=lo, gnDeg=str(asin(s) * 180 / pi)))

out = here / 'p533-hf-field-strength-reference.json'
out.write_text(json.dumps(dict(points=points, edge=edge, zero=zero, means=means, slant=slant, assemble=assemble,
                               combine=combine, geomag=geomag), indent=1) + '\n')
print(len(points), len(edge), len(zero), len(means))
