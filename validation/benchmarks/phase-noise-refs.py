"""Independent references for test/refs-phase-noise.test.ts. Run: python -I validation/benchmarks/phase-noise-refs.py
Prints JSON pasted as literals into the test. Nothing here uses rftk or the closed forms in src/oscillator:
the phase variance is the numerical integral (mpmath quad, 40 digits) of the single-sideband profile L(f).

Definitions (read from the printed sources):
  NIST SP 250-90 (Hati et al.) eqs. (3), (4): S_phi(f) = <phi_rms^2>/BW rad^2/Hz; L(f) = S_phi(f)/2.
  NIST 1840 (Howe 2002) eq. (12) with H(f) = 1: sigma_phi^2 = 2 integral L(f) df; eq. (9)/(13): sigma_t = sigma_phi/(2 pi f0).
  TI SLYT379 (Neu, Analog Applications Journal 3Q 2010) eq. (2): SNR_jitter = -20 log10(2 pi f_in t_jitter).
The SNR limit -10 log10(sigma_phi^2) is the same relation with sigma_phi = 2 pi f_in t_jitter.
Profile (the caller's model): L(f) = L0 for f < fc, L0 (fc/f)^2 for f >= fc.
"""
import json
from mpmath import mp, mpf, quad, log10, pi, sqrt, inf

mp.dps = 40

def var(plateau_db, fc, f1, f2):
    l0 = mpf(10) ** (mpf(plateau_db) / 10)
    fc, f1, f2 = mpf(fc), mpf(f1), mpf(f2)
    L = lambda f: l0 if f < fc else l0 * (fc / f) ** 2
    pts = sorted({f1, f2} | ({fc} if f1 < fc < f2 else set()))
    return 2 * quad(L, pts)

cases = [(-90, 1e4, 100, 5e3), (-90, 1e4, 2e4, 2e6), (-75, 1e4, 100, 18e6), (-80, 1e4, 50, 1e6), (-110, 3e3, 10, 1e5), (-100, 1e5, 1e3, 1e7)]
out = {"variance": [], "snr": [], "jitter_snr": [], "combine": []}
for c in cases:
    v = var(*c)
    out["variance"].append({"p": c, "sigma2": str(v)})
    out["snr"].append({"p": c, "snrDb": str(-10 * log10(v))})
# timing jitter t = sigma_phi/(2 pi f0), then TI eq (2) with f_in = f0
for c, f0 in zip(cases, (10e6, 100e6, 1e9, 50e6, 10e6, 2e9)):
    v = var(*c)
    t = sqrt(v) / (2 * pi * mpf(f0))
    out["jitter_snr"].append({"p": c, "f0": f0, "tJitterS": str(t), "snrDb": str(-20 * log10(2 * pi * mpf(f0) * t))})
for lv in ([-100], [-100, -100], [-90, -100, -110], [-120, -80], [-95.5, -101.25, -99, -130]):
    s = sum(mpf(10) ** (mpf(x) / 10) for x in lv)
    out["combine"].append({"levels": lv, "dbcHz": str(10 * log10(s))})
print(json.dumps(out, indent=1))
