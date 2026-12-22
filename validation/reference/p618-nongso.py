"""Independent reference for test/nongso-statistics.test.ts (ITU-R P.618-14 section 8, steps a to f).

Run: python -I validation/reference/p618-nongso.py
Written from the Recommendation text: bin the record into increments between the minimum and maximum operating
elevation, at each time step use the highest usable elevation (satellite path diversity), percentage of the whole time
per increment, then sum visible% x exceedance% / 100. Exact rational arithmetic (fractions); the exceedance function is
the rational 100 / (1 + el / 10) so no transcendental function enters the expected value.
"""
import json
import pathlib
import random
from fractions import Fraction as F

rng = random.Random(618008)


def run(steps, lo, hi, inc, selection):
    lo, hi, inc = F(lo), F(hi), F(inc)
    edges = [lo]
    while edges[-1] < hi:
        edges.append(min(edges[-1] + inc, hi))
    nbin = len(edges) - 1
    acc = [F(0)] * nbin
    unserved = F(0)
    total = F(0)
    for w, els in steps:
        w = F(w)
        total += w
        usable = [F(e) for e in els if lo <= F(e) <= hi]
        if not usable:
            unserved += w
            continue
        best = max(usable)
        # interval [edge_k, edge_k+1); the last interval is closed at hi
        for k in range(nbin):
            if edges[k] <= best < edges[k + 1] or (k == nbin - 1 and best == edges[k + 1]):
                acc[k] += w
                break
    vis = [100 * a / total for a in acc]
    centers = [(edges[k] + edges[k + 1]) / 2 for k in range(nbin)]
    exc = [100 / (1 + c / 10) for c in centers]
    totalExc = sum(v * e / 100 for v, e in zip(vis, exc))
    return {
        'lower': [float(e) for e in edges[:-1]],
        'upper': [float(e) for e in edges[1:]],
        'visible': [float(v) for v in vis],
        'unserved': float(100 * unserved / total),
        'exceedanceTotal': float(totalExc),
    }


cases = []
for i in range(30):
    lo = rng.choice([0, 5, 10, 12.5, 20])
    hi = rng.choice([60, 75, 90, 87.5])
    inc = rng.choice([1, 2.5, 5, 7.5, 10])
    nsat = rng.randint(1, 5)
    steps = []
    for _ in range(rng.randint(40, 200)):
        if i % 3 == 0:
            # exact binary fractions, including values on boundaries and at the limits
            els = [rng.choice([lo, hi, lo + inc, lo + 2 * inc, 30.0, 45.0, rng.randint(0, 360) / 4]) for _ in range(rng.randint(0, nsat))]
        else:
            els = [rng.uniform(-10, 100) for _ in range(rng.randint(0, nsat))]
        steps.append((rng.choice([1, 1, 2, 5, 0.5]), els))
    res = run(steps, lo, hi, inc, 'highest')
    cases.append({'lo': lo, 'hi': hi, 'inc': inc, 'steps': [{'w': w, 'els': e} for w, e in steps], **res})

out = pathlib.Path(__file__).with_name('p618-nongso-reference.json')
out.write_text(json.dumps({'cases': cases}, indent=1) + '\n')
print(len(cases), 'cases', sum(1 for c in cases if c['unserved'] > 0), 'with unserved time')
