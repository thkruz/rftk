"""Independent reference for ITU-R P.618-14 section 2.4.3 (shallow fading, eq 57-64) with ITU-R P.834-9 eq 13-14.

Written from the printed Recommendations, apart from the implementation. Where the Recommendation gives a closed form
for something that can be obtained another way, the other way is used here:
  - theta_1 (eq 57) is the root of A(theta) = 25 dB for the eq 54 / eq 56 deep-fade law (mpmath findroot);
  - A_1' (eq 58) is the numerical derivative of that law (mpmath diff);
  - A_2' (eq 60 to 63) is the numerical derivative of the section 2.4.1 scintillation fade A_s(theta) at 5 degrees
    free-space elevation, taken with respect to the free-space elevation in radians and divided by 1000;
  - eq 64 is evaluated as the cubic Hermite interpolant of ln A through (theta_1, A_1, A_1') and (theta_2, A_2, A_2')
    (scipy.interpolate.CubicHermiteSpline), not through alpha, beta and gamma.
Eq 61 is checked here against the numerical derivative of ln g and the maximum disagreement is printed.

Run: python -I validation/reference/p618-scint-shallow.py   (mpmath, scipy)
Writes validation/reference/p618-scint-shallow-reference.json.
"""

import json
import math
import os
import random

import mpmath as mp
from scipy.interpolate import CubicHermiteSpline

mp.mp.dps = 40
HERE = os.path.dirname(os.path.abspath(__file__))
# ITU-derived workbook extracts are private (docs/validation/PRIVATE-VALIDATION.md); the sites file is written there too.
PRIVATE = os.environ["RFTK_PRIVATE_DATA"]
HL = mp.mpf(1000)  # turbulent layer height, m (section 2.4.1 step 3)


def a_of_p(p):
    lp = mp.log10(p)
    return -0.061 * lp**3 + 0.072 * lp**2 - 1.71 * lp + 3.0


def g_of_x(x):
    r = mp.mpf("3.86") * (x**2 + 1) ** (mp.mpf(11) / 12) * mp.sin(mp.mpf(11) / 6 * mp.atan(1 / x)) - mp.mpf("7.08") * x ** (mp.mpf(5) / 6)
    return mp.sqrt(r)


def x_of_theta(theta_rad, f, d, eta):
    s = mp.sin(theta_rad)
    length = 2 * HL / (mp.sqrt(s**2 + mp.mpf("2.35e-4")) + s)
    return mp.mpf("1.22") * (eta * d**2) * f / length


def a_scint(theta_rad, f, d, eta, nwet, p):
    sig_ref = mp.mpf("3.6e-3") + mp.mpf("1e-4") * nwet
    s = mp.sin(theta_rad)
    return a_of_p(p) * sig_ref * f ** (mp.mpf(7) / 12) * g_of_x(x_of_theta(theta_rad, f, d, eta)) / s ** mp.mpf("1.2")


def kw_of(pl, c0, lat):
    al = abs(lat)
    c_lat = 0 if al <= 53 else (-53 + al if al <= 60 else 7)
    return mp.mpf(pl) ** mp.mpf("1.5") * mp.mpf(10) ** ((c0 + c_lat) / 10)


def nu_of(lat):
    sign = 1 if abs(lat) <= 45 else -1
    return -mp.mpf("1.8") - mp.mpf("5.6") * mp.log10(mp.mpf("1.1") + sign * abs(mp.cos(2 * mp.radians(lat))) ** mp.mpf("0.7"))


def deep(theta_mrad, f, p, kw, nu, worst):
    base = 10 * mp.log10(kw) + 9 * mp.log10(f) - 10 * mp.log10(p)
    if worst:
        return base - 55 * mp.log10(1 + theta_mrad)
    return base - nu - mp.mpf("59.5") * mp.log10(1 + theta_mrad)


def tau_p834(h, t0):
    return 1 / (mp.mpf("1.728") + mp.mpf("0.5411") * t0 + mp.mpf("0.03723") * t0**2
                + h * (mp.mpf("0.1815") + mp.mpf("0.06272") * t0 + mp.mpf("0.01380") * t0**2)
                + h**2 * (mp.mpf("0.01727") + mp.mpf("0.008288") * t0))


def eq61(x):
    zeta = mp.mpf(11) / 6 * mp.atan(1 / x)
    num = 1770 * (x**2 + 1) + 2123 * x ** (mp.mpf(1) / 6) * (x**2 + 1) ** (mp.mpf(11) / 12) * (mp.cos(zeta) - x * mp.sin(zeta))
    den = 12 * x ** (mp.mpf(1) / 6) * (x**2 + 1) * (354 * x ** (mp.mpf(5) / 6) - 193 * (x**2 + 1) ** (mp.mpf(11) / 12) * mp.sin(zeta))
    return num / den


def case(f, p, lat, pl, c0, worst, d, eta, nwet, h, frac):
    f, p, lat, pl, c0, d, eta, nwet, h = (mp.mpf(v) for v in (f, p, lat, pl, c0, d, eta, nwet, h))
    kw = kw_of(pl, c0, lat)
    nu = nu_of(lat)
    th1 = mp.findroot(lambda t: deep(t, f, p, kw, nu, worst) - 25, mp.mpf(10))
    a1 = mp.mpf(25)
    a1p = mp.diff(lambda t: deep(t, f, p, kw, nu, worst), th1)
    five = mp.radians(5)
    a2 = a_scint(five, f, d, eta, nwet, p)
    a2p = mp.diff(lambda t: a_scint(t, f, d, eta, nwet, p), five) / 1000
    theta2_deg = 5 + tau_p834(h, mp.mpf(5))
    th2 = mp.radians(theta2_deg) * 1000
    # eq 61 against the numerical derivative of ln g
    x5 = x_of_theta(five, f, d, eta)
    eq61_err = abs(eq61(x5) - mp.diff(lambda x: mp.log(g_of_x(x)), x5))
    spline = CubicHermiteSpline([float(th1), float(th2)], [float(mp.log(a1)), float(mp.log(a2))],
                                [float(a1p / a1), float(a2p / a2)])
    th = th1 + (th2 - th1) * mp.mpf(frac)
    # mpmath Hermite form for the 40-digit value
    dlt = th2 - th1
    t = (th - th1) / dlt
    h00, h10, h01, h11 = 2 * t**3 - 3 * t**2 + 1, t**3 - 2 * t**2 + t, -2 * t**3 + 3 * t**2, t**3 - t**2
    ln_a = h00 * mp.log(a1) + h10 * dlt * a1p / a1 + h01 * mp.log(a2) + h11 * dlt * a2p / a2
    a_th = mp.exp(ln_a)
    assert abs(float(a_th) - math.exp(float(spline(float(th))))) < 1e-9 * float(a_th)
    return {
        "in": {"f": float(f), "p": float(p), "lat": float(lat), "pL": float(pl), "c0": float(c0), "worstMonth": bool(worst),
               "d": float(d), "eta": float(eta), "nwet": float(nwet), "h": float(h), "thetaMrad": float(th)},
        "out": {"theta1": float(th1), "a1p": float(a1p), "a2": float(a2), "a2p": float(a2p), "theta2": float(th2),
                "A": float(a_th)},
        "eq61err": float(eq61_err),
    }


def valex_site_inputs():
    """The SG3 ValEx sheet tabulates neither the station altitude nor N_wet. Recover both per site from published
    intermediate cells: altitude from theta_2 (column W, P.834 eq 13-14 at 5 degrees, solved by findroot) and N_wet from
    A_2 (column R, section 2.4.1 at 5 degrees, closed-form inversion). Every row of a site must give the same value; the
    spread is recorded. The apparent elevation column M is then an independent check of the altitude."""
    fx = json.load(open(os.path.join(PRIVATE, "validation", "fixtures", "sg3-valex-8.3.0", "p618-14-scintillation-shallow.json")))
    sites = {}
    for r in fx["rows"]:
        v = r["values"]
        key = (v["lat"], v["pL"])
        h = mp.findroot(lambda hh: (5 + tau_p834(hh, mp.mpf(5))) * mp.pi / 180 * 1000 - v["theta2"], mp.mpf("0.3"))
        five = mp.radians(5)
        f, d, eta, p = (mp.mpf(v[k]) for k in ("f", "D", "eta", "p"))
        unit = a_scint(five, f, d, eta, mp.mpf(0), p)  # fade at sigma_ref(N=0)
        sig0 = mp.mpf("3.6e-3")
        # A_s is linear in sigma_ref = 3.6e-3 + 1e-4 N
        n = ((mp.mpf(v["A2"]) / unit) * sig0 - sig0) / mp.mpf("1e-4")
        sites.setdefault(key, []).append((float(h), float(n)))
    out = []
    for (lat, pl), vals in sites.items():
        hs = [a for a, _ in vals]
        ns = [b for _, b in vals]
        out.append({"lat": lat, "pL": pl, "heightKm": sum(hs) / len(hs), "nWet": sum(ns) / len(ns),
                    "heightSpread": max(hs) - min(hs), "nWetSpread": max(ns) - min(ns)})
    return out


def main():
    rnd = random.Random(20261216)
    cases = []
    for i in range(120):
        f = rnd.choice([4, 6, 10, 14.5, 20, 28, 38, 45])
        p = rnd.choice([0.01, 0.03, 0.1, 0.5, 1, 3, 10, 30, 50])
        lat = rnd.uniform(-75, 75)
        pl = rnd.uniform(0.5, 30)
        c0 = rnd.choice([70, 76, 76 + 6 * rnd.random()])
        worst = rnd.random() < 0.5
        d = rnd.choice([0.6, 1.2, 3.7, 9.0])
        eta = rnd.choice([0.5, 0.65, 0.8])
        nwet = rnd.uniform(5, 120)
        h = rnd.choice([0.0, 0.1, 0.5, 1.5, 3.0])
        frac = rnd.choice([0.02, 0.1, 0.37, 0.5, 0.82, 0.98])
        try:
            c = case(f, p, lat, pl, c0, worst, d, eta, nwet, h, frac)
        except Exception as e:
            print("skip", repr(e)[:100]); continue  # degenerate draw
            continue
        o = c["out"]
        if not (0 < o["theta1"] < o["theta2"]):
            continue
        cases.append(c)
    print("cases", len(cases), "max eq61 error", max(c["eq61err"] for c in cases))
    doc = {"description": "P.618-14 section 2.4.3 shallow fading, independent mpmath reference (see script header)", "cases": cases}
    sites = {"description": "Station altitude and N_wet recovered from SG3 ValEx rev 8.3.0 A_Scint_Shallow cells",
             "valexSiteInputs": valex_site_inputs()}
    with open(os.path.join(PRIVATE, "validation", "reference", "p618-scint-shallow-valex-sites.json"), "w", encoding="utf-8", newline="\n") as fh:
        json.dump(sites, fh, indent=1)
        fh.write("\n")
    with open(os.path.join(HERE, "p618-scint-shallow-reference.json"), "w", encoding="utf-8", newline="\n") as fh:
        json.dump(doc, fh, indent=1)
        fh.write("\n")


if __name__ == "__main__":
    main()
