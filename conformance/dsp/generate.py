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


def pipeline(fmt, raw, mix_hz, win, n0=0, skip=0):
    """Full float64 reference: decode -> mix -> FIR -> decimate (phase 0) -> windowed DFT -> power average -> dBFS."""
    n = len(raw) // 2
    x = decode(fmt, raw.astype(np.float64)[0::2]) + 1j * decode(fmt, raw.astype(np.float64)[1::2])
    f = mix_hz / FS
    idx = np.arange(n, dtype=np.float64)
    ph = (idx + n0) * f   # n0: samples between the NCO anchor and this segment's first sample (API.md 2.4 R2)
    ph = ph - np.floor(ph)
    mixed = x * np.exp(1j * 2 * np.pi * ph)
    y = lfilter(taps, 1.0, mixed)
    dec = y[skip::DEC]  # skip: first output is the next grid index (n - anchor) % DEC == 0 at or after the segment start (R1)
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


# ======================================================================================================================
# Demo recording and expectations (used by `pnpm demo:dsp` and packages/dsp/test/api-*.test.ts).
# Everything here is computed by this script from closed-form tones; no rftk output is read. The graph is the phase 1
# graph (63-tap kaiser FIR, decimation 4, 256-point hann FFT, 8 linear averages) with the NCO at -6000 Hz.
# ======================================================================================================================
import hashlib

HERE = pathlib.Path(__file__).parent
DEMO_FMT, DEMO_MIX, DEMO_WIN = "cs16", -6000.0, "hann"
DEMO_SEGMENTS = 3
DEMO_N = NIN * DEMO_SEGMENTS                      # 24576 samples = 3 spectra with no gap
DEMO_TONE_HZ = 6984.375                           # +984.375 Hz after the mixer = bin 21 exactly
DEMO_TONE_AMP = 0.5
DEMO_DECOY_HZ = 20000.0                           # +14000 Hz after the mixer: FIR stopband, aliases to +2000 Hz (bin 43) at 12 kHz
DEMO_DECOY_AMP = 0.25
DEMO_REJECT_BIN = 43
GAP_AT, GAP_DROP = 12000, 777                     # deliberately not a multiple of the 4 x 256 FFT frame

demo_sig = tone(DEMO_TONE_HZ, DEMO_TONE_AMP, DEMO_N, 0.3) + tone(DEMO_DECOY_HZ, DEMO_DECOY_AMP, DEMO_N, 1.1)
demo_f = np.empty(2 * DEMO_N)
demo_f[0::2] = demo_sig.real
demo_f[1::2] = demo_sig.imag
demo_raw = encode(DEMO_FMT, demo_f)               # int16, interleaved I,Q


def spectra_of_segment(raw_seg, seg_start, n0=0, skip=0):
    """Independent expectation for one contiguous segment: full float64 pipeline, then one averaged spectrum per AVG frames."""
    _, dec, _, nfr, _ = pipeline(DEMO_FMT, raw_seg, DEMO_MIX, DEMO_WIN, n0, skip)
    w = window(DEMO_WIN, NFFT)
    sw = w.sum()
    out = []
    nwin = nfr // AVG
    for j in range(nwin):
        acc = np.zeros(NFFT)
        for i in range(AVG):
            f0 = (j * AVG + i) * NFFT
            acc += np.abs(np.fft.fft(w * dec[f0:f0 + NFFT])) ** 2 / sw ** 2
        db = 10 * np.log10(np.maximum(acc / AVG, FLOOR))
        pk = int(np.argmax(db))
        first = j * AVG * NFFT
        out.append({
            "peakBin": pk, "peakFreqHz": float((pk if pk < NFFT // 2 else pk - NFFT) * BIN_HZ), "peakDbfs": float(db[pk]),
            "rejectBin": DEMO_REJECT_BIN, "rejectDbfs": float(db[DEMO_REJECT_BIN]),
            "firstSample": str(seg_start + skip + first * DEC), "lastSample": str(seg_start + skip + (first + AVG * NFFT - 1) * DEC),
            "dbfs": [float(v) for v in db],
        })
    consumed = nwin * AVG * NFFT
    return {
        "startSample": str(seg_start), "inputSamples": len(raw_seg) // 2, "decimatedSamples": len(dec),
        "spectra": out, "unusedDecimatedSamples": len(dec) - consumed, "unusedFrames": -(-(len(dec) - consumed) // NFFT),
    }


def gap_expect(announce, drop):
    """Segments for a recording with samples [GAP_AT, GAP_AT + drop) removed. A known or inferred loss jumps the stream index
    by `drop`; an announced unknown loss carries on from the old index (the count is unknown, so the index is not advanced)."""
    a = demo_raw[:2 * GAP_AT]
    b = demo_raw[2 * (GAP_AT + drop):]
    b_start = BASE + GAP_AT + (drop if announce != "unknown" else 0)
    if announce == "known":
        # API.md 2.4 R2: a known loss keeps the NCO anchored to the stream index; R1: decimation stays on the absolute grid.
        n0 = GAP_AT + drop
        segs = [spectra_of_segment(a, BASE), spectra_of_segment(b, b_start, n0, (-n0) % DEC)]
    else:
        # unknown loss (announced or inferred): the NCO re-anchors at the segment's first sample and the grid restarts there.
        segs = [spectra_of_segment(a, BASE), spectra_of_segment(b, b_start)]
    return {"announce": announce, "at": GAP_AT, "drop": drop, "segments": segs,
            "spectraEmitted": sum(len(s["spectra"]) for s in segs),
            "samplesIn": len(a) // 2 + len(b) // 2,
            "samplesOut": sum(len(s["spectra"]) for s in segs) * AVG * NFFT,
            "samplesDiscardedAtGap": segs[0]["unusedDecimatedSamples"], "framesDiscardedAtGap": segs[0]["unusedFrames"],
            "tailSamples": segs[1]["unusedDecimatedSamples"], "tailFrames": segs[1]["unusedFrames"]}


rec_path = HERE / "demo-recording.cs16"
rec_path.write_bytes(demo_raw.astype("<i2").tobytes())
gap_raw = np.concatenate([demo_raw[:2 * GAP_AT], demo_raw[2 * (GAP_AT + GAP_DROP):]])
gap_path = HERE / "demo-recording-gap.cs16"
gap_path.write_bytes(gap_raw.astype("<i2").tobytes())


def sidecar(path, extra):
    d = {"schema": "rftk-dsp-fixture/1", "format": DEMO_FMT, "sampleRateHz": FS, "centerFrequencyHz": None,
         "startSample": str(BASE), "label": path.stem, "sha256": hashlib.sha256(path.read_bytes()).hexdigest(),
         "generator": "conformance/dsp/generate.py"}
    d.update(extra)
    path.with_suffix(".json").write_text(json.dumps(d, indent=2) + "\n", encoding="utf-8")
    return d


sidecar(rec_path, {})
sidecar(gap_path, {"gaps": [{"atSample": str(GAP_AT), "lostSamples": str(GAP_DROP), "cause": "file-gap"}]})

clean = spectra_of_segment(demo_raw, BASE)
expect_doc = {
    "schema": "rftk-dsp-demo-expect/1", "generator": "conformance/dsp/generate.py",
    "graph": {"mixHz": DEMO_MIX, "taps": taps, "decimation": DEC, "fftSize": NFFT, "averages": AVG, "window": DEMO_WIN,
              "format": DEMO_FMT, "sampleRateHz": FS},
    "tones": {"toneHz": DEMO_TONE_HZ, "toneAmp": DEMO_TONE_AMP, "tonePhaseRad": 0.3, "decoyHz": DEMO_DECOY_HZ,
              "decoyAmp": DEMO_DECOY_AMP, "decoyPhaseRad": 1.1},
    "recording": {"file": rec_path.name, "samples": DEMO_N, "startSample": str(BASE),
                  "sha256": hashlib.sha256(rec_path.read_bytes()).hexdigest()},
    "gapRecording": {"file": gap_path.name, "samples": len(gap_raw) // 2, "startSample": str(BASE),
                     "sha256": hashlib.sha256(gap_path.read_bytes()).hexdigest()},
    "tolerances": {"dbfsAbs": 0.05, "dbfsCompareAbove": -90.0, "peakDbfsAbs": 0.02, "syntheticLsb": 1},
    "clean": {"segments": [clean], "spectraEmitted": len(clean["spectra"]), "samplesIn": DEMO_N,
              "samplesOut": len(clean["spectra"]) * AVG * NFFT, "tailSamples": clean["unusedDecimatedSamples"]},
    "gaps": {"known": gap_expect("known", GAP_DROP), "unknown": gap_expect("unknown", GAP_DROP),
             "inferred": gap_expect("none", GAP_DROP)},
}
(HERE / "demo-expect.json").write_text(json.dumps(expect_doc, separators=(",", ":")) + "\n", encoding="utf-8")

# Native-runner case: the first 8192 samples of the recording, in the phase 1 fixture schema (rftk-conformance reads it as is).
cases.clear()
add_case("demo_tone_cs16", DEMO_FMT, DEMO_MIX, DEMO_WIN, demo_sig[:NIN],
         "demo recording, first 8192 samples: +6984.375 Hz tone (bin 21 after the -6000 Hz mixer), decoy at +20000 Hz",
         analytic(DEMO_TONE_HZ + DEMO_MIX, DEMO_TONE_AMP, DEMO_WIN, True))
demo_cases_doc = dict(doc)
demo_cases_doc["cases"] = list(cases)
(HERE / "demo-cases.json").write_text(json.dumps(demo_cases_doc, separators=(",", ":")) + "\n", encoding="utf-8")
print("demo: clean", len(clean["spectra"]), "spectra; known gap", expect_doc["gaps"]["known"]["spectraEmitted"], "spectra; peak %.3f dBFS" % clean["spectra"][0]["peakDbfs"])
