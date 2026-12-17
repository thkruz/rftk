"""Independent reference for @rftk/demod. numpy and scipy only; nothing here is ported from the TypeScript.

Run from packages/demod, with NumPy and SciPy installed: python -I reference/make_fixtures.py

Writes test/vectors/cases.json. Each case holds a seeded signal specification (regenerated sample for sample by
test/gen.ts), the receiver configuration, and the reference results the receiver is compared with.

Reference algorithms (all zero-phase, computed at the input rate, then sliced to the audio rate):
  FM   channel Kaiser FIR (scipy.signal.firwin/kaiserord) -> unwrapped phase difference -> analog de-emphasis and analog
       Butterworth high-pass applied as complex frequency responses in the FFT domain -> FFT brick-wall audio band.
  AM   channel Kaiser FIR -> magnitude -> divide by mean envelope, subtract 1 -> FFT brick-wall audio band.
  SSB  FFT-domain sideband selection of the analytic signal (brick wall) -> real part.
  CW   FFT-domain brick wall around the carrier -> shift by the pitch -> real part.
"""

import json
import math
import os

import numpy as np
from scipy import signal

FS = 500000
HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, "..", "test", "vectors", "cases.json")


# ---- seeded generator, identical to test/gen.ts ---------------------------------------------------------------


class Mulberry32:
    def __init__(self, seed):
        self.a = seed & 0xFFFFFFFF

    def next(self):
        self.a = (self.a + 0x6D2B79F5) & 0xFFFFFFFF
        t = self.a
        t = ((t ^ (t >> 15)) * (t | 1)) & 0xFFFFFFFF
        t ^= (t + (((t ^ (t >> 7)) * (t | 61)) & 0xFFFFFFFF)) & 0xFFFFFFFF
        return ((t ^ (t >> 14)) & 0xFFFFFFFF) / 4294967296.0


def gaussian_pairs(seed, n):
    """n pairs of standard normals by Box-Muller: r = sqrt(-2 ln(1-u1)), (r cos 2 pi u2, r sin 2 pi u2)."""
    rng = Mulberry32(seed)
    i = np.empty(n)
    q = np.empty(n)
    for k in range(n):
        u1 = rng.next()
        u2 = rng.next()
        r = math.sqrt(-2.0 * math.log(1.0 - u1))
        i[k] = r * math.cos(2 * math.pi * u2)
        q[k] = r * math.sin(2 * math.pi * u2)
    return i, q


def make_signal(spec, fs, seconds):
    n = int(round(fs * seconds))
    t = np.arange(n) / fs
    x = np.zeros(n, dtype=np.complex128)
    for c in spec["components"]:
        if c["type"] == "fm":
            beta = c["devHz"] / c["toneHz"]
            x += c["amp"] * np.exp(1j * (2 * np.pi * c["offsetHz"] * t + beta * np.sin(2 * np.pi * c["toneHz"] * t)))
        elif c["type"] == "am":
            env = 1 + c["depth"] * np.cos(2 * np.pi * c["toneHz"] * t)
            x += c["amp"] * env * np.exp(1j * 2 * np.pi * c["offsetHz"] * t)
        elif c["type"] == "cx":
            x += c["amp"] * np.exp(1j * 2 * np.pi * c["freqHz"] * t)
        else:
            raise ValueError(c["type"])
    nz = spec.get("noise")
    if nz:
        # snrDb is relative to a carrier of amplitude refAmp, noise power taken in bandwidthHz.
        power = nz["refAmp"] ** 2 / 10 ** (nz["snrDb"] / 10) * fs / nz["bandwidthHz"]
        sigma = math.sqrt(power / 2)
        gi, gq = gaussian_pairs(nz["seed"], n)
        x += sigma * (gi + 1j * gq)
    return x


# ---- reference demodulators -----------------------------------------------------------------------------------


def lowpass_fir(fs, cutoff, transition, atten=70):
    numtaps, beta = signal.kaiserord(atten, transition / (fs / 2))
    numtaps |= 1
    return signal.firwin(numtaps, cutoff, window=("kaiser", beta), fs=fs)


def zero_phase(x, taps):
    return signal.fftconvolve(x, taps, mode="same")


def fft_apply(x, fs, response):
    """Apply a frequency response (callable of Hz, may be complex) to a real or complex signal by FFT."""
    spec = np.fft.fft(x)
    f = np.fft.fftfreq(len(x), 1 / fs)
    return np.fft.ifft(spec * response(f))


def mix(x, fs, off):
    return x * np.exp(-2j * np.pi * off * np.arange(len(x)) / fs)


def audio_post(a, fs, mode, bw, deemph_s, has_deemph):
    f_hi = {"wfm": 15000.0, "nfm": 3000.0, "am": bw / 2}[mode]

    def resp(f):
        r = (np.abs(f) <= f_hi).astype(complex)
        if mode == "wfm" and has_deemph:
            r = r / (1 + 1j * 2 * np.pi * f * deemph_s)
        if mode == "nfm":
            b, a_ = signal.butter(2, 2 * np.pi * 300.0, "highpass", analog=True)
            _, h = signal.freqs(b, a_, worN=2 * np.pi * f)
            r = r * h
        return r

    return np.real(fft_apply(a, fs, resp))


def ref_audio(case, x):
    cfg = case["config"]
    fs = cfg["inputRateHz"]
    mode = cfg["mode"]
    bw = cfg.get("bandwidthHz") or {"wfm": 200000, "nfm": 12500, "am": 10000, "usb": 2700, "lsb": 2700, "cw": 500}[mode]
    off = cfg.get("offsetHz", 0)
    ratio = round(fs / cfg["audioRateHz"])
    if mode in ("wfm", "nfm"):
        dev = 75000.0 if mode == "wfm" else 5000.0
        y = zero_phase(mix(x, fs, off), lowpass_fir(fs, bw / 2, 0.25 * bw))
        ph = np.unwrap(np.angle(y))
        d = np.append(np.diff(ph), 0.0) * fs / (2 * np.pi * dev)
        a = audio_post(d, fs, mode, bw, 75e-6, True)
    elif mode == "am":
        y = zero_phase(mix(x, fs, off), lowpass_fir(fs, bw / 2, 0.25 * bw))
        env = np.abs(y)
        mid = env[len(env) // 10 : -len(env) // 10]
        a = audio_post(env / np.mean(mid) - 1.0, fs, "am", bw, 0, False)
    elif mode in ("usb", "lsb"):
        n = len(x)
        t = np.arange(n) / fs
        sgn = 1 if mode == "usb" else -1

        def sel(f):
            fr = (f - off + fs / 2) % fs - fs / 2
            lo, hi = 300.0, 300.0 + bw
            return ((sgn * fr >= lo) & (sgn * fr <= hi)).astype(complex)

        a = np.real(fft_apply(x, fs, sel) * np.exp(-2j * np.pi * off * t))
    elif mode == "cw":
        n = len(x)
        t = np.arange(n) / fs
        pitch = cfg.get("cwPitchHz", 700)

        def sel(f):
            fr = (f - off + fs / 2) % fs - fs / 2
            return (np.abs(fr) <= bw / 2).astype(complex)

        a = np.real(fft_apply(x, fs, sel) * np.exp(-2j * np.pi * off * t) * np.exp(2j * np.pi * pitch * t))
    else:
        raise ValueError(mode)
    return a[::ratio]


def tone_fit(a, rate, hz):
    n = np.arange(len(a))
    m = np.stack([np.cos(2 * np.pi * hz * n / rate), np.sin(2 * np.pi * hz * n / rate), np.ones(len(a))], axis=1)
    sol, *_ = np.linalg.lstsq(m, a, rcond=None)
    resid = a - m @ sol
    total = np.sum((a - a.mean()) ** 2)
    return math.hypot(sol[0], sol[1]), 10 * math.log10(total / max(np.sum(resid**2), 1e-300))


# ---- cases ------------------------------------------------------------------------------------------------------


def fm(off, dev, tone, amp=1.0):
    return {"type": "fm", "offsetHz": off, "devHz": dev, "toneHz": tone, "amp": amp}


def am(off, depth, tone, amp=1.0):
    return {"type": "am", "offsetHz": off, "depth": depth, "toneHz": tone, "amp": amp}


def cx(freq, amp=1.0):
    return {"type": "cx", "freqHz": freq, "amp": amp}


def noise(seed, snr, ref, bw):
    return {"seed": seed, "snrDb": snr, "refAmp": ref, "bandwidthHz": bw}


def cfg(mode, audio=50000, fs=FS, **kw):
    return {"mode": mode, "inputRateHz": fs, "audioRateHz": audio, **kw}


CASES = [
    # name, kind (positive|negative), config, seconds, components, noise, measure Hz list (first is the wanted one)
    ("wfm_tone_1k_snr40", "positive", cfg("wfm", offsetHz=100000), 0.30, [fm(100000, 75000, 1000, 0.5)], noise(11, 40, 0.5, 200000), [1000], True),
    ("wfm_tone_15k_clean", "positive", cfg("wfm"), 0.30, [fm(0, 75000, 15000, 0.5)], None, [15000], True),
    ("wfm_adjacent_200k", "negative", cfg("wfm"), 0.30, [fm(0, 75000, 1000, 0.5), fm(200000, 75000, 2300, 0.5)], noise(12, 40, 0.5, 200000), [1000, 2300], False),
    ("wfm_am_only", "negative", cfg("wfm"), 0.30, [am(0, 0.5, 1000, 0.5)], noise(13, 40, 0.5, 200000), [1000], False),
    ("nfm_tone_1k_snr30_bw16k", "positive", cfg("nfm", bandwidthHz=16000, offsetHz=-20000), 0.30, [fm(-20000, 5000, 1000, 0.5)], noise(21, 30, 0.5, 12500), [1000], True),
    ("nfm_tone_1k_default_bw", "positive", cfg("nfm"), 0.30, [fm(0, 3000, 1000, 0.5)], None, [1000], True),
    ("nfm_tone_1k_48k", "positive", cfg("nfm", audio=48000, fs=48000, bandwidthHz=16000), 0.30, [fm(0, 5000, 1000, 0.5)], noise(22, 33, 0.5, 12500), [1000], True),
    # Deviation supported at 40 dB SINAD per channel width (noise free, 1 kHz tone). The 5 kHz at 12.5 kHz case is the documented limit.
    ("nfm_dev2k5_bw12k5", "positive", cfg("nfm", bandwidthHz=12500), 0.30, [fm(0, 2500, 1000, 0.5)], None, [1000], False),
    ("nfm_dev5k_bw16k", "positive", cfg("nfm", bandwidthHz=16000), 0.30, [fm(0, 5000, 1000, 0.5)], None, [1000], False),
    ("nfm_dev5k_bw25k", "positive", cfg("nfm", bandwidthHz=25000), 0.30, [fm(0, 5000, 1000, 0.5)], None, [1000], False),
    ("nfm_dev5k_bw12k5", "positive", cfg("nfm", bandwidthHz=12500), 0.30, [fm(0, 5000, 1000, 0.5)], None, [1000], False),
    ("nfm_adjacent_12k5", "negative", cfg("nfm"), 0.30, [fm(0, 3000, 1000, 0.5), fm(12500, 3000, 2300, 0.5)], noise(23, 30, 0.5, 12500), [1000, 2300], False),
    ("nfm_am_only", "negative", cfg("nfm"), 0.30, [am(0, 0.5, 1000, 0.5)], noise(24, 30, 0.5, 12500), [1000], False),
    ("am_tone_1k_100pct", "positive", cfg("am", offsetHz=30000), 0.60, [am(30000, 1.0, 1000, 0.2)], noise(31, 50, 0.2, 10000), [1000], True),
    ("am_fm_only", "negative", cfg("am"), 0.60, [fm(0, 1500, 1000, 0.2)], None, [1000], False),
    ("usb_tone_1k", "positive", cfg("usb", offsetHz=25000), 0.30, [cx(26000, 0.3)], noise(41, 40, 0.3, 2700), [1000], True),
    ("usb_opposite_sideband", "negative", cfg("usb"), 0.30, [cx(700, 0.3), cx(-1300, 0.3)], None, [700, 1300], False),
    ("lsb_tone_1k", "positive", cfg("lsb", offsetHz=-25000), 0.30, [cx(-26000, 0.3)], noise(42, 40, 0.3, 2700), [1000], True),
    ("lsb_opposite_sideband", "negative", cfg("lsb"), 0.30, [cx(-700, 0.3), cx(1300, 0.3)], None, [700, 1300], False),
    ("cw_carrier_700", "positive", cfg("cw", offsetHz=10000), 0.30, [cx(10000, 0.3)], noise(51, 40, 0.3, 500), [700], True),
    ("cw_carrier_plus_100", "positive", cfg("cw", offsetHz=10000), 0.30, [cx(10100, 0.3)], None, [800], True),
    ("cw_outside_passband", "negative", cfg("cw"), 0.30, [cx(0, 0.3), cx(2000, 0.3)], None, [700, 2700], False),
]


def build():
    cases = []
    for name, kind, config, seconds, comps, nz, measure, want_wave in CASES:
        spec = {"components": comps}
        if nz:
            spec["noise"] = nz
        x = make_signal(spec, config["inputRateHz"], seconds)
        a = ref_audio({"config": config}, x)
        rate = config["audioRateHz"]
        skip = int(0.08 * rate)
        seg = a[skip : len(a) - skip]
        amps = {}
        sinad = None
        for k, hz in enumerate(measure):
            amp, s = tone_fit(seg, rate, hz)
            amps[str(hz)] = amp
            if k == 0:
                sinad = s
        case = {
            "name": name,
            "kind": kind,
            "config": config,
            "seconds": seconds,
            "skipS": 0.08,
            "signal": spec,
            "measureHz": measure,
            "ref": {"amplitude": amps, "sinadDb": sinad},
        }
        if want_wave:
            start = skip + int(0.02 * rate)
            case["ref"]["excerpt"] = {"start": start, "values": [round(float(v), 6) for v in a[start : start + 600]]}
        cases.append(case)
    return cases


if __name__ == "__main__":
    out = {"generator": "reference/make_fixtures.py", "numpy": np.__version__, "scipy": __import__("scipy").__version__, "cases": build()}
    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    with open(OUT, "w", newline="\n") as fh:
        json.dump(out, fh, indent=1)
        fh.write("\n")
    for c in out["cases"]:
        print(c["name"], {k: round(v, 5) for k, v in c["ref"]["amplitude"].items()}, "sinad", None if c["ref"]["sinadDb"] is None else round(c["ref"]["sinadDb"], 1))
