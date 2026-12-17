"""Independent reference for ITU-R P.676-13 Annex 2 statistical terms: eq 31 / 34 (h_o), 33 (e_s), 40 and 41 (A_w, K_V).

Written from the printed Recommendation and the two data files of the Recommendation (Part 1: a_o..d_o, Part 2:
a_v..d_v), apart from the implementation: the data files are read here and interpolated linearly in frequency at
40 digits (mpmath), not taken from the tables embedded in src/propagation/p676-13-tables.ts. gamma_o (eq 30, 33) needs
the line-by-line oxygen model and is not recomputed here; the test checks the zenith oxygen attenuation as gamma_o
(from the library) times this script's h_o.

Run: python -I validation/reference/p676-annex2-statistical.py <part1.txt> <part2.txt>   (mpmath)
Writes validation/reference/p676-annex2-statistical-reference.json under the directory named by RFTK_PRIVATE_DATA.
"""

import json
import os
import random
import sys

import mpmath as mp

mp.mp.dps = 40
HERE = os.path.dirname(os.path.abspath(__file__))


def read_table(path):
    rows = []
    with open(path, encoding="utf8") as f:
        for line in f:
            parts = line.split()
            if parts:
                rows.append([mp.mpf(x) for x in parts])
    return rows


def interp(rows, f):
    f = mp.mpf(f)
    for a, b in zip(rows, rows[1:]):
        if a[0] <= f <= b[0]:
            w = (f - a[0]) / (b[0] - a[0])
            return [a[k] + w * (b[k] - a[k]) for k in range(1, len(a))]
    raise ValueError(f)


def main():
    part1, part2 = read_table(sys.argv[1]), read_table(sys.argv[2])
    rng = random.Random(676013)
    freqs = [1.0, 350.0, 118.75, 118.7, 118.8, 22.235, 183.31, 325.15, 60.0, 5.25, 349.9]
    freqs += [round(rng.uniform(1, 350), 3) for _ in range(61)]
    cases = []
    for f in freqs:
        el = round(rng.uniform(5, 90), 3)
        mean = {"pressureHPa": round(rng.uniform(600, 1050), 3), "temperatureK": round(rng.uniform(230, 315), 3),
                "waterVapourDensityGm3": round(rng.uniform(0.1, 28), 3)}
        exc = {"pressureHPa": round(rng.uniform(600, 1060), 3), "temperatureK": round(rng.uniform(230, 320), 3),
               "waterVapourDensityGm3": round(rng.uniform(0.1, 30), 3)}
        v = round(rng.uniform(0.2, 70), 3)
        a0, b0, c0, d0 = interp(part1, f)
        av, bv, cv, dv = interp(part2, f)
        h0 = a0 + b0 * mp.mpf(exc["temperatureK"]) + c0 * mp.mpf(exc["pressureHPa"]) + d0 * mp.mpf(exc["waterVapourDensityGm3"])
        kv = av + bv * mp.mpf(mean["waterVapourDensityGm3"]) + cv * mp.mpf(mean["temperatureK"]) + dv * mp.mpf(mean["pressureHPa"])
        s = mp.sin(mp.radians(mp.mpf(el)))
        aw_zenith = kv * mp.mpf(v)
        cases.append({
            "frequencyGHz": f, "elevationDeg": el, "mean": mean, "atExceedance": exc, "integratedWaterVapourKgM2": v,
            "coefficients": {k: mp.nstr(x, 25) for k, x in zip(["a0", "b0", "c0", "d0", "av", "bv", "cv", "dv"], [a0, b0, c0, d0, av, bv, cv, dv])},
            "h0": mp.nstr(h0, 25), "kv": mp.nstr(kv, 25), "awZenith": mp.nstr(aw_zenith, 25), "aw": mp.nstr(aw_zenith / s, 25),
            "sinElevation": mp.nstr(s, 25),
        })
    # ITU-derived coefficients: written to the private validation data (RFTK_PRIVATE_DATA), never to the public tree.
    with open(os.path.join(os.environ["RFTK_PRIVATE_DATA"], "validation", "reference", "p676-annex2-statistical-reference.json"), "w", encoding="utf8", newline="\n") as fh:
        json.dump({"cases": cases}, fh, indent=1)
        fh.write("\n")
    print("cases", len(cases))


main()
