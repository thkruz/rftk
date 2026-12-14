"""Independent reference for test/amplifier-datasheet.test.ts (amplifierFromDatasheet).
Run: python -I validation/benchmarks/amplifier-datasheet.py validation/fixtures/amplifier-datasheet.json

Nothing here imports rftk or uses the closed forms in src/amplifier. The datasheet is read as a set of requirements on a
curve from the printed equations (C. Rapp, ESA SP-332, 1991: eq. (11) Saleh AM/AM, eq. (14) Rapp SSPA), and the free
curve parameters are root-found (mpmath, 40 digits, bracketed bisection) so that the curve meets them:
  small-signal power gain = G; output power at 1 dB gain compression = P1dB (output-referred); Rapp: saturated output = Psat.
Saleh has two parameters (aA, bA); aA is fixed by G and bA by P1dB, so the saturated output (the peak) follows. The 1 dB
compression input of a trial curve is itself root-found on the curve (never taken from a formula).
Parameter conversion (docs/validation/derivations.md#amplifier-curves): v = 10^(G/20), A0 = sqrt(10^(Psat/10)).
"""
import json, sys
from mpmath import mp, mpf, sqrt, log10, findroot

mp.dps = 40
db = lambda p: 10 * log10(p)
mw = lambda d: mpf(10) ** (mpf(d) / 10)


def saleh_amp(r, v, bA): return v * r / (1 + bA * r * r)
def rapp_amp(r, v, a0, p): return v * r / (1 + (v * r / a0) ** (2 * p)) ** (1 / (2 * p))


def bisect(f, lo, hi, n=200):
    flo = f(lo)
    for _ in range(n):
        mid = (lo + hi) / 2
        fm = f(mid)
        if (fm > 0) == (flo > 0): lo, flo = mid, fm
        else: hi = mid
    return (lo + hi) / 2


def p1db_point(amp, v):
    """Input amplitude r (sqrt mW) where gain compression is 1 dB on the rising branch, found on the curve."""
    comp = lambda lr: -(db((amp(mpf(10) ** lr) / mpf(10) ** lr) ** 2) - db(v * v)) - 1  # lr = log10 r
    lr = bisect(comp, mpf(-12), mpf(3))
    r = mpf(10) ** lr
    return r, db(amp(r) ** 2)  # input amplitude, output dBm


def saleh_case(G, p1db):
    v = sqrt(mw(G))
    def err(log_a0):
        a0 = mpf(10) ** log_a0
        bA = (v / (2 * a0)) ** 2
        return p1db_point(lambda r: saleh_amp(r, v, bA), v)[1] - p1db
    log_a0 = bisect(err, mpf(-3), mpf(6), 120)
    a0 = mpf(10) ** log_a0
    return {"kind": "saleh", "gainDb": G, "p1dbDbm": p1db, "psatDbm": float(db(a0 * a0))}


def rapp_case(G, p1db, psat):
    v = sqrt(mw(G)); a0 = sqrt(mw(psat))
    def err(p):
        return p1db_point(lambda r: rapp_amp(r, v, a0, p), v)[1] - p1db
    # output at 1 dB compression falls (towards Psat) as p grows, so the root is bracketed by the gap range
    p = bisect(lambda p: -err(p), mpf('0.05'), mpf(60), 120)
    return {"kind": "rapp", "gainDb": G, "p1dbDbm": p1db, "psatDbm": psat, "smoothness": float(p)}


def main(path):
    cases = []
    for G, p1 in [(30, 33), (20, 10), (10, -5), (45, 47.5), (0, 20)]:
        cases.append(saleh_case(G, p1))
    for G, p1, ps in [(30, 38, 40), (30, 37.5, 40), (20, 39.9, 40), (25, 30, 31), (35, 36, 36.3), (30, 38.5, 40.0)]:
        cases.append(rapp_case(G, p1, ps))
    # gap limits of the Rapp family on the curves: s -> large and s = 0.2, from the same root-find (feasibility range)
    def gap(p):
        v = sqrt(mw(0)); a0 = mpf(1)
        return -p1db_point(lambda r: rapp_amp(r, v, a0, p), v)[1]
    lim = {"gapAtS0p2": float(gap(mpf('0.2'))), "gapAtS30": float(gap(mpf(30))), "gapAtS1": float(gap(mpf(1))), "gapAtS2": float(gap(mpf(2)))}
    with open(path, "w") as fh:
        json.dump({"schema": "rftk-amplifier-datasheet/1", "generator": "validation/benchmarks/amplifier-datasheet.py", "cases": cases, "rappGapDb": lim}, fh, indent=1)
        fh.write("\n")

main(sys.argv[1])
