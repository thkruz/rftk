"""Independent reference for test/mixer-spur-drive-scaling.test.ts. Writes mixer-spur-scaling-reference.json next to this file.

Run: python -I validation/reference/mixer-spur-scaling.py   (standard library only, exact rational arithmetic)

Nothing here imports or calls rftk. Source rule: Marki Microwave MM1A-0622HPSM-2 data sheet, Rev -, p. 8: spur
suppression "is scaled for different RF power levels by (n-1), where n is the RF spur order"; a 75 dBc 2RF x 2LO spur
at -10 dBm RF input becomes 85 dBc at -20 dBm.

Physical check of that rule, independent of the data sheet's numbers. A memoryless nonlinearity
y = sum_{k=1..7} c_k x^k, c_k = 1/k, is driven by x = cos(a) + A cos(b) (LO of unit amplitude, RF of amplitude A, a and b
the LO and RF phases). The coefficient of every line cos(m a + s n b) is found exactly by expanding
x^k in complex exponentials with rational numbers (fractions.Fraction); no floating-point noise enters. The desired
product is the (1, 1) line. For each spur (m, n) the level relative to the desired product is
L(A) = 20 log10(|line(m, n)| / |line(1, 1)|). Lowering RF power by DP dB means A2 = A1 10^(DP/20); the rule says L changes
by (n - 1) DP. Terms of order m + n + 2j add a relative error of order A^2, so A is small (1e-4 and 1e-5).
"""
import json
import math
import pathlib
from fractions import Fraction

A1 = Fraction(1, 10**4)
A2 = Fraction(1, 10**5)  # RF power 20 dB lower: 20 log10(A2 / A1) = -20 dB
DP_DB = 20.0 * math.log10(float(A2 / A1))
KMAX = 7
C = {k: Fraction(1, k) for k in range(1, KMAX + 1)}


def mul(p, q):
    out = {}
    for (a1, b1), v1 in p.items():
        for (a2, b2), v2 in q.items():
            key = (a1 + a2, b1 + b2)
            out[key] = out.get(key, 0) + v1 * v2
    return out


def lines(amp):
    # x = (e^{ia} + e^{-ia}) / 2 + amp (e^{ib} + e^{-ib}) / 2, keys are integer exponent pairs of (e^{ia}, e^{ib})
    x = {(1, 0): Fraction(1, 2), (-1, 0): Fraction(1, 2), (0, 1): amp / 2, (0, -1): amp / 2}
    power = {(0, 0): Fraction(1)}
    total = {}
    for k in range(1, KMAX + 1):
        power = mul(power, x)
        for key, v in power.items():
            total[key] = total.get(key, 0) + C[k] * v
    return total  # real signal: the line cos(m a + s n b) has amplitude 2 * total[(m, s n)]


def amplitude(total, m, n, sign):
    return abs(2 * total[(m, sign * n)])


def level_db(total, m, n, sign):
    return 20.0 * math.log10(float(amplitude(total, m, n, sign) / amplitude(total, 1, 1, -1)))


t1, t2 = lines(A1), lines(A2)
cases = []
for m, n in [(1, 2), (2, 2), (0, 3), (2, 3), (3, 3), (1, 4), (2, 4), (1, 5), (1, 6)]:
    for sign in (1, -1):
        l1, l2 = level_db(t1, m, n, sign), level_db(t2, m, n, sign)
        cases.append(
            {"m": m, "n": n, "sign": sign, "levelAtA1Dbc": l1, "levelAtA2Dbc": l2, "ruleDeltaDb": (n - 1) * DP_DB, "observedDeltaDb": l2 - l1}
        )
worst = max(abs(c["observedDeltaDb"] - c["ruleDeltaDb"]) for c in cases)
out = {"dpDb": DP_DB, "a1": float(A1), "a2": float(A2), "worstRuleResidualDb": worst, "cases": cases}
pathlib.Path(__file__).with_name("mixer-spur-scaling-reference.json").write_text(json.dumps(out, indent=2) + "\n", encoding="utf-8")
print("worst |observed - rule| =", worst, "dB over", len(cases), "cases")
