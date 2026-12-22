"""References for test/fm-single-tone-an1.test.ts (single-tone FM output S/N above threshold).
Writes fm-single-tone-an1-reference.json.

Run (pinned environment: validation/requirements.txt):
    python -I validation/reference/fm-single-tone-an1.py

Nothing here imports or calls rftk. Two routes, neither the closed form 3 beta^2 (beta + 1):
 (a) eq. (1) of ITU Handbook on Satellite Communications (FSS) 4.1.1.1, s/n = (c/n) 3 ftt^2 B_RF p w / (f2^3 - f1^3), with
     f1 = 0, f2 = fm, ftt = peak deviation / sqrt 2 and B_RF from eq. (4) (2 (peak deviation + fm)), evaluated with numpy.
 (b) the discriminator noise density N0 f^2 / C (Hz^2/Hz) integrated with scipy.integrate.quad over [0, fm] against the tone
     power (peak deviation)^2 / 2, with C/N set from N0 and the same B_RF.
"""
import json
import math
import os

from scipy import integrate

cases = []
for beta in (0.2, 0.5, 1.0, 2.0, 5.0, 12.0):
    for fm in (1.0e3, 3.4e3, 4.0e6):
        for cn_db in (12.0, 20.0):
            for p_db, w_db in ((0.0, 0.0), (4.0, 2.5)):
                dev = beta * fm
                ftt = dev / math.sqrt(2)
                brf = 2 * (dev + fm)
                cn = 10 ** (cn_db / 10)
                a = cn_db + 10 * math.log10(3 * ftt**2 * brf / (fm**3 - 0.0**3)) + p_db + w_db
                # route (b): C = 1, N = C / cn in B_RF, N0 = N / B_RF
                n0 = (1.0 / cn) / brf
                noise, _ = integrate.quad(lambda f: n0 * f * f / 1.0, 0.0, fm, epsabs=0, epsrel=1e-13)
                b = 10 * math.log10((dev**2 / 2) / noise) + p_db + w_db
                assert abs(a - b) < 1e-9, (a, b)
                cases.append({"beta": beta, "fm": fm, "cn": cn_db, "p": p_db, "w": w_db, "eq1": a, "quad": b})
with open(os.path.join(os.path.dirname(__file__), "fm-single-tone-an1-reference.json"), "w") as f:
    json.dump(cases, f)
print(len(cases))
