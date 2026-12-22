"""Independent references for test/refs-amplifier.test.ts. Run: python -I validation/benchmarks/amplifier-refs.py
Prints JSON; the values are pasted as literals into the test. Nothing here uses rftk or the closed forms in
src/amplifier: every curve is evaluated from the printed paper equations in mpmath (40 digits) and every inverse
or characteristic point (P1dB, saturating input, input for a target output) is root-found on the curve.

Source: C. Rapp, "Effects of HPA-nonlinearity on a 4-DPSK/OFDM-signal for a digital sound broadcasting system",
Proc. 2nd European Conf. on Satellite Communications, Liege, ESA SP-332, Oct 1991, pp. 179-184
  eq. (11)  g(A) = aA A / (1 + bA A^2)            Saleh AM/AM (TWTA)
  eq. (12)  Phi(A) = aPhi A^2 / (1 + bPhi A^2)    Saleh AM/PM
  eq. (13)  aA = 1.00, bA = 0.25, aPhi = 0.26, bPhi = 0.25
  eq. (14)  g(A) = v A / (1 + (v A / A0)^(2p))^(1/(2p))   SSPA, A0 limiting output amplitude, v small-signal gain
  eq. (15)  limit p -> infinity: envelope limiter
  eq. (16)  OBO = 10 log10(P0 / Ps)
Amplitude A is in sqrt(mW), power is A^2 in mW (complex-envelope convention of the paper's eqs. 9-10).
"""

import json

from mpmath import findroot, log10, mp, mpf, pi, sqrt

mp.dps = 40
db = lambda p: 10 * log10(p)
out = {}


def f(x):
    return float(mp.nstr(x, 17))


# ---- Saleh and Rapp curves from the printed equations --------------------------------------------------------
def saleh_g(a, aA, bA):
    return aA * a / (1 + bA * a * a)


def saleh_phi(a, aP, bP):
    return aP * a * a / (1 + bP * a * a)


def rapp_g(a, v, A0, p):
    return v * a / (1 + (v * a / A0) ** (2 * p)) ** (1 / (2 * p))


# Part 1: eqs (11)-(13) with the paper's parameters
out["saleh_paper"] = {
    str(a): {"g": f(saleh_g(mpf(a), 1, mpf("0.25"))), "phi_rad": f(saleh_phi(mpf(a), mpf("0.26"), mpf("0.25")))}
    for a in ("0.1", "0.5", "1", "2", "3.1622776601683795", "4")
}
# Figure 1: at +10 dB input relative power A^2 = 10, Phi in degrees
out["fig1_phi_deg_at_10dB"] = f(saleh_phi(sqrt(mpf(10)), mpf("0.26"), mpf("0.25")) * 180 / pi)
out["fig1_phi_asymptote_deg"] = f(mpf("0.26") / mpf("0.25") * 180 / pi)
out["fig1_g_peak"] = f(saleh_g(mpf(2), 1, mpf("0.25")))  # peak of g at A = 1/sqrt(bA) = 2

# Part 2: eq (14) and the limit (15)
out["rapp"] = {}
for (v, A0, p) in ((1, 1, 1), (1, 1, 2), (1, 1, 3), (1, 1, 10), (2, "0.7", "1.5")):
    v, A0, p = mpf(v), mpf(A0), mpf(p)
    for a in ("0.1", "0.25", "0.5", "1", "2", "4"):
        out["rapp"][f"v={v} A0={A0} p={p} A={a}"] = f(rapp_g(mpf(a), v, A0, p))
out["rapp_limit_p200"] = {a: f(rapp_g(mpf(a), 1, 1, 200)) for a in ("0.5", "0.9", "1.1", "3")}

# ---- Part 3: rftk parameters (gainDb G, psatDbm P) against the paper's parameters ------------------------------
# v = 10^(G/20), A0 = sqrt(10^(P/10)) mW^0.5. Saleh: aA = v, peak aA/(2 sqrt(bA)) = A0 -> bA = (v/(2 A0))^2.
def params(G, P):
    v = 10 ** (mpf(G) / 20)
    A0 = sqrt(10 ** (mpf(P) / 10))
    return v, A0, (v / (2 * A0)) ** 2


out["conv"] = []
for (G, P) in ((0, 0), (20, 30), (-3, 10)):
    v, A0, bA = params(G, P)
    row = {"gainDb": G, "psatDbm": P, "aA": f(v), "bA": f(bA), "A0": f(A0), "peak": f(v / (2 * sqrt(bA))), "points": []}
    for pin in (-40, -20, -10, 0, 10):
        a = sqrt(10 ** (mpf(pin) / 10))
        sal = saleh_g(a, v, bA)
        # AM/PM in the paper's form: aP = 1.04 bA, bP = 1.0 bA (normalised ratios 0.26/0.25 and 0.25/0.25)
        phi = saleh_phi(a, mpf("1.04") * bA, mpf("1.0") * bA)
        rp = lambda s: rapp_g(a, v, A0, mpf(s))
        row["points"].append(
            {
                "pinDbm": pin,
                "salehOutDbm": f(db(sal**2)),
                "salehPhaseRad": f(phi),
                "rapp2OutDbm": f(db(rp(2) ** 2)),
                "rapp3OutDbm": f(db(rp("3") ** 2)),
            }
        )
    out["conv"].append(row)

# ---- Part 4: dependent functions, root-found on the printed curves ---------------------------------------------
def p1db_point(curve, v):
    # amplitude a where the gain is 1 dB below small signal: 20 log10((curve(a)/a)/v) = -1
    fn = lambda a: 20 * log10(curve(a) / a / v) + 1
    return findroot(fn, (mpf("1e-6"), mpf("1e4")), solver="illinois", tol=mpf(10) ** -30, maxsteps=500)


out["p1db"] = {}
vS, A0S, bS = params(0, 0)
aS = p1db_point(lambda a: saleh_g(a, vS, bS), vS)
out["p1db"]["saleh_gap_db"] = f(-db(saleh_g(aS, vS, bS) ** 2 / A0S**2))
for s in (1, 2, 3, 5):
    a1 = p1db_point(lambda a: rapp_g(a, 1, 1, mpf(s)), 1)
    out["p1db"][f"rapp_s{s}_gap_db"] = f(-db(rapp_g(a1, 1, 1, mpf(s)) ** 2))

# smoothness that puts P1dB 3 dB below Psat (root-find in p)
def gap_for_p(p):
    a1 = p1db_point(lambda a: rapp_g(a, 1, 1, p), 1)
    return -db(rapp_g(a1, 1, 1, p) ** 2)


out["p1db"]["rapp_smoothness_for_gap_3db"] = f(findroot(lambda p: gap_for_p(p) - 3, mpf("1.2")))
out["p1db"]["rapp_smoothness_for_gap_1_5db"] = f(findroot(lambda p: gap_for_p(p) - mpf("1.5"), mpf("2.5")))

# models for the dependent functions: gain 30 dB, Psat 40 dBm, Saleh and Rapp s = 2
G, P = 30, 40
v, A0, bA = params(G, P)
sal = lambda a: saleh_g(a, v, bA)
rap = lambda a: rapp_g(a, v, A0, 2)
mw = lambda pin: sqrt(10 ** (mpf(pin) / 10))
out["dep"] = {"gainDb": G, "psatDbm": P, "points": []}
a_p1_s = p1db_point(sal, v)
a_p1_r = p1db_point(rap, v)
p1_s = db(sal(a_p1_s) ** 2)
p1_r = db(rap(a_p1_r) ** 2)
out["dep"]["p1dbSalehDbm"] = f(p1_s)
out["dep"]["p1dbRappDbm"] = f(p1_r)
# Saleh saturating input: the amplitude where d g / dA = 0 (root of the derivative), power in dBm
from mpmath import diff

a_sat = findroot(lambda a: diff(sal, a), 1 / sqrt(bA) * mpf("0.9"))
out["dep"]["salehSaturationInputDbm"] = f(db(a_sat**2))
out["dep"]["linearInterceptInputDbm"] = f(mpf(P) - G)  # input where the small-signal line v a reaches Psat

for pin in (-40, -20, -10, -5, 0):
    a = mw(pin)
    pt = {"pinDbm": pin}
    for name, curve, p1 in (("saleh", sal, p1_s), ("rapp", rap, p1_r)):
        pout = db(curve(a) ** 2)
        pt[name] = {
            "poutDbm": f(pout),
            "compressionDb": f(G - (pout - pin)),
            "obo_p1db": f(p1 - pout),
            "obo_sat": f(P - pout),
            "ibo_linear_intercept": f((P - G) - pin),
        }
        if name == "saleh":
            pt[name]["ibo_sat"] = f(db(a_sat**2) - pin)
    out["dep"]["points"].append(pt)

# input for a target output (rising branch): root of curve(a) = target amplitude
out["dep"]["inverse"] = []
for tgt in (0, 10, 20, 30, 38):
    ta = sqrt(10 ** (mpf(tgt) / 10))
    # bracket below the peak / saturation so the rising branch is selected
    ar = findroot(lambda a: sal(a) - ta, (mpf("1e-6"), a_sat), solver="anderson") if tgt < P else None
    ap = findroot(lambda a: rap(a) - ta, (mpf("1e-6"), a_sat * 4), solver="anderson")
    out["dep"]["inverse"].append(
        {"targetDbm": tgt, "salehInDbm": f(db(ar**2)), "rappInDbm": f(db(ap**2)), "obo": P - tgt}
    )

print(json.dumps(out, indent=1))
