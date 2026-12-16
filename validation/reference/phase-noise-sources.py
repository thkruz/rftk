"""Independent references for test/phase-noise-sources.test.ts.

Run (pinned environment: validation/requirements.txt, mpmath 1.3.0):
    python -I validation/reference/phase-noise-sources.py

Nothing here imports or calls rftk. Written from the printed source text:
  IEEE Std 1139-2022, Table A.1 (corrected by the 3 January 2023 correction sheet): L(f) = (1/2) S_phi,1-sided(f) and
      the classical variance int_0^inf 2 L(f) df.
  NIST SP 1065, section 5.2.19, eqs. (38)-(41): S_phi(f) = K f^x; x = (dB1 - dB2) / (10 (log f1 - log f2));
      K = 10^((dB1/10) - x log f1); int_f1^f2 S_phi df = K (f2^(x+1) - f1^(x+1)) / (x + 1) for x != -1 (log is base 10).
      For x = -1 the printed special case is misprinted (x = 1, log without a base); the integral of K/f is K ln(f2/f1)
      and that is what the x = -1 case uses.
  NIST SP 1065 p. 35: the ratio of total phase noise to signal power is 10 log (delta phi^2).
S_phi in dB re 1 rad^2/Hz is L in dBc/Hz plus 10 log10(2) (Table A.1: S_phi = 2 L); NIST rounds this to "adding 3 dB".
"""
import json
import os

import mpmath as mp

mp.mp.dps = 50
TEN = mp.mpf(10)


def seg_integral(f1, db1, f2, db2, lo, hi):
    """Eqs. (39)-(41) for one table segment, integrated over [lo, hi] inside it. dB values are S_phi in dB re 1 rad^2/Hz."""
    f1, f2, lo, hi = map(mp.mpf, (f1, f2, lo, hi))
    x = (mp.mpf(db1) - mp.mpf(db2)) / (10 * (mp.log10(f1) - mp.log10(f2)))
    k = TEN ** (mp.mpf(db1) / 10 - x * mp.log10(f1))
    if abs(x + 1) < mp.mpf(10) ** -30:
        return x, k * mp.log(hi / lo)
    return x, k * (hi ** (x + 1) - lo ** (x + 1)) / (x + 1)


def variance(points, lo, hi):
    """points: (offset Hz, L dBc/Hz). Returns phase variance rad^2 = sum of eq. (41) segments of S_phi = 2 L."""
    shift = 10 * mp.log10(2)
    tot = mp.mpf(0)
    for (fa, la), (fb, lb) in zip(points, points[1:]):
        x0, y0 = max(lo, fa), min(hi, fb)
        if y0 > x0:
            _, v = seg_integral(fa, mp.mpf(la) + shift, fb, mp.mpf(lb) + shift, x0, y0)
            tot += v
    return tot


out = {}
# Table A.1: L = -90 dBc/Hz gives S_phi = 2e-9 rad^2/Hz and a variance int 2 L df.
out['tableA1'] = {'S_phi_for_minus90_dBc': float(2 * TEN ** mp.mpf(-9)), 'variance_flat_100_5000': float(2 * TEN ** mp.mpf(-9) * 4900)}

# Profile with segments x = -2, 0 (flat), -3 (from the printed eq. 39, S_phi dB = L + 10 log10 2).
prof = [(100, -70), (1000, -90), (10000, -90), (100000, -120)]
cases = [(100, 1000), (200, 700), (1000, 10000), (3000, 50000), (100, 100000), (1000, 100000)]
out['profile'] = {'points': prof, 'cases': []}
for lo, hi in cases:
    v = variance(prof, lo, hi)
    out['profile']['cases'].append({'lowerHz': lo, 'upperHz': hi, 'varianceRad2': float(v), 'ssbPowerDbc': float(10 * mp.log10(v / 2)), 'snrCeilingDb': float(-10 * mp.log10(v))})
# Exponents recovered by eq. (39)
out['profile']['exponents'] = [float(seg_integral(a[0], a[1], b[0], b[1], a[0], b[0])[0]) for a, b in zip(prof, prof[1:])]
# Levels from eqs. (39)-(40) at offsets in segments: L = 10 log10(K f^x / 2)
lv = []
for f in (100, 316.2277660168379, 1000, 5000, 10000, 20000, 100000):
    for (fa, la), (fb, lb) in zip(prof, prof[1:]):
        if fa <= f <= fb:
            db1, db2 = mp.mpf(la) + 10 * mp.log10(2), mp.mpf(lb) + 10 * mp.log10(2)
            x = (db1 - db2) / (10 * (mp.log10(fa) - mp.log10(fb)))
            k = TEN ** (db1 / 10 - x * mp.log10(fa))
            lv.append({'offsetHz': f, 'levelDbcHz': float(10 * mp.log10(k * mp.mpf(f) ** x / 2))})
            break
out['profile']['levels'] = lv

# x = -1 segment (-10 dB/decade): 1e3 -> 1e4.
p1 = [(1000, -90), (10000, -100)]
v1 = variance(p1, 1000, 10000)
v1b = variance(p1, 2000, 5000)
out['x_minus_1'] = {'points': p1, 'cases': [{'lowerHz': 1000, 'upperHz': 10000, 'varianceRad2': float(v1)}, {'lowerHz': 2000, 'upperHz': 5000, 'varianceRad2': float(v1b)}]}

with open(os.path.join(os.path.dirname(os.path.abspath(__file__)), 'phase-noise-sources-reference.json'), 'w') as f:
    json.dump(out, f, indent=2)
print(json.dumps(out, indent=1))
