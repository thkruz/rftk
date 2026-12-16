"""Independent reference values for the P.618-14 combination, cross-polarization and deep-fading functions.

Written from the Recommendation text (ITU-R P.618-14, sections 2.4.2, 2.5 and 4.1) with math only; it imports nothing
from rftk. Writes p618-b1-reference.json, read by test/p618-b1.test.ts.
Run: python -I validation/reference/p618-b1.py
"""

import json
import math
import os

L10 = math.log10


def xpd(f, el, tau, p, ap, sigma):
    # Section 4.1 steps 1-8, equations 71-78 (band edges: lower band below the edge, upper band at the edge)
    if f < 9:
        cf = 60 * L10(f) - 28.3
    elif f < 36:
        cf = 26 * L10(f) + 4.1
    else:
        cf = 35.9 * L10(f) - 11.3
    if f < 9:
        v = 30.8 * f ** -0.21
    elif f < 20:
        v = 12.8 * f ** 0.19
    elif f < 40:
        v = 22.6
    else:
        v = 13.0 * f ** 0.15
    ca = v * L10(ap)
    ctau = -10 * L10(1 - 0.484 * (1 + math.cos(math.radians(4 * tau))))
    cth = -40 * L10(math.cos(math.radians(el)))
    cs = 0.0053 * sigma ** 2
    rain = cf - ca + ctau + cth + cs
    cice = rain * (0.3 + 0.1 * L10(p)) / 2
    return {"cf": cf, "vf": v, "ca": ca, "ctau": ctau, "ctheta": cth, "csigma": cs, "xpdRain": rain, "cice": cice,
            "xpd": rain - cice}


def deep(f, theta_mrad, p, lat, pl, c0, worst):
    a = abs(lat)
    clat = 0 if a <= 53 else (-53 + a if a <= 60 else 7)
    kw = pl ** 1.5 * 10 ** ((c0 + clat) / 10)
    if worst:
        return {"kw": kw, "nu": 0.0, "a": 10 * L10(kw) + 9 * L10(f) - 55 * L10(1 + theta_mrad) - 10 * L10(p)}
    s = 1 if a <= 45 else -1
    nu = -1.8 - 5.6 * L10(1.1 + s * abs(math.cos(math.radians(2 * lat))) ** 0.7)
    return {"kw": kw, "nu": nu,
            "a": 10 * L10(kw) - nu + 9 * L10(f) - 59.5 * L10(1 + theta_mrad) - 10 * L10(p)}


def total(p, ar, ac, ag, a_s):
    if p <= 5:
        return ag + math.sqrt((ar + ac) ** 2 + a_s ** 2)
    return ag + math.sqrt(ac ** 2 + a_s ** 2)


def main():
    sig = {1: 0, 0.1: 5, 0.01: 10, 0.001: 15}
    xcases = []
    for f in (6, 7.5, 8.9, 9.1, 12, 19.9, 20.1, 30, 35.9, 36.1, 45, 55):
        for el, tau, p, ap in ((10, 0, 0.01, 12.0), (35, 45, 0.1, 3.2), (60, 90, 0.001, 40.0), (0, 22.5, 1, 0.8),
                               (50, 70, 0.01, 7.5)):
            r = xpd(f, el, tau, p, ap, sig[p])
            xcases.append({"f": f, "el": el, "tau": tau, "p": p, "ap": ap, "sigma": sig[p], **r})
    # a non-table canting sigma, passed by the caller
    r = xpd(14.25, 30, 10, 0.5, 2.0, 7.0)
    xcases.append({"f": 14.25, "el": 30, "tau": 10, "p": 0.5, "ap": 2.0, "sigma": 7.0, **r})
    dcases = []
    for f in (1, 6, 12.5, 30, 45):
        for lat, pl, c0, th, p in ((30, 8.0, 76, 20.0, 0.1), (47, 15.0, 70, 40.0, 1.0), (55, 3.0, 79, 12.0, 0.01),
                                  (56, 9.0, 82, 60.0, 5.0), (65, 2.0, 76, 85.0, 50.0), (-45, 20.0, 76, 30.0, 0.001),
                                  (-60.5, 5.0, 70, 25.0, 0.5)):
            for worst in (False, True):
                r = deep(f, th, p, lat, pl, c0, worst)
                dcases.append({"f": f, "lat": lat, "pl": pl, "c0": c0, "theta": th, "p": p, "worst": worst, **r})
    tcases = []
    for p in (0.001, 0.01, 1, 5, 5.5, 20, 50):
        for ar, ac, ag, a_s in ((12.0, 0.4, 0.7, 0.6), (0.0, 0.2, 0.3, 0.1), (3.3, 0.0, 0.0, 0.0), (25.0, 1.1, 2.2, 1.5)):
            tcases.append({"p": p, "ar": ar, "ac": ac, "ag": ag, "as": a_s, "at": total(p, ar, ac, ag, a_s)})
    doc = {"description": "independent P.618-14 reference values (validation/reference/p618-b1.py)",
           "xpd": xcases, "deep": dcases, "total": tcases}
    out = os.path.join(os.path.dirname(os.path.abspath(__file__)), "p618-b1-reference.json")
    with open(out, "w", encoding="utf-8", newline="\n") as fh:
        json.dump(doc, fh, indent=1)
        fh.write("\n")
    print(len(xcases), len(dcases), len(tcases))


main()
