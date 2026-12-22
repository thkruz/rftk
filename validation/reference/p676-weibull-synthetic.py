"""Independent reference for the public synthetic tests of the Weibull water vapour method.

Run: python -I validation/reference/p676-weibull-synthetic.py      (mpmath)
Writes validation/reference/p676-weibull-synthetic-reference.json next to this file.

Nothing here imports rftk and no ITU map or coefficient value is used: the map cells and the K_V coefficients are made up
(seeded random numbers). Evaluated at 40 digits from the printed text:
  P.2145-0 section 2.2 steps e and f (Weibull parameters): X_i = lambda_i' exp(-(alt - alt_i) / vsch_i) for the scale
    parameter and X_i = k_i' for the shape parameter, then P.1144 Annex 1 bilinear interpolation of the four X_i.
  P.676-13 Annex 2 equations 42 and 43:
    A_w = lambda_V K_V [-ln(p/100)]^(1/k_V) / sin(theta),  K_V = a_V + b_V rho_ws + c_V T_s + d_V P_s,
  with the coefficients linearly interpolated in frequency between two table rows.
"""
import json
import os
import random

import mpmath as mp

mp.mp.dps = 40
HERE = os.path.dirname(os.path.abspath(__file__))
rng = random.Random(2145676)
STEP = mp.mpf("0.25")


def bilinear(vals, lat, lon, lat0, lon0):
    fr = (mp.mpf(lat) - mp.mpf(lat0)) / STEP  # fractional row, 0..1 inside the cell
    fc = (mp.mpf(lon) - mp.mpf(lon0)) / STEP
    v00, v01, v10, v11 = [mp.mpf(v) for v in vals]
    return (1 - fr) * (1 - fc) * v00 + (1 - fr) * fc * v01 + fr * (1 - fc) * v10 + fr * fc * v11


map_cases = []
for _ in range(30):
    lat0 = rng.randrange(-300, 300) * 0.25
    lon0 = rng.randrange(-700, 700) * 0.25
    lat = lat0 + rng.choice([0.0, 0.25, rng.uniform(0, 0.25)])
    lon = lon0 + rng.choice([0.0, 0.25, rng.uniform(0, 0.25)])
    lam = [round(rng.uniform(5, 60), 3) for _ in range(4)]
    k = [round(rng.uniform(1.5, 12), 4) for _ in range(4)]
    vsch = [round(rng.uniform(1.5, 3.0), 3) for _ in range(4)]
    zg = [round(rng.uniform(0, 3), 4) for _ in range(4)]
    alt = round(rng.uniform(0, 3.5), 4)
    scaled = [mp.mpf(l) * mp.exp(-(mp.mpf(alt) - mp.mpf(z)) / mp.mpf(s)) for l, z, s in zip(lam, zg, vsch)]
    map_cases.append({
        "latStartDeg": lat0, "lonStartDeg": lon0, "lat": lat, "lon": lon, "heightKm": alt,
        "scale": lam, "shape": k, "scaleHeightKm": vsch, "groundHeightKm": zg,
        "expectedScale": mp.nstr(bilinear(scaled, lat, lon, lat0, lon0), 30),
        "expectedShape": mp.nstr(bilinear(k, lat, lon, lat0, lon0), 30),
        # contrast values a wrong treatment would give (shape scaled with vsch like lambda; scale left unscaled)
        "wrongShapeScaled": mp.nstr(bilinear([mp.mpf(a) * mp.exp(-(mp.mpf(alt) - mp.mpf(z)) / mp.mpf(s)) for a, z, s in zip(k, zg, vsch)], lat, lon, lat0, lon0), 30),
        "wrongScaleUnscaled": mp.nstr(bilinear(lam, lat, lon, lat0, lon0), 30),
    })

kv_rows = [[1.0, 0.001, 0.0002, 0.00001, 0.000001], [350.0, 0.5, 0.01, 0.0003, 0.00002]]
att_cases = []
for _ in range(40):
    f = round(rng.uniform(1, 350), 3)
    el = round(rng.uniform(5, 90), 3)
    mean = {"pressureHPa": round(rng.uniform(600, 1050), 3), "temperatureK": round(rng.uniform(230, 315), 3),
            "waterVapourDensityGm3": round(rng.uniform(0.1, 28), 3)}
    p = rng.choice([0.01, 0.1, 0.5, 1, 5, 20, 50, 99, 100, round(rng.uniform(0.01, 99), 3)])
    lam = round(rng.uniform(5, 60), 3)
    k = round(rng.uniform(1.5, 12), 4)
    w = (mp.mpf(f) - kv_rows[0][0]) / (kv_rows[1][0] - kv_rows[0][0])
    av, bv, cv, dv = [mp.mpf(kv_rows[0][j]) + w * (mp.mpf(kv_rows[1][j]) - mp.mpf(kv_rows[0][j])) for j in range(1, 5)]
    kv = av + bv * mp.mpf(mean["waterVapourDensityGm3"]) + cv * mp.mpf(mean["temperatureK"]) + dv * mp.mpf(mean["pressureHPa"])  # 43
    v = mp.mpf(lam) * (-mp.log(mp.mpf(p) / 100)) ** (1 / mp.mpf(k))
    zen = kv * v
    att_cases.append({"frequencyGHz": f, "elevationDeg": el, "mean": mean, "percent": p, "weibullScaleKgM2": lam,
                      "weibullShape": k, "kv": mp.nstr(kv, 30), "integratedWaterVapour": mp.nstr(v, 30),
                      "zenithDb": mp.nstr(zen, 30), "attenuationDb": mp.nstr(zen / mp.sin(mp.radians(mp.mpf(el))), 30)})

with open(os.path.join(HERE, "p676-weibull-synthetic-reference.json"), "w", encoding="utf8", newline="\n") as fh:
    json.dump({"kvRows": kv_rows, "mapCases": map_cases, "attenuationCases": att_cases}, fh, indent=1)
    fh.write("\n")
print(len(map_cases), len(att_cases))
