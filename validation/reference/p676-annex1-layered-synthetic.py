"""Independent reference for the public synthetic tests of the layered P.676-13 Annex 1 slant-path integration
(test/gas-annex1-layered-synthetic.test.ts). Writes p676-annex1-layered-synthetic-reference.json next to this file.

Run:  python -I validation/reference/p676-annex1-layered-synthetic.py      (needs mpmath)

The line table below is SYNTHETIC: made-up numbers (line frequencies, strengths and widths), not ITU data. The
atmosphere is the P.835-6 section 1 mean annual global reference profile (printed equations 1a-8) with made-up surface
water-vapour densities (caller input); no ITU data files are read. Expected values are the printed equations of
ITU-R P.676-13 (08/2022) evaluated in 40-digit arithmetic (mpmath):
    Annex 1 section 2.2.1: eq. 14, 15 (layers, 922 layers 0-100 km), eq. 16a-16d (layers between two heights),
      eq. 13 (A = sum a_i gamma_i), eq. 17 (path length a_i), eq. 18b (alpha_i), eq. 19b and 19c (Snell's law in polar
      coordinates, direct from the first layer, not the recursion of eq. 19a), eq. 22a/22b (bending), with
      n_i from P.453 eq. 1-2 and gamma_i from eq. 1-9 at the mid-point of layer i.
    Annex 1 section 2.2.2: eq. 20 (grazing height by bisection, n from P.453 at height h) and Path 1 + Path 2, each a
      section 2.2.1 path at 0 deg apparent elevation between the stated heights.
Nothing here imports or calls rftk.
"""
import json
import os

import mpmath as mp

mp.mp.dps = 40
OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "p676-annex1-layered-synthetic-reference.json")
R_EARTH = mp.mpf(6371)

# [f0 GHz, a1..a6]; made up (not the printed Table 1).
OXYGEN = [
    [52.5, 8.0, 5.0, 9.0, 0.15, 1.0, 3.0],
    [58.9, 25.0, 2.5, 11.5, 0.25, -1.5, 2.5],
    [116.0, 1.1, 0.8, 10.0, 0.05, 0.4, 0.9],
]
# [f0 GHz, b1..b6]; made up (not the printed Table 2).
WATER = [
    [21.0, 0.09, 2.2, 24.0, 0.7, 4.5, 1.1],
    [180.0, 2.0, 0.6, 28.0, 0.8, 5.2, 0.9],
]


def mpf(x):
    return mp.mpf(repr(x)) if isinstance(x, float) else mp.mpf(x)


def gamma_specific(f, p, T, rho):
    """eq. 1-9: specific attenuation (dB/km) for dry pressure p, temperature T, vapour density rho."""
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
    return mp.mpf("0.182") * f * (nox + nw)


def p835(h, rho0):
    """P.835-6 section 1: T (K), P (hPa), rho (g/m3), e (hPa) at geometric height h (km)."""
    h = mpf(h)
    rho0 = mpf(rho0)
    hp = 6356.766 * h / (6356.766 + h) if False else mp.mpf("6356.766") * h / (mp.mpf("6356.766") + h)  # eq. 1a
    if hp <= 11:
        T = mp.mpf("288.15") - mp.mpf("6.5") * hp
        P = mp.mpf("1013.25") * (mp.mpf("288.15") / T) ** (-mp.mpf("34.1632") / mp.mpf("6.5"))
    elif hp <= 20:
        T = mp.mpf("216.65")
        P = mp.mpf("226.3226") * mp.exp(-mp.mpf("34.1632") * (hp - 11) / mp.mpf("216.65"))
    elif hp <= 32:
        T = mp.mpf("216.65") + (hp - 20)
        P = mp.mpf("54.74980") * (mp.mpf("216.65") / T) ** mp.mpf("34.1632")
    elif hp <= 47:
        T = mp.mpf("228.65") + mp.mpf("2.8") * (hp - 32)
        P = mp.mpf("8.680422") * (mp.mpf("228.65") / T) ** (mp.mpf("34.1632") / mp.mpf("2.8"))
    elif hp <= 51:
        T = mp.mpf("270.65")
        P = mp.mpf("1.109106") * mp.exp(-mp.mpf("34.1632") * (hp - 47) / mp.mpf("270.65"))
    elif hp <= 71:
        T = mp.mpf("270.65") - mp.mpf("2.8") * (hp - 51)
        P = mp.mpf("0.6694167") * (mp.mpf("270.65") / T) ** (-mp.mpf("34.1632") / mp.mpf("2.8"))
    elif h < 86:  # geopotential 71-84.852 km
        T = mp.mpf("214.65") - 2 * (hp - 71)
        P = mp.mpf("0.03956649") * (mp.mpf("214.65") / T) ** (-mp.mpf("34.1632") / 2)
    else:  # geometric 86-100 km, eq. 4 and 5
        T = mp.mpf("186.8673") if h <= 91 else mp.mpf("263.1905") - mp.mpf("76.3232") * mp.sqrt(1 - ((h - 91) / mp.mpf("19.9429")) ** 2)
        P = mp.exp(mp.mpf("95.571899") - mp.mpf("4.011801") * h + mp.mpf("6.424731e-2") * h**2 - mp.mpf("4.789660e-4") * h**3 + mp.mpf("1.340543e-6") * h**4)
    rho = rho0 * mp.exp(-h / 2)  # eq. 6, scale height 2 km
    e = rho * T / mp.mpf("216.7")  # eq. 8
    if e / P < mp.mpf("2e-6"):  # mixing ratio held at 2e-6 above the height where it is reached
        e = mp.mpf("2e-6") * P
        rho = e * mp.mpf("216.7") / T
    return T, P, rho, e


def refractive_index(T, P, e):
    """P.453 eq. 1-2 with P.835 dry pressure P - e."""
    Pd = P - e
    N = mp.mpf("77.6") * Pd / T + mp.mpf("72") * e / T + mp.mpf("3.75e5") * e / T**2
    return 1 + N * mp.mpf("1e-6")


def layer_set(hl, hu, layering):
    """eq. 14, 15 and 16a-16d. Returns iLower, iUpper, m."""
    if layering == "fixed":
        return 1, 923, mp.mpf("1e-4")
    c = mp.exp(mp.mpf("0.01")) - 1
    xl = 100 * mp.log(mp.mpf("1e4") * mpf(hl) * c + 1) + 1
    xu = 100 * mp.log(mp.mpf("1e4") * mpf(hu) * c + 1) + 1
    assert abs(xl - mp.nint(xl)) > mp.mpf("1e-6") or hl == 0, ("floor borderline", hl)
    assert abs(xu - mp.nint(xu)) > mp.mpf("1e-6"), ("ceiling borderline", hu)
    iL, iU = int(mp.floor(xl)), int(mp.ceil(xu))
    s = sum(mp.exp(mp.mpf(i - 1) / 100) for i in range(iL, iU))
    return iL, iU, (mpf(hu) - mpf(hl)) / s  # eq. 16c


def path(f, hl, hu, el_deg, rho0, layering):
    iL, iU, m = layer_set(hl, hu, layering)
    n = iU - iL
    beta1 = mp.pi / 2 - mp.radians(mpf(el_deg))  # zenith angle at the lower station
    # geometry and atmosphere per layer
    hb = mpf(hl)
    rs, ds, ns, gs = [], [], [], []
    for i in range(iL, iU):
        d = m * mp.exp(mp.mpf(i - 1) / 100)
        mid = hb + d / 2
        T, P, rho, e = p835(mid, rho0)
        rs.append(R_EARTH + hb)
        ds.append(d)
        ns.append(refractive_index(T, P, e))
        gs.append(gamma_specific(f, P - e, T, rho))
        hb += d
    K = ns[0] * rs[0] * mp.sin(beta1)  # n_1 r_1 sin(beta_1), the Snell invariant of eq. 19b/19c
    A = mp.mpf(0)
    bend = mp.mpf(0)
    prev_alpha = None
    for k in range(n):
        r, d = rs[k], ds[k]
        beta = mp.asin(K / (ns[k] * r))  # eq. 19b (beta_1 follows from the invariant)
        alpha = mp.asin(K / (ns[k] * (r + d)))  # eq. 19c (equal to eq. 18b)
        cb = mp.cos(beta)
        a = -r * cb + mp.sqrt(r * r * cb * cb + 2 * r * d + d * d)  # eq. 17
        A += a * gs[k]  # eq. 13
        if k > 0:
            bend += beta - prev_alpha  # eq. 22a
        prev_alpha = alpha
    return {"A": A, "bend": bend, "iLower": iL, "iUpper": iU, "m": m, "layers": n}


def grazing(h1, el_deg, rho0):
    """eq. 20: n(hg)(R + hg) = n(h1)(R + h1) sin(zenith) = n(h1)(R + h1) cos(elevation), by bisection."""
    def nr(h):
        T, P, rho, e = p835(h, rho0)
        return refractive_index(T, P, e) * (R_EARTH + h)

    target = nr(mpf(h1)) * mp.cos(mp.radians(mpf(el_deg)))
    assert nr(0) < target, ("ray meets the Earth", h1, el_deg)
    lo, hi = mp.mpf(0), mpf(h1)
    for _ in range(160):
        mid = (lo + hi) / 2
        if nr(mid) < target:
            lo = mid
        else:
            hi = mid
    return (lo + hi) / 2


def s(x):
    return mp.nstr(x, 30)


def main():
    pos = []
    # (f GHz, lower km, upper km, elevation deg, surface vapour density g/m3, layering)
    for f, hl, hu, el, rho0, lay in [
        (24.5, 0.0, 100.0, 30.0, 6.0, "fixed"),  # positive elevation, the 922-layer set
        (58.0, 0.0, 100.0, 90.0, 11.0, "fixed"),  # zenith
        (24.5, 0.4, 100.0, 45.0, 4.2, "scaled"),  # positive elevation, station above sea level
        (58.0, 0.03, 12.0, 4.0, 9.0, "scaled"),  # low elevation, partial path
        (24.5, 0.0, 100.0, 2.0, 6.0, "fixed"),  # low elevation, ground to space
        (140.0, 0.4, 100.0, 1.0, 4.2, "scaled"),  # lowest elevation of the set
        (58.0, 1.5, 40.0, 0.0, 9.0, "scaled"),  # horizontal start, one-degree-and-below limit
    ]:
        r = path(f, hl, hu, el, rho0, lay)
        pos.append({"f": f, "hl": hl, "hu": hu, "el": el, "rho0": rho0, "layering": lay, "attenuation": s(r["A"]), "bending": s(r["bend"]),
                    "iLower": r["iLower"], "iUpper": r["iUpper"], "m": s(r["m"]), "layers": r["layers"]})
    neg = []
    for f, h1, el, rho0 in [(58.0, 2.0, -1.0, 9.0), (24.5, 10.0, -2.0, 6.0), (140.0, 30.0, -4.5, 4.2)]:
        hg = grazing(h1, el, rho0)
        assert hg > 0.2, (h1, el, hg)
        p1 = path(f, hg, h1, 0.0, rho0, "scaled")["A"] if mpf(h1) > hg else mp.mpf(0)
        p2 = path(f, hg, 100.0, 0.0, rho0, "scaled")["A"]
        neg.append({"f": f, "h1": h1, "el": el, "rho0": rho0, "grazing": s(hg), "path1": s(p1), "path2": s(p2), "attenuation": s(p1 + p2)})
    with open(OUT, "w") as fh:
        json.dump({"oxygen": OXYGEN, "waterVapour": WATER, "positive": pos, "negative": neg}, fh, indent=1)
        fh.write("\n")


main()
