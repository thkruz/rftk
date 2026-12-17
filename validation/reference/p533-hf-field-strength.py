"""Independent reference for the field-strength assembly of ITU-R P.533-14 (equations 17, 18, 19, 28, the L_h selection
of section 5.2.2 / Table 2 and the dipole geomagnetic latitude).

Run: python -I validation/reference/p533-hf-field-strength.py   (needs mpmath)

Typed from the rendered Recommendation (printed pp. 11-13 and 15-16). No rftk code and no ITU reference code is used.
The selection logic is written with explicit bin edges and month lists, not formulas, so it does not share structure with
the implementation. Rules of the selection (owner rulings, which follow the ITU SG3 reference implementation
MedianSkywaveFieldStrengthShort.c, lines 128-129, 198-200, 364-368, 1030, 1092-1096 and 1128, commit
82017594a1c6cacfaa7e86954c4ae7b3a5825a3d; that is SG3's implementation and its header refers to P.533-12):
  - the season of a control point comes from the hemisphere of its GEOGRAPHIC latitude (the equator counts as north);
  - the loss band comes from the absolute GEOMAGNETIC latitude, 0 dB below 42.5 deg;
  - one mid-path local time is used for every control point;
  - a control point below 42.5 deg stays in the mean as 0 dB.

Public output (p533-hf-field-strength-reference.json): the lookup is exercised on a SYNTHETIC table of made-up values
(100 dB and above, deliberately outside the range of any real table). The printed Table 2 is third-party data and is not in
the repository: when RFTK_PRIVATE_DATA names the private data set, the 22 printed cells transcribed there
(test/fixtures/p533-14-table2-cells.json, read as input) are evaluated with the same scenarios and the expected values
written to <private>/validation/reference/p533-hf-table2-private-reference.json (digests in
validation/private-data.sha256.json).
"""
import json, os, random, pathlib
from mpmath import mp, mpf, sin, cos, asin, log10, pi

mp.dps = 40
here = pathlib.Path(__file__).resolve().parent

LAT_EDGES = [42.5, 47.5, 52.5, 57.5, 62.5, 67.5, 72.5, 77.5]
TIME_STARTS = [1, 4, 7, 10, 13, 16, 19, 22]
N_MONTHS = {'winter': [12, 1, 2], 'equinox': [3, 4, 5, 9, 10, 11], 'summer': [6, 7, 8]}
S_MONTHS = {'winter': [6, 7, 8], 'equinox': [3, 4, 5, 9, 10, 11], 'summer': [12, 1, 2]}
SEASONS = ['winter', 'equinox', 'summer']

# Synthetic table: every cell made up (100.000 to 160.000 dB) from a seeded generator, so a wrong bin cannot return the
# right value by chance and nothing here is a printed value.
srng = random.Random(20261216)
SYNTH = {(part, season, lo, ts): round(srng.uniform(100, 160), 3)
         for part in ('short', 'long') for season in SEASONS for lo in LAT_EDGES for ts in TIME_STARTS}
assert len(SYNTH) == 2 * 3 * 8 * 8 and len(set(SYNTH.values())) > 370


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
        if s <= t < s + 3:
            return s
        if s == 22 and (t >= 22 or t < 1):
            return 22
    raise AssertionError(t)


def hemi_of(lat):
    return 'N' if lat >= 0 else 'S'


def season_of(month, lat):
    tab = N_MONTHS if hemi_of(lat) == 'N' else S_MONTHS
    for k, v in tab.items():
        if month in v:
            return k


def lh_point(cell, range_km, month, lat, g, t):
    lo = lat_bin(g)
    if lo is None:
        return 0.0
    part = 'short' if range_km <= 2500 else 'long'
    return cell[(part, season_of(month, lat), lo, time_bin(t))]


def scenarios(cell, seed):
    global rng
    rng = random.Random(seed)
    keys = list(cell.keys())
    points = []
    for _ in range(200):
        part, season, lo, ts = rng.choice(keys)
        month = rng.choice(N_MONTHS[season] + S_MONTHS[season])
        # the geographic latitude gives the season for this month; geomagnetic latitude is drawn independently of it
        lat = rng.choice([0.0, rng.uniform(0, 90), -rng.uniform(1e-6, 90)])
        if season_of(month, lat) != season:
            lat = -lat if lat != 0 else -1.0
        assert season_of(month, lat) == season
        hi = 90.0 if lo == 77.5 else lo + 5
        g = rng.choice([lo, rng.uniform(lo, hi - 1e-9)]) * rng.choice([1, -1])
        t = rng.choice([float(ts), rng.uniform(ts, ts + 3 - 1e-9)])
        if ts == 22 and rng.random() < 0.4:
            t = rng.uniform(0, 1 - 1e-9)
        t += rng.choice([0, 24, -24])
        rk = rng.uniform(100, 2500) if part == 'short' else rng.uniform(2500.0001, 9000)
        points.append(dict(part=part, month=month, lat=lat, g=g, t=t, rangeKm=rk,
                           lhDb=lh_point(cell, rk, month, lat, g, t)))
    edge = []
    for (rk, mo, lat, g, t) in [(2500, 1, 50.0, 62.5, 4.0), (2500.0001, 1, 50.0, 62.5, 4.0), (1000, 7, -33.0, -62.5, 7.0),
                                (1000, 7, 50.0, 62.5, 7.0), (1000, 4, 50.0, 67.5, 7.0), (1000, 12, 50.0, 42.5, 22.0),
                                (1000, 12, 50.0, 42.5, 0.5), (1000, 12, 50.0, 42.4999, 3.0), (1000, 1, 50.0, 90.0, 2.0),
                                # equator counts as north; geographic and geomagnetic hemisphere disagree
                                (1000, 1, 0.0, 62.5, 4.0), (1000, 1, -0.0001, 62.5, 4.0), (1000, 1, 40.0, -62.5, 4.0),
                                (1000, 7, -40.0, 62.5, 10.0)]:
        try:
            v = lh_point(cell, rk, mo, lat, g, t)
        except KeyError:
            continue  # cell not transcribed
        edge.append(dict(rangeKm=rk, month=mo, lat=lat, g=g, t=t, lhDb=v))
    zero = [dict(rangeKm=rk, month=mo, lat=lat, g=g, t=t, lhDb=0.0) for rk, mo, lat, g, t in
            [(1000, 1, 70.0, 42.4999, 3.0), (5000, 7, -30.0, -30.0, 12.0), (1000, 4, 0.0, 0.0, 22.0),
             (7000, 12, -60.0, -42.49, 5.0), (1000, 1, 70.0, -10.0, 3.0)]]
    means = []
    for _ in range(60):
        k = rng.randint(1, 5)
        part = rng.choice(['short', 'long'])
        month = rng.randint(1, 12)
        rk = rng.uniform(100, 2500) if part == 'short' else rng.uniform(2500.0001, 9000)
        tmid = rng.uniform(0, 24)
        pts = []
        for _j in range(k):
            if rng.random() < 0.25:  # below 42.5 deg geomagnetic: stays in the mean as 0 dB
                pts.append(dict(lat=rng.uniform(-90, 90), g=rng.uniform(-42.4, 42.4)))
                continue
            opts = [c for c in keys if c[0] == part and c[3] == time_bin(tmid)]
            if not opts:
                pts.append(dict(lat=rng.uniform(-90, 90), g=rng.uniform(-42.4, 42.4)))
                continue
            _p, season, lo, _ts = rng.choice(opts)
            lat = rng.choice([rng.uniform(0, 90), -rng.uniform(1e-6, 90)])
            # keep only points whose (month, geographic latitude) season matches a transcribed cell
            lo_g = None
            for c in opts:
                if c[1] == season_of(month, lat):
                    lo_g = c[2]
                    break
            if lo_g is None:
                pts.append(dict(lat=rng.uniform(-90, 90), g=rng.uniform(-42.4, 42.4)))
                continue
            lo_pick = [c[2] for c in opts if c[1] == season_of(month, lat)]
            lo = rng.choice(lo_pick)
            g = rng.uniform(lo, (90.0 if lo == 77.5 else lo + 5) - 1e-9) * rng.choice([1, -1])
            pts.append(dict(lat=lat, g=g))
        vals = [lh_point(cell, rk, month, p['lat'], p['g'], tmid) for p in pts]
        means.append(dict(rangeKm=rk, month=month, midPathT=tmid, points=pts,
                          lhDb=str(sum(mpf(v) for v in vals) / len(vals))))
    return dict(points=points, edge=edge, zero=zero, means=means)


rng = None
pub = scenarios(SYNTH, 5335)
pub['table'] = [dict(part=a, season=b, latLowerDeg=c, timeStartHour=d, valueDb=v) for (a, b, c, d), v in SYNTH.items()]

priv_dir = os.environ.get('RFTK_PRIVATE_DATA')
if priv_dir:
    # The 22 printed Table 2 cells are transcribed by hand into the private data set (input, never written here); the same
    # scenarios as above are evaluated on them and the expected values are written next to them.
    pd = pathlib.Path(priv_dir)
    fx = json.loads((pd / 'test' / 'fixtures' / 'p533-14-table2-cells.json').read_text())
    cell = {(c['part'], c['season'], c['latLowerDeg'], c['timeStartHour']): c['valueDb'] for c in fx['cells']}
    assert len(cell) == 22
    (pd / 'validation' / 'reference' / 'p533-hf-table2-private-reference.json').write_text(
        json.dumps(scenarios(cell, 5336), indent=1) + '\n')

# eq 19, 18, 17, 28 (own generator, so the output does not depend on whether the private set is present)
rng = random.Random(7001)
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
out.write_text(json.dumps(dict(table=pub['table'], points=pub['points'], edge=pub['edge'], zero=pub['zero'], means=pub['means'],
                               slant=slant, assemble=assemble, combine=combine, geomag=geomag), indent=1) + '\n')
print(len(pub['points']), len(pub['edge']), len(pub['zero']), len(pub['means']))
