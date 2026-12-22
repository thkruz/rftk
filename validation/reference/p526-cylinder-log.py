"""Independent reference for test/cascaded-cylinder-log.test.ts. Writes p526-cylinder-log-reference.json.

Run: python -I validation/reference/p526-cylinder-log.py   (mpmath 1.3.0, 60 digits)

Nothing here imports rftk. ITU-R P.526-16 section 4.4 equations 46 to 48 with both bare s1 read as (s1)_1:
C_N^2 = Pa/Pb, Pa = s1 prod(s2_i) (s1 + sum s2_j), Pb = (s1)_1 (s2)_N prod(s1_i + s2_i), evaluated in exact
multi-precision arithmetic (mpmath has no overflow). The closed form sqrt(81/2^80) = 9/2^40 is asserted for 80
identical cylinders with 81 equal spans.
"""
import json
import os

from mpmath import mp, mpf, sqrt

mp.dps = 60
OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "p526-cylinder-log-reference.json")


def cn(cyl):
    cyl = [(mpf(a), mpf(b)) for a, b in cyl]
    s1 = cyl[0][0]
    prod2 = mpf(1)
    prodsum = mpf(1)
    for a, b in cyl:
        prod2 *= b
        prodsum *= a + b
    pa = s1 * prod2 * (s1 + sum(b for _, b in cyl))
    pb = cyl[0][0] * cyl[-1][1] * prodsum
    return sqrt(pa / pb)


def rec(cyl):
    c = cn(cyl)
    return {"cyl": cyl, "cn": mp.nstr(c, 40), "lossDb": mp.nstr(-20 * mp.log10(c), 40)}


cases = []
for n in (80, 200):
    for d in (10, 10000, 1e6):
        cases.append(rec([(d, d)] * n))
cases.append(rec([(2, 3), (3, 5)]))
cases.append(rec([(5, 3), (3, 2)]))
cases.append(rec([(7, 9)]))
cases.append(rec([(1.5, 2.5), (2.5, 4.0), (4.0, 0.7), (0.7, 9.1)]))
exact80 = mpf(9) / mpf(2) ** 40
assert abs(cn([(10, 10)] * 80) - exact80) / exact80 < mpf(10) ** -50
with open(OUT, "w") as f:
    json.dump({"exact80": mp.nstr(exact80, 40), "cases": cases}, f, indent=1)
