"""Independent 40-digit reference for the above-the-MUF and ground-reflection losses of ITU-R P.533-14.

Run: python -I validation/reference/p533-hf-loss.py   (needs mpmath)

Typed from the rendered Recommendation (printed p. 12, section 5.2.2): equations 24 to 27.
  (24) Lm = 0 for f <= fb;  (25) E modes: Lm = 130 [(f/fb) - 1]^2, or 81 dB if smaller;
  (26) F2 modes: Lm = 36 [(f/fb) - 1]^(1/2), or 62 dB if smaller;  (27) Lg = 2 (n - 1).
No rftk code is imported and no ITU reference code is used (it follows P.533-12).
"""
import json, random, pathlib
from mpmath import mp, mpf, sqrt

mp.dps = 40


def lm(mode, f, fb):
    f, fb = mpf(f), mpf(fb)
    if f <= fb:
        return mpf(0)
    x = f / fb - 1
    if mode == 'E':
        return min(130 * x**2, mpf(81))
    return min(36 * sqrt(x), mpf(62))


rng = random.Random(533)
cases = []
for mode in ('E', 'F2'):
    for _ in range(40):
        fb = rng.uniform(2, 25)
        ratio = rng.choice([rng.uniform(0.3, 1.0), rng.uniform(1.0, 1.8), rng.uniform(1.8, 4.5), rng.uniform(1.0, 12.0)])
        f = fb * ratio
        cases.append({'mode': mode, 'f': f, 'fb': fb, 'lossDb': str(lm(mode, f, fb))})
    # f == fb exactly, and just above the cap crossing
    cases.append({'mode': mode, 'f': 10.0, 'fb': 10.0, 'lossDb': str(lm(mode, 10.0, 10.0))})
ground = [{'n': n, 'lossDb': str(2 * (n - 1))} for n in range(1, 13)]
out = pathlib.Path(__file__).with_name('p533-hf-loss-reference.json')
out.write_text(json.dumps({'aboveMuf': cases, 'ground': ground}, indent=1) + '\n')
