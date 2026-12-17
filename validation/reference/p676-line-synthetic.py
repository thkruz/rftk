"""Independent reference for the public synthetic-table tests of the P.676-13 Annex 1 line tables and the Annex 2 h0
coefficient table (test/gas-synthetic.test.ts). Writes p676-line-synthetic-reference.json next to this file.

Run:  python -I validation/reference/p676-line-synthetic.py      (needs mpmath)

The line tables and the h0 table below are SYNTHETIC: made-up numbers (including line frequencies and strengths), not ITU
data. They are chosen so that every term of the equations matters: lines below, inside and above the evaluation
frequencies, a nonzero oxygen interference term (a5, a6), the water-vapour coefficients b4 and b6 away from the real
values, and an uneven h0 frequency grid. The expected values are the printed equations of ITU-R P.676-13 (08/2022)
evaluated in 40-digit arithmetic (mpmath):
    Annex 1 eq. 1 (gamma = 0.182 f (N''_oxygen + N''_water)), eq. 2 (N'' = sum S_i F_i + N''_D for oxygen),
    eq. 3 (S oxygen, S water), eq. 4 (e = rho T / 216.7), eq. 5 (F_i), eq. 6a/6b (line width, with the Doppler term),
    eq. 7 (delta), eq. 8 (N''_D), eq. 9 (d).
    Annex 2 eq. 30 (A_o = gamma_o h_o), eq. 31 (h_o = a0 + b0 T + c0 P + d0 rho, h0 linear in f between rows), eq. 33,
    eq. 36-37 (A_w = gamma_w h_w, h_w with the three lines of eq. 37), eq. 32-34 (statistical oxygen term).
Nothing here imports or calls rftk and nothing reads the ITU data files.
"""
import json
import os

import mpmath as mp

mp.mp.dps = 40
OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "p676-line-synthetic-reference.json")

# [f0 GHz, a1..a6]; made up.
OXYGEN = [
    [55.0, 12.0, 6.5, 8.0, 0.1, 1.5, 4.0],
    [60.5, 30.0, 3.0, 10.5, 0.2, -2.0, 3.5],
    [118.75, 0.9, 0.5, 11.0, 0.0, 0.5, 1.0],
]
# [f0 GHz, b1..b6]; made up.
WATER = [
    [22.0, 0.11, 2.0, 25.0, 0.75, 5.0, 1.0],
    [183.0, 2.3, 0.7, 29.0, 0.78, 5.1, 0.85],
    [380.0, 9.0, 0.3, 30.0, 0.9, 4.0, 0.7],
]
# [f GHz, a0, b0, c0, d0]; made up, uneven grid.
H0 = [
    [1.0, -2.5, 2.5e-2, 6.0e-4, 5.0e-4],
    [10.0, -2.0, 2.6e-2, 1.0e-4, 1.0e-4],
    [30.0, -1.0, 2.7e-2, -2.0e-4, 2.0e-4],
    [350.0, 3.0, 2.8e-2, -9.0e-4, 5.0e-4],
]
HW_LINES = [(22.23508, 2.6846, 2.7649), (183.310087, 5.8905, 4.9219), (325.152888, 2.981, 3.0748)]  # eq. 37


def mpf(x):
    return mp.mpf(repr(x)) if isinstance(x, float) else mp.mpf(x)


def specific(f, p, T, rho):
    f, p, T, rho = map(mpf, (f, p, T, rho))
    e = rho * T / mp.mpf("216.7")  # eq. 4
    th = 300 / T
    nox = mp.mpf(0)
    for f0, a1, a2, a3, a4, a5, a6 in OXYGEN:
        f0, a1, a2, a3, a4, a5, a6 = map(mpf, (f0, a1, a2, a3, a4, a5, a6))
        S = a1 * mp.mpf("1e-7") * p * th**3 * mp.exp(a2 * (1 - th))
        df = a3 * mp.mpf("1e-4") * (p * th ** (mp.mpf("0.8") - a4) + mp.mpf("1.1") * e * th)
        df = mp.sqrt(df * df + mp.mpf("2.25e-6"))
        de = (a5 + a6 * th) * mp.mpf("1e-4") * (p + e) * th ** mp.mpf("0.8")
        Fi = (f / f0) * ((df - de * (f0 - f)) / ((f0 - f) ** 2 + df * df) + (df - de * (f0 + f)) / ((f0 + f) ** 2 + df * df))
        nox += S * Fi
    d = mp.mpf("5.6e-4") * (p + e) * th ** mp.mpf("0.8")
    nd = f * p * th**2 * (mp.mpf("6.14e-5") * d / (d * d + f * f) + mp.mpf("1.4e-12") * p * th ** mp.mpf("1.5") / (1 + mp.mpf("1.9e-5") * f ** mp.mpf("1.5")))
    nox += nd
    nw = mp.mpf(0)
    for f0, b1, b2, b3, b4, b5, b6 in WATER:
        f0, b1, b2, b3, b4, b5, b6 = map(mpf, (f0, b1, b2, b3, b4, b5, b6))
        S = b1 * mp.mpf("0.1") * e * th ** mp.mpf("3.5") * mp.exp(b2 * (1 - th))
        df = b3 * mp.mpf("1e-4") * (p * th**b4 + b5 * e * th**b6)
        df = mp.mpf("0.535") * df + mp.sqrt(mp.mpf("0.217") * df * df + mp.mpf("2.1316e-12") * f0 * f0 / th)
        Fi = (f / f0) * (df / ((f0 - f) ** 2 + df * df) + df / ((f0 + f) ** 2 + df * df))
        nw += S * Fi
    k = mp.mpf("0.182") * f
    return {"e": e, "d": d, "nppOxygen": nox, "nppWater": nw, "gammaO": k * nox, "gammaW": k * nw}


def h0(f, T, P, rho):
    f = mpf(f)
    for a, b in zip(H0, H0[1:]):
        if mpf(a[0]) <= f <= mpf(b[0]):
            w = (f - mpf(a[0])) / (mpf(b[0]) - mpf(a[0]))
            c = [mpf(a[k]) + w * (mpf(b[k]) - mpf(a[k])) for k in range(1, 5)]
            return c[0] + c[1] * mpf(T) + c[2] * mpf(P) + c[3] * mpf(rho)
    raise ValueError(f)


def s(x):
    return mp.nstr(x, 30)


def main():
    specific_cases = []
    for f, p, T, rho in [
        (12.0, 1013.25, 288.15, 7.5),
        (22.5, 900.0, 280.0, 12.0),
        (57.3, 1013.25, 288.15, 7.5),
        (60.0, 500.0, 250.0, 0.5),
        (118.9, 1013.25, 300.0, 20.0),
        (200.0, 700.0, 270.0, 3.0),
        (350.0, 1013.25, 288.15, 7.5),
        (95.0, 0.0, 288.15, 0.0),
        (30.0, 1013.25, 288.15, 0.0),
    ]:
        r = specific(f, p, T, rho)
        specific_cases.append({"f": f, "p": p, "T": T, "rho": rho, **{k: s(v) for k, v in r.items()}})
    annex2 = []
    for f, el, Ps, T, rho in [(12.0, 30.0, 1013.25, 288.15, 7.5), (22.5, 5.0, 950.0, 280.0, 12.0), (20.0, 90.0, 1000.0, 295.0, 15.0), (5.0, 45.0, 1013.25, 288.15, 7.5), (310.0, 10.0, 1013.25, 288.15, 7.5)]:
        e = mpf(rho) * mpf(T) / mp.mpf("216.7")
        p = mpf(Ps) - e
        g = specific(f, p, T, rho)
        ho = h0(f, T, Ps, rho)
        hw = mp.mpf("5.6585e-5") * mpf(f) + mp.mpf("1.8348")
        for fi, ai, bi in HW_LINES:
            hw += mpf(ai) / ((mpf(f) - mpf(fi)) ** 2 + mpf(bi))
        sin = mp.sin(mp.radians(mpf(el)))
        ao = g["gammaO"] * ho
        aw = g["gammaW"] * hw
        annex2.append({"f": f, "el": el, "Ps": Ps, "T": T, "rho": rho, "dryPressure": s(p), "gammaO": s(g["gammaO"]), "gammaW": s(g["gammaW"]), "hO": s(ho), "hW": s(hw),
                       "oxygenZenith": s(ao), "waterZenith": s(aw), "attenuation": s((ao + aw) / sin)})
    stat = []
    for f, el, mean, exc in [
        (12.0, 30.0, (1013.25, 288.15, 7.5), (1000.0, 292.0, 11.0)),
        (45.0, 15.0, (950.0, 275.0, 4.0), (940.0, 270.0, 2.0)),
        (118.9, 60.0, (1013.25, 300.0, 20.0), (1005.0, 305.0, 24.0)),
    ]:
        em = mpf(mean[2]) * mpf(mean[1]) / mp.mpf("216.7")
        g = specific(f, mpf(mean[0]) - em, mean[1], mean[2])
        ho = h0(f, exc[1], exc[0], exc[2])
        sin = mp.sin(mp.radians(mpf(el)))
        stat.append({"f": f, "el": el, "mean": list(mean), "exceed": list(exc), "gammaO": s(g["gammaO"]), "hO": s(ho), "zenith": s(g["gammaO"] * ho), "attenuation": s(g["gammaO"] * ho / sin)})
    with open(OUT, "w", encoding="utf8") as fh:
        json.dump({"note": "SYNTHETIC tables, made-up numbers; expected values from validation/reference/p676-line-synthetic.py",
                   "oxygen": OXYGEN, "waterVapour": WATER, "h0": H0, "specific": specific_cases, "annex2": annex2, "statistical": stat}, fh, indent=1)
        fh.write("\n")


main()
