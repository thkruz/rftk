"""Independent reference for rainPolarizationCoefficientsP838 and rainSlantPathLengthKmP618 in test/rain.test.ts.
Run: python -I validation/benchmarks/rain-p838-p618.py   (standard library only, no rftk import).

1. P.838-3 eq 4 and 5 evaluated on the printed Table 5 values (kH, alphaH, kV, alphaV) at frequencies where the
   Recommendation prints them. The inputs are the printed table entries, so the expected k and alpha carry the table's
   rounding (4 significant digits): the test tolerance is 1e-3 relative.
     k     = [kH + kV + (kH - kV) cos^2(theta) cos(2 tau)] / 2
     alpha = [kH alphaH + kV alphaV + (kH alphaH - kV alphaV) cos^2(theta) cos(2 tau)] / (2 k)
2. P.618-14 section 2.2.1.1 step 2 eq 2 (theta < 5 deg), h = hR - hs, Re = 8500 km:
     Ls = 2 h / ( sqrt(sin^2 theta + 2 h / Re) + sin theta )
   Independent cross-check of the same quantity from the spherical-shell geometry (law of cosines in the triangle
   earth centre, station, ray exit at radius Re + h):  (Re + h)^2 = Re^2 + Ls^2 + 2 Re Ls sin theta, so
     Ls_exact = -Re sin theta + sqrt(Re^2 sin^2 theta + 2 Re h + h^2).
   Eq 2 drops the h^2 term, so the two agree to about h / (2 Re) relative; the test allows 5e-4.
Rows are pasted into test/rain.test.ts."""
import math

TABLE5 = {  # f GHz: (kH, alphaH, kV, alphaV), as printed in P.838-3 Table 5
    10: (0.01217, 1.2571, 0.01129, 1.2156),
    20: (0.09164, 1.0568, 0.09611, 0.9847),
    30: (0.2403, 0.9485, 0.2291, 0.9129),
    50: (0.6600, 0.8084, 0.6472, 0.7871),
}


def eq45(f, theta, tau):
    kh, ah, kv, av = TABLE5[f]
    c = math.cos(math.radians(theta)) ** 2 * math.cos(math.radians(2 * tau))
    k = (kh + kv + (kh - kv) * c) / 2
    a = (kh * ah + kv * av + (kh * ah - kv * av) * c) / (2 * k)
    return k, a


print("eq 4-5 rows: f, theta, tau, k, alpha")
for f, th, tau in [(20, 30, 45), (20, 10, 45), (20, 5, 0), (10, 0, 30), (30, 60, 45), (50, 15, 90), (50, 45, 20), (10, 20, 45)]:
    k, a = eq45(f, th, tau)
    print(f"[{f}, {th}, {tau}, {k:.10g}, {a:.10g}],")


def ls2(h, el, re=8500.0):
    s = math.sin(math.radians(el))
    return 2 * h / (math.sqrt(s * s + 2 * h / re) + s)


def ls_exact(h, el, re=8500.0):
    s = math.sin(math.radians(el))
    return -re * s + math.sqrt(re * re * s * s + 2 * re * h + h * h)


print("Ls rows: h, theta, eq 2, spherical shell")
for h in (2.5, 4.0, 0.8):
    for el in (0.1, 0.5, 1, 2, 3, 4.99):
        print(f"[{h}, {el}, {ls2(h, el):.10g}, {ls_exact(h, el):.10g}],")
