"""Independent reference for the public synthetic-table tests of the runtime coefficient data providers
(test/mean-radiating-temperature.test.ts, test/gas-statistical.test.ts, test/frequency-table.test.ts).
Writes frequency-table-synthetic-reference.json next to this file.

Run:  python -I validation/reference/frequency-table-synthetic.py

The two tables below are SYNTHETIC: made-up numbers on a deliberately non-uniform frequency grid (so a function that
assumed the 0.5 GHz grid of the published files would fail). They are not ITU data and are not close to it. The
expected values are exact rational arithmetic (fractions) of the printed equations with linear interpolation in
frequency between the two enclosing rows:
    P.372-18 eq. 11/13   T_mr = a_t(f) + b_t(f) T_s + c_t(f) P_s + d_t(f) rho_ws
    P.676-13 Annex 2 2.3 K_V = a_v(f) + b_v(f) rho + c_v(f) T + d_v(f) P  (eq. 41),  A_w = K_V V_s / sin(theta)  (eq. 40)
Nothing here imports or calls rftk.
"""
import json
import math
import os
from fractions import Fraction as F

OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "frequency-table-synthetic-reference.json")

# [f GHz, c1, c2, c3, c4]; strictly increasing, uneven steps.
TMR = [
    [10.0, 60.0, 0.5, 0.01, 0.25],
    [11.0, 64.0, 0.4, 0.02, 0.30],
    [12.5, 70.0, 0.25, 0.005, 0.5],
    [15.0, 50.0, 0.75, 0.0125, 0.125],
    [20.0, 40.0, 1.0, 0.0, 1.0],
]
KV = [
    [2.0, 1.0e-4, 2.0e-6, -3.0e-6, 4.0e-7],
    [3.0, 2.0e-4, 1.0e-6, -2.0e-6, 6.0e-7],
    [8.0, 9.0e-3, 5.0e-6, -1.0e-5, 2.0e-6],
    [9.0, 1.2e-2, 4.0e-6, -2.0e-5, 3.0e-6],
]


def interp(table, f):
    f = F(f)
    for lo, hi in zip(table, table[1:]):
        if F(lo[0]) <= f <= F(hi[0]):
            w = (f - F(lo[0])) / (F(hi[0]) - F(lo[0]))
            return [F(a) + w * (F(b) - F(a)) for a, b in zip(lo[1:], hi[1:])]
    raise ValueError(f)


tmr_cases = []
for f, ts, ps, rho in [
    (10.0, 288.0, 1013.0, 8.0),   # first row exactly
    (10.5, 288.0, 1013.0, 8.0),   # inside the first interval
    (11.0, 250.0, 700.0, 0.0),    # interior row exactly
    (11.75, 300.0, 900.0, 20.0),  # inside the 1.5 GHz interval
    (13.0, 270.0, 1000.0, 4.0),   # inside the 2.5 GHz interval
    (17.5, 280.0, 950.0, 12.0),   # mid of the 5 GHz interval
    (20.0, 288.0, 1013.0, 8.0),   # last row exactly
]:
    a, b, c, d = interp(TMR, f)
    t = a + b * F(ts) + c * F(ps) + d * F(rho)
    tmr_cases.append({"f": f, "ts": ts, "ps": ps, "rho": rho, "tmr": float(t)})

kv_cases = []
for f, t, p, rho, v, el in [
    (2.0, 288.0, 1013.0, 8.0, 20.0, 90.0),
    (2.5, 288.0, 1013.0, 8.0, 20.0, 30.0),
    (5.0, 275.0, 900.0, 5.0, 12.0, 45.0),
    (8.5, 295.0, 1000.0, 18.0, 35.0, 10.0),
    (9.0, 295.0, 1000.0, 18.0, 35.0, 90.0),
]:
    av, bv, cv, dv = interp(KV, f)
    kv = av + bv * F(rho) + cv * F(t) + dv * F(p)
    zenith = kv * F(v)
    slant = float(zenith) / math.sin(math.radians(el))
    kv_cases.append({"f": f, "t": t, "p": p, "rho": rho, "v": v, "el": el, "kv": float(kv), "zenith": float(zenith), "slant": slant})

json.dump({"synthetic": True, "tmrTable": TMR, "kvTable": KV, "tmrCases": tmr_cases, "kvCases": kv_cases}, open(OUT, "w"), indent=1)
print("tmr", len(tmr_cases), "kv", len(kv_cases))
