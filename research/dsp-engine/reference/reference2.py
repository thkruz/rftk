"""float64 references for the part 2 accuracy cases. Usage: python -I reference2.py <dir>
Reads <dir>/acc-inputs.rfxf, writes <dir>/acc-expected.rfxf with ref_<case> = per-frame single-frame power spectra
P[k] = |FFT(w x)[k]|^2 / (sum w)^2 in float64 (SciPy 1.15.1 / NumPy 2.2.6, pocketfft), windows from scipy.signal.get_window.
Also writes <dir>/nco-exact.json: exact NCO phase (fractions.Fraction, no rounding) at the drift checkpoints.
"""
import json, sys, os
from fractions import Fraction
import numpy as np
import scipy.fft, scipy.signal
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from reference import read, write

d = sys.argv[1]
inp = read(os.path.join(d, 'acc-inputs.rfxf'))
out = {}
WN = {0: 'hann', 1: 'blackmanharris'}
for name in list(inp):
    if not name.startswith('in_'):
        continue
    case = name[3:]
    n, wc, frames = (int(v) for v in inp['meta_' + case])
    w = scipy.signal.get_window(WN[wc], n)  # periodic (fftbins=True)
    x = np.asarray(inp[name], dtype=np.float64).reshape(frames, n, 2)
    z = x[..., 0] + 1j * x[..., 1]
    X = scipy.fft.fft(z * w, axis=1)
    out['ref_' + case] = ((X.real ** 2 + X.imag ** 2) / w.sum() ** 2).ravel()
write(os.path.join(d, 'acc-expected.rfxf'), out)
# exact NCO phase: f = float64(0.0731) as an exact rational; phase of sample m is frac(f*m)
f = Fraction(0.0731)
cps = {}
for secs in (1, 10, 60, 600):
    m = secs * 20_000_000
    cps[str(secs)] = {'lastBlockFirstPhaseCycles': float((f * (m - 256)) % 1), 'finalPhaseCycles': float((f * m) % 1)}
f32f = Fraction(float(np.float32(0.0731)))
f32 = {str(s): float((f32f * s * 20_000_000) % 1) for s in (1, 10, 60, 600)}
json.dump({'f64': cps, 'f32phaseExactFinal': f32}, open(os.path.join(d, 'nco-exact.json'), 'w'), indent=1)
print('ok', len(out), 'cases')
