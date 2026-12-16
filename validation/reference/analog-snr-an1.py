"""References for test/analog-snr-an1.test.ts (AM, DSB-SC and SSB demodulator output S/N). Writes analog-snr-an1-reference.json.

Run (pinned environment: validation/requirements.txt):
    python -I validation/reference/analog-snr-an1.py

Nothing here imports or calls rftk and no closed form S/N = gamma or eta gamma is used. For each random case:
  * Signal: the real passband waveform (tone-sum message, AM carrier plus message, DSB-SC, or upper sideband with the
    exact Hilbert partner of each tone) is built over one second, a whole number of periods of every tone. The received
    power is the time mean of s(t)^2. The coherent demodulator multiplies by 2 cos(2 pi fc t) and ideal low-pass filters
    (FFT, cut-off below fc); for AM the DC term is removed. The output signal power is the time mean of the square.
  * Noise: white Gaussian, two-sided PSD N0 / 2 W/Hz, passed by the ideal predetection band-pass filter (carrier +-W for
    DSB-SC and AM, fc to fc + W for the upper sideband). The demodulator output noise PSD is obtained by translating the
    band-pass PSD down and up by fc (multiplication by 2 cos gives S_out(f) = S_n(f - fc) + S_n(f + fc)) on a frequency grid and
    integrating it numerically over |f| < W with the midpoint rule; no variance formula for n_c is used.
  * Expected output S/N = output signal power / output noise power; gamma = received power / (N0 W) is also reported.
"""
import json
import os

import numpy as np

rng = np.random.default_rng(20261216)
FS = 2.0e6
T = np.arange(0, 1.0, 1.0 / FS)
FC = 200000.0
N = len(T)
freqs = np.fft.rfftfreq(N, 1.0 / FS)


def lowpass(x, cutoff):
    spec = np.fft.rfft(x)
    spec[freqs > cutoff] = 0
    return np.fft.irfft(spec, N)


def demod_noise_power(n0, w, lower, upper):
    """Integrate the demodulated noise PSD over |f| < w for a predetection band [lower, upper] around fc (one-sided positive band)."""
    edges = np.linspace(-w, w, 400001)
    f = 0.5 * (edges[1:] + edges[:-1])  # cell centres: midpoint rule, exact for the band-edge steps

    def sn(x):  # two-sided band-pass PSD, N0 / 2 on lower < |x| < upper
        a = np.abs(x)
        return np.where((a >= lower) & (a <= upper), n0 / 2.0, 0.0)

    sout = sn(f - FC) + sn(f + FC)
    return float(np.sum(sout) * (edges[1] - edges[0]))


cases = []
for k in range(24):
    w = 5000.0
    ntones = int(rng.integers(1, 4))
    amps = rng.uniform(0.1, 1.0, ntones)
    fk = rng.integers(1, int(w / 100) + 1, ntones) * 100.0  # tone frequencies up to W = 5 kHz
    fk[0] = w  # message occupies the full bandwidth W
    ph = rng.uniform(0, 2 * np.pi, ntones)
    m = sum(a * np.cos(2 * np.pi * f * T + p) for a, f, p in zip(amps, fk, ph))
    mh = sum(a * np.sin(2 * np.pi * f * T + p) for a, f, p in zip(amps, fk, ph))  # Hilbert transform of each tone
    ac = float(rng.uniform(0.5, 4.0))
    r = float(rng.choice([1.0, 50.0]))
    n0 = float(10 ** rng.uniform(-12, -9))
    carrier = np.cos(2 * np.pi * FC * T)
    quad = np.sin(2 * np.pi * FC * T)
    local = 2 * carrier
    out = {}
    # DSB-SC
    s = ac * m * carrier
    prx = float(np.mean(s**2)) / r
    y = lowpass(local * s, FC / 2)
    ps = float(np.mean(y**2)) / r
    pn = demod_noise_power(n0, w, FC - w, FC + w) 
    out["dsb"] = {"prx": prx, "gamma": prx / (n0 * w), "snr": ps / pn}
    # SSB (upper sideband)
    s = (ac / 2.0) * (m * carrier - mh * quad)
    prx = float(np.mean(s**2)) / r
    y = lowpass(local * s, FC / 2)
    ps = float(np.mean(y**2)) / r
    pn = demod_noise_power(n0, w, FC, FC + w)
    out["ssb"] = {"prx": prx, "gamma": prx / (n0 * w), "snr": ps / pn}
    # AM
    mm = m / (np.max(np.abs(m)) / 0.8)  # keep A + m positive
    a_c = ac
    s = (a_c + a_c * mm) * carrier
    msq = float(np.mean((a_c * mm) ** 2))
    prx = float(np.mean(s**2)) / r
    y = lowpass(local * s, FC / 2)
    y = y - np.mean(y)
    ps = float(np.mean(y**2)) / r
    pn = demod_noise_power(n0, w, FC - w, FC + w)
    out["am"] = {"prx": prx, "gamma": prx / (n0 * w), "snr": ps / pn, "carrierAmplitudeV": a_c, "messageMeanSquareV2": msq}
    for v in out.values():
        v["n0"] = n0
        v["w"] = w
    out["load"] = r
    cases.append(out)
with open(os.path.join(os.path.dirname(__file__), "analog-snr-an1-reference.json"), "w") as f:
    json.dump(cases, f)
print(len(cases))
