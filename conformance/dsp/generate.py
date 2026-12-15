"""Independent expectations for the rftk DSP conversion-to-spectrum case (phase 1).

Run with the pinned venv:  D:/code/tmp/rftk-audit/scipy-scratch/venv/Scripts/python.exe -I conformance/dsp/generate.py
Writes conformance/dsp/phase1-cases.json. Everything is computed here in float64 with numpy, scipy (FIR design only)
and mpmath (a high-precision cross-check). No rftk output is read. Fixed seeds; the output file is deterministic.
"""
import json, math, pathlib
import numpy as np
from scipy.signal import firwin, lfilter
import mpmath as mp

FS = 48000.0
NTAPS = 63
CUTOFF = 5000.0
DEC = 4
NFFT = 256
AVG = 8
NIN = NFFT * AVG * DEC              # 8192 input samples -> 2048 decimated -> 8 frames of 256
BASE = (1 << 40) + 5                # first sample index of the stream: beyond 2^32, exercises bigint / u64
OUT_RATE = FS / DEC
BIN_HZ = OUT_RATE / NFFT            # 46.875
FLOOR = 1e-30

taps = firwin(NTAPS, CUTOFF, fs=FS, window=("kaiser", 7.0))
taps = [float(t) for t in taps]


# ---- format encode/decode: written from API.md 2.1.1, not from rftk code -------------------------------------------
def encode(fmt, x):
    x = np.asarray(x, dtype=np.float64)
    if fmt == "cf32":
        return x.astype("<f4")
    if fmt == "cs16":
        return np.clip(np.rint(32768.0 * x), -32768, 32767).astype("<i2")
    if fmt == "cs8":
        return np.clip(np.rint(128.0 * x), -128, 127).astype("i1")
    if fmt == "cu8":
        return np.clip(np.rint(127.5 + 127.5 * x), 0, 255).astype("u1")
    raise ValueError(fmt)


def decode(fmt, a):
    a = np.asarray(a, dtype=np.float64)
    return {"cf32": a, "cs16": a / 32768.0, "cs8": a / 128.0, "cu8": (a - 127.5) / 127.5}[fmt]


def window(name, n):
    k = np.arange(n)
    if name == "rect":
        return np.ones(n)
    if name == "hann":
        return 0.5 - 0.5 * np.cos(2 * np.pi * k / n)
    if name == "blackman-harris-4":
        a = (0.35875, 0.48829, 0.14128, 0.01168)
        return a[0] - a[1] * np.cos(2 * np.pi * k / n) + a[2] * np.cos(4 * np.pi * k / n) - a[3] * np.cos(6 * np.pi * k / n)
    raise ValueError(name)


def tone(freq_hz, amp, n, phase=0.0):
    k = np.arange(n)
    return amp * np.exp(1j * (2 * np.pi * freq_hz * k / FS + phase))


def pipeline(fmt, raw, mix_hz, win):
    """Full float64 reference: decode -> mix -> FIR -> decimate (phase 0) -> windowed DFT -> power average -> dBFS."""
    n = len(raw) // 2
    x = decode(fmt, raw.astype(np.float64)[0::2]) + 1j * decode(fmt, raw.astype(np.float64)[1::2])
    f = mix_hz / FS
    idx = np.arange(n, dtype=np.float64)
    ph = idx * f
    ph = ph - np.floor(ph)
    mixed = x * np.exp(1j * 2 * np.pi * ph)
    y = lfilter(taps, 1.0, mixed)
    dec = y[::DEC]
    w = window(win, NFFT)
    sw = w.sum()
    nfr = len(dec) // NFFT
    acc = np.zeros(NFFT)
    for i in range(nfr):
        seg = dec[i * NFFT:(i + 1) * NFFT]
        acc += np.abs(np.fft.fft(w * seg)) ** 2 / sw ** 2
    p = acc / nfr
    dbfs = 10 * np.log10(np.maximum(p, FLOOR))
    final_phase = (n * f) % 1.0
    return x, dec, dbfs, nfr, final_phase


def mp_bin(dec_frame, w, k):
    """mpmath direct DFT of one bin, 40 digits, as a cross-check of numpy's FFT."""
    mp.mp.dps = 40
    s = mp.mpc(0)
    for n, (v, wn) in enumerate(zip(dec_frame, w)):
        s += mp.mpc(float(v.real), float(v.imag)) * mp.mpf(float(wn)) * mp.expjpi(-2 * mp.mpf(k) * n / len(w))
    return float(abs(s) ** 2)


def freq_resp(f_hz):
    """FIR magnitude response at f_hz (input rate), direct sum in float64."""
    n = np.arange(NTAPS)
    return abs(np.sum(np.array(taps) * np.exp(-1j * 2 * np.pi * f_hz / FS * n)))


def hexof(a, dtype):
    return np.asarray(a).astype(dtype).tobytes().hex()


def chunk_plan(kind, total):
    if kind == "single":
        return [total]
    if kind == "small":
        sizes = [7]
    else:
        sizes = [1, 2, 3, 5, 7, 11, 13, 17, 19, 23, 29, 31, 37, 41, 43, 47, 53, 59, 61, 67, 71, 73, 79, 83, 89, 97, 101, 4, 8, 64, 257]
    out, s, i = [], 0, 0
    while s < total:
        c = min(sizes[i % len(sizes)], total - s)
        out.append(c)
        s += c
        i += 1
    return out


rng = np.random.Generator(np.random.PCG64(np.random.SeedSequence([20261214, 1])))
cases = []


def add_case(cid, fmt, mix_hz, win, sig, notes, tones=None, quant_tol_db=0.05):
    raw_f = np.empty(2 * NIN)
    raw_f[0::2] = sig.real
    raw_f[1::2] = sig.imag
    raw = encode(fmt, raw_f)
    x, dec, dbfs, nfr, final_phase = pipeline(fmt, raw, mix_hz, win)
    assert nfr == AVG and len(dec) == NFFT * AVG
    dt = {"cf32": "<f4", "cs16": "<i2", "cs8": "i1", "cu8": "u1"}[fmt]
    pk = int(np.argmax(dbfs))
    # high-precision cross-check of the peak bin on the first decimated frame
    w = window(win, NFFT)
    ref_p = abs(np.fft.fft(w * dec[:NFFT])[pk]) ** 2
    assert abs(mp_bin(dec[:NFFT], w, pk) - ref_p) < 1e-9 * max(ref_p, 1e-12)
    case = {
        "id": cid, "notes": notes, "format": fmt, "mixHz": mix_hz, "window": win,
        "startSample": str(BASE), "inputSamples": NIN,
        "inputHex": hexof(raw, dt),
        "expect": {
            "decimatedCount": len(dec),
            "decimatedF64Hex": hexof(np.stack([dec.real, dec.imag], 1).reshape(-1), "<f8"),
            "dbfs": [float(v) for v in dbfs],
            "peakBin": pk,
            "peakFreqHz": float((pk if pk < NFFT // 2 else pk - NFFT) * BIN_HZ),
            "peakDbfs": float(dbfs[pk]),
            "framesAveraged": nfr,
            "firstSample": str(BASE),
            "lastSample": str(BASE + (len(dec) - 1) * DEC),
            "finalNcoPhaseCycles": final_phase,
        },
    }
    if tones:
        case["expect"]["analytic"] = tones
    cases.append(case)
    return case


def analytic(freq_after_mix_hz, amp, win, centred):
    """Closed-form expectation for a single tone: bin, and (if bin-centred) 20log10(amp*|H|) (coherent gain divided out)."""
    kf = freq_after_mix_hz / BIN_HZ
    d = {"toneHz": freq_after_mix_hz, "bin": int(round(kf)) % NFFT, "firGain": 0.0}
    g = freq_resp(freq_after_mix_hz)
    d["firGain"] = g
    if centred:
        d["dbfs"] = 20 * math.log10(amp * g)
    return d


# 1. positive off-DC tone passes, negative one is rejected; cf32; hann
k40 = 40 * BIN_HZ
sig = tone(k40, 0.5, NIN, 0.3) + tone(-12000.0, 0.25, NIN, 1.1)
add_case("pos_pass_neg_reject_cf32", "cf32", 0.0, "hann", sig,
         "tone +1875 Hz (bin 40, amp .5) passes; tone -12000 Hz (amp .25) is rejected by the FIR", analytic(k40, 0.5, "hann", True))

# 2. negative off-DC tone passes, positive rejected; cs16; blackman-harris-4
km = -56 * BIN_HZ
sig = tone(km, 0.4, NIN, -0.7) + tone(15000.0, 0.3, NIN, 2.0)
add_case("neg_pass_pos_reject_cs16", "cs16", 0.0, "blackman-harris-4", sig,
         "tone -2625 Hz (bin 200, amp .4) passes; tone +15000 Hz is rejected", analytic(km, 0.4, "blackman-harris-4", True))

# 3. not bin-centred (bin 40.3); cs8; hann
koff = 40.3 * BIN_HZ
sig = tone(koff, 0.5, NIN, 0.9)
add_case("offbin_cs8", "cs8", 0.0, "hann", sig,
         "tone at bin 40.3 (scalloping): peak sits on bin 40, level reads below amp*gain, no closed-form level asserted", analytic(koff, 0.5, "hann", False))

# 4. noise; cu8; hann
sig = 0.2 * (rng.standard_normal(NIN) + 1j * rng.standard_normal(NIN))
add_case("noise_cu8", "cu8", 0.0, "hann", sig, "seeded complex white noise sigma 0.2 per axis, quantised to cu8")

# 5. mixer sign: tone at +7000 Hz with NCO -5125 Hz lands at +1875 Hz (bin 40); wrong sign gives 12125 Hz (rejected)
sig = tone(7000.0, 0.5, NIN, 0.2) + tone(-3000.0, 0.2, NIN, 0.4)
add_case("mix_sign_cs16", "cs16", -5125.0, "hann", sig,
         "mix by -5125 Hz moves +7000 Hz to +1875 Hz (bin 40); decoy -3000 Hz moves to -8125 Hz (rejected)", analytic(7000.0 - 5125.0, 0.5, "hann", True))

# ---- format table: original floats incl. rails, zero/midpoint, clipping --------------------------------------------
orig = [-2.0, -1.5, -1.0, -0.999, -0.5, -1 / 128, -1 / 255, 0.0, 1 / 255, 1 / 128, 0.5, 0.9921875, 0.999, 1.0, 1.5, 2.0]
formats = {}
for fmt, dt in (("cf32", "<f4"), ("cs16", "<i2"), ("cs8", "i1"), ("cu8", "u1")):
    codes = encode(fmt, np.array(orig))
    formats[fmt] = {
        "original": orig, "codesHex": hexof(codes, dt),
        "decodedF64": [float(v) for v in decode(fmt, codes.astype(np.float64))],
    }
all8 = {}
for fmt, dt, rng_ in (("cs8", "i1", np.arange(-128, 128)), ("cu8", "u1", np.arange(0, 256))):
    all8[fmt] = {"codesHex": hexof(rng_, dt), "decodedF64": [float(v) for v in decode(fmt, rng_.astype(np.float64))]}
s16 = np.concatenate([np.arange(-32768, 32768, 257), [-32768, -1, 0, 1, 32767]])
all8["cs16"] = {"codesHex": hexof(s16, "<i2"), "decodedF64": [float(v) for v in decode("cs16", s16.astype(np.float64))]}

doc = {
    "schema": "rftk-dsp-conformance/1",
    "generator": "conformance/dsp/generate.py",
    "libs": {"numpy": np.__version__, "mpmath": mp.__version__},
    "params": {"sampleRateHz": FS, "decimation": DEC, "fftSize": NFFT, "averages": AVG, "outputRateHz": OUT_RATE,
               "binWidthHz": BIN_HZ, "taps": taps, "firHistory": NTAPS - 1, "dbfsFloor": -300.0},
    "tolerances": {"decimatedAbs": 5e-6, "dbfsAbs": 0.05, "dbfsCompareAbove": -90.0, "dbfsBelowCeiling": -80.0,
                   "analyticAbsDb": 0.1, "ncoPhaseAbs": 1e-9},
    "chunkPlans": {k: chunk_plan(k, NIN) for k in ("single", "irregular", "small")},
    "formats": formats, "allCodes": all8,
    "cases": cases,
}
out = pathlib.Path(__file__).with_name("phase1-cases.json")
out.write_text(json.dumps(doc, separators=(",", ":")) + "\n", encoding="utf-8")
print("wrote", out, out.stat().st_size, "bytes;", len(cases), "cases")
for c in cases:
    e = c["expect"]
    print(c["id"], "peakBin", e["peakBin"], "peakDbfs %.3f" % e["peakDbfs"], e.get("analytic", {}).get("dbfs"))
