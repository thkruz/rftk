"""References for test/p3dish-composite.test.ts (Phase 3, dishPatternGainDbi and dishPointingLossDb: IMPLEMENTATION correctness).
Writes dish-composite-p3-reference.json.

Run (pinned environment: validation/requirements.txt):
    python -I validation/reference/dish-composite-p3.py

Nothing here imports or calls rftk. Everything is evaluated in mpmath at 50 digits from the exact double inputs, written
from the documented composite (docs/validation/derivations.md "dish-composite") and the component sources, read from the
ITU PDFs on 2026-12-14:
- main lobe, ITU-R S.672-4 recommends 1 eq. (1): G = Gm - 3 (psi/psi_b)^2, psi_b = theta3 / 2, so Gm - 12 (theta/theta3)^2;
- first side lobe, ITU-R F.699-6 recommends 2.1 and 2.2: G1 = 2 + 15 log10(D/lambda);
- ITU-R S.580-6 recommends 1 and Note 5, written LITERALLY as a piecewise function: 29 - 25 log10(t) for t <= 20,
  -3.5 for 20 < t <= 26.3, 32 - 25 log10(t) for 26.3 < t < 48, -10 for t >= 48;
- ITU-R S.465-6 recommends 2, literally: 32 - 25 log10(t) for t < 48, -10 for t >= 48;
- composite: G = min(P, max(ML, min(G1, envelope))), and G = P at t = 0;
- default envelope: S.580 when D/lambda >= 50 else S.465 (S.580-6 Note 3). D/lambda is evaluated in IEEE doubles as
  D / (c / f), because that is what the rule says and a tie at exactly 50 depends on the rounding.
Wavelength is c / f with c = 299792458 m/s (exact).

Case grid: a set of dishes (one per regime that needs one), angles on a log grid, every branch boundary and
the neighbours of each at relative offsets of 1e-9 and one ulp, and every crossing between two pieces (found by bisection
in mpmath on the sign change of the difference of the two pieces). Continuity records give the jump predicted by mpmath
across each crossing and each envelope joint.
"""
import json
import math
import os

from mpmath import mp, mpf, log10 as mlog10

mp.dps = 50
OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "dish-composite-p3-reference.json")
C = 299792458


def env_s580(t):
    t = mpf(t)
    if t <= 20:
        return 29 - 25 * mlog10(t), "s580:near"
    if t <= mpf(26.3):
        return mpf("-3.5"), "s580:flat"
    if t < 48:
        return 32 - 25 * mlog10(t), "s580:s465form"
    return mpf(-10), "s580:far"


def env_s465(t):
    t = mpf(t)
    if t < 48:
        return 32 - 25 * mlog10(t), "s465:formula"
    return mpf(-10), "s465:far"


def g1(d, f):
    return 2 + 15 * mlog10(mpf(d) * mpf(f) / C)


def ml(p, t, bw):
    return mpf(p) - 12 * (mpf(t) / mpf(bw)) ** 2


def default_env(d, f):
    return "s580" if d / (C / f) >= 50 else "s465"  # IEEE double arithmetic, as the documented rule


def composite(p, t, bw, d, f, env):
    """Returns (gain, regime label)."""
    p = mpf(p)
    if t == 0:
        return p, "axis"
    e, elabel = (env_s580(t) if env == "s580" else env_s465(t))
    m = ml(p, t, bw)
    g = g1(d, f)
    floor, floor_label = (g, "g1") if g < e else (e, elabel)
    inner, which = (m, "mainlobe") if m >= floor else (floor, floor_label)
    if inner >= p:
        return p, "peak:" + ("mainlobe" if which == "mainlobe" else which)
    return inner, which


# dishes: (name, peak dBi, theta3 deg, D m, f Hz)
def dish_for_ratio(name, ratio, f, p, bw):
    lam = C / f
    return (name, p, bw, ratio * lam, f)


DISHES = [
    ("c-band-9m", 50.0, 0.58, 9.0, 4e9),  # D/lambda = 120.1, S.580 default
    ("ratio-20", 35.0, 3.5, 0.3, 20e9),  # D/lambda = 20.0, S.465 default
    ("ratio-1000", 70.0, 0.07, 1000 * (C / 12e9), 12e9),  # D/lambda = 1000
    ("tiny-g1-below-minus10", 3.0, 80.0, 0.1 * (C / 1e9), 1e9),  # D/lambda = 0.1, G1 = -13 dBi
    ("peak-below-floor", 20.0, 0.58, 9.0, 4e9),  # peak 20 dBi: the cap binds wherever the floor exceeds 20
    ("ratio-5", 22.0, 12.0, 5 * (C / 5e9), 5e9),  # D/lambda = 5, G1 = 12.5
    ("peak-below-minus10", -20.0, 5.0, 9.0, 4e9),  # peak below the -10 dBi far floor
]
# exact D/lambda = 50 ties and neighbours (decided in IEEE doubles)
f50 = 1e9
lam50 = C / f50
d50 = 50 * lam50
DISHES.append(("ratio-50-tie", 40.0, 1.4, d50, f50))
DISHES.append(("ratio-50-below", 40.0, 1.4, math.nextafter(d50, 0), f50))
DISHES.append(("ratio-50-above", 40.0, 1.4, math.nextafter(d50, 1e9), f50))

ANGLE_BREAKS = [mpf(1), mpf(20), mpf("26.3"), mpf(48), mpf(10) ** (mpf(42) / 25)]


def near(x):
    """x, its double, and neighbours at one ulp and relative 1e-9 (as exact doubles)."""
    x0 = float(x)
    out = {x0, math.nextafter(x0, 0), math.nextafter(x0, 1e9)}
    out.add(x0 * (1 - 1e-9))
    out.add(x0 * (1 + 1e-9))
    return out


def piece_values(p, t, bw, d, f):
    return {
        "ml": ml(p, t, bw),
        "g1": g1(d, f),
        "e580": env_s580(t)[0],
        "e465": env_s465(t)[0],
        "peak": mpf(p),
    }


PAIRS = [("ml", "g1"), ("ml", "e580"), ("ml", "e465"), ("g1", "e580"), ("g1", "e465"), ("peak", "e580"), ("peak", "e465"), ("peak", "g1"), ("ml", "peak")]


def crossings(p, bw, d, f):
    """Angles (mpf) where one piece crosses another, by log-grid scan and bisection. Skips the envelope's own steps."""
    grid = [mpf(10) ** (mpf(i) / 40 - 6) for i in range(0, 40 * 8 + 1)]  # 1e-6 .. 1e2 deg
    found = []
    for a, b in PAIRS:
        prev = None
        for t in grid:
            v = piece_values(p, t, bw, d, f)
            s = v[a] - v[b]
            if prev is not None and (prev[1] > 0) != (s > 0) and prev[1] != 0 and s != 0:
                lo, hi = prev[0], t
                slo = prev[1]
                for _ in range(200):
                    mid = (lo + hi) / 2
                    vm = piece_values(p, mid, bw, d, f)
                    sm = vm[a] - vm[b]
                    if (sm > 0) == (slo > 0):
                        lo = mid
                    else:
                        hi = mid
                found.append((a + "~" + b, (lo + hi) / 2))
            prev = (t, s)
    return found


cases = []
continuity = []
seen = set()


def add_case(name, p, bw, d, f, t, env_arg):
    key = (name, t, env_arg)
    if key in seen or t < 0:
        return
    seen.add(key)
    env = env_arg if env_arg else default_env(d, f)
    g, regime = composite(p, t, bw, d, f, env)
    cases.append({
        "dish": name, "peakGainDbi": p, "beamwidthDeg": bw, "diameterM": d, "frequencyHz": f,
        "offAxisDeg": t, "envelope": env_arg, "effectiveEnvelope": env,
        "sliver": bool(t > 26.3 and t < 26.302679918953817 and env == "s580" or t > 47.863009232263835 and t < 48),
        "regime": regime, "expectedGainDbi": float(g), "expectedLossDb": float(mpf(p) - g),
    })


for name, p, bw, d, f in DISHES:
    angles = {0.0}
    for i in range(0, 41):
        angles.add(float(mpf(10) ** (mpf(i) / 4 - 5)))  # 1e-5 .. 1e5 deg
    for a in (0.0005, 0.01, 0.1, 0.29, 0.58, 1.0, 2.0, 5.0, 10.0, 90.0, 180.0, 360.0):
        angles.add(a)
    for x in ANGLE_BREAKS:
        angles |= near(x)
    xs = crossings(p, bw, d, f)
    for label, x in xs:
        angles |= near(x)
        for env in ("s580", "s465"):
            lo, hi = x * (1 - mpf("1e-9")), x * (1 + mpf("1e-9"))
            gl, _ = composite(p, float(lo), bw, d, f, env)
            gh, _ = composite(p, float(hi), bw, d, f, env)
            continuity.append({
                "dish": name, "join": label, "envelope": env, "angleDeg": float(x),
                "lowDeg": float(lo), "highDeg": float(hi),
                "expectedLow": float(gl), "expectedHigh": float(gh), "jumpDb": float(gh - gl),
            })
    # envelope joints
    for x in (mpf(20), mpf("26.3"), mpf(48)):
        for env in ("s580", "s465"):
            lo, hi = float(x) * (1 - 1e-12), float(x) * (1 + 1e-12)
            gl, _ = composite(p, lo, bw, d, f, env)
            gh, _ = composite(p, hi, bw, d, f, env)
            continuity.append({
                "dish": name, "join": "envelope-joint", "envelope": env, "angleDeg": float(x),
                "lowDeg": lo, "highDeg": hi,
                "expectedLow": float(gl), "expectedHigh": float(gh), "jumpDb": float(gh - gl),
            })
    for t in sorted(angles):
        for env_arg in (None, "s580", "s465"):
            add_case(name, p, bw, d, f, t, env_arg)

# envelope components at their own joints (literal piecewise), for the clamp-versus-literal differences
envelope_points = []
for t in sorted({0.001, 0.5, 1.0, 5.0, 19.999, 20.0, 20.0000001, 23.0, 26.0, 26.3, 26.3001, 26.3013, 26.3026, 26.31, 30.0, 40.0, 47.0, 47.86, float(mpf(10) ** (mpf(42) / 25)), 47.9, 47.99, 48.0, 48.0000001, 60.0, 180.0}):
    envelope_points.append({"offAxisDeg": t, "s580": float(env_s580(t)[0]), "s465": float(env_s465(t)[0])})

# derived constants (mpmath)
constants = {
    "s580StepAt20Db": float(mpf("-3.5") - (29 - 25 * mlog10(20))),
    "s465At48FormulaDb": float(32 - 25 * mlog10(48)),
    "s465ClampAngleDeg": float(mpf(10) ** (mpf(42) / 25)),
    "s580FormulaAt26p3Db": float(32 - 25 * mlog10(mpf("26.3"))),
    "s580FlatEndsAtDeg": float(mpf(10) ** (mpf("35.5") / 25)),
}

json.dump({"constants": constants, "envelopePoints": envelope_points, "cases": cases, "continuity": continuity}, open(OUT, "w"), separators=(",", ":"))
print(len(cases), "cases", len(continuity), "continuity records")
regimes = {}
for c in cases:
    regimes[c["regime"] + "|" + c["effectiveEnvelope"]] = regimes.get(c["regime"] + "|" + c["effectiveEnvelope"], 0) + 1
for k in sorted(regimes):
    print(k, regimes[k])
print(constants)
