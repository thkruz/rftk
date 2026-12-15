"""Independent expectations for the rftk DSP discontinuity matrix (phase 4).

Run with the pinned venv:  D:/code/tmp/rftk-audit/scipy-scratch/venv/Scripts/python.exe -I conformance/dsp/discontinuity.py
Writes conformance/dsp/discontinuity-cases.json. A small model of API.md 2.4 (R1 reset, R2 NCO anchoring) written here in
exact integer / Fraction arithmetic plus float64 numpy; no rftk output is read. Deterministic: no random numbers.

Model, per frame boundary:
  * events in {loss unknown, retune, seek with indexAuthoritative false} or an unexplained index jump re-anchor the phase
    reference: the NCO restarts at phase0 at the segment's first sample and the decimation grid restarts there;
  * events in {loss known, seek authoritative, gain-change} keep the reference: NCO phase = frac(phase0 + step * (n - anchor))
    exactly, and the decimation grid stays on (n - anchor) % D == 0;
  * every boundary resets FIR history to zero and discards the unfinished spectrum.
"""
import json
import pathlib
from fractions import Fraction

import numpy as np

FS = 48000
MIX_HZ = 3000                      # step = 3000/48000 = 0.0625 = 2^-4, exactly representable: phase is exact at any index
PHASE_RAD = float(np.pi / 2)       # phase0 = 0.25 cycles
TAPS = [0.1, 0.2, 0.4, 0.2, 0.1]
DEC = 3
NFFT = 8
STEP = Fraction(MIX_HZ, FS)
PHASE0 = Fraction(PHASE_RAD / (2 * float(np.pi)))
ONE = Fraction(1)
BIGBASE = (1 << 60) + 5
CENTRE = 100e6


def sig(k, base, zero):
    if zero is not None and zero[0] <= k - base < zero[1]:
        return 0, 0
    r = (k - base) % 4093
    return ((r * 7919) % 2003 - 1001) * 16, (((r * 104729 + 13) % 1801) - 900) * 16


def window(name, n):
    k = np.arange(n)
    if name == "rect":
        return np.ones(n)
    return 0.5 - 0.5 * np.cos(2 * np.pi * k / n)


def build(case_id, title, base, frames, avg=1, win="hann", zero=None, end=False, reject=None):
    """frames: list of (start_offset, count, events). Offsets are relative to base."""
    fr = []
    for off, cnt, ev in frames:
        start = base + off
        data = []
        for k in range(start, start + cnt):
            i, q = sig(k, base, zero)
            data += [i, q]
        fr.append({"start": start, "count": cnt, "events": ev, "data": data})
    return {"id": case_id, "title": title, "base": base, "avg": avg, "window": win, "frames": fr, "end": end, "reject": reject}


def classify(events, start, expected):
    """Returns (reanchor, boundary). Written from the R1/R2 tables."""
    boundary = expected is not None and (bool(events) or start != expected)
    reanchor = False
    for e in events:
        if e["kind"] == "loss" and e["count"] == "unknown":
            reanchor = True
        if e["kind"] == "retune":
            reanchor = True
        if e["kind"] == "seek" and not e["indexAuthoritative"]:
            reanchor = True
    if expected is not None and not events and start != expected:
        reanchor = True
    return reanchor, boundary


def phase_at(n, anchor):
    p = (PHASE0 + STEP * (n - anchor)) % ONE
    return float(p)


def model(c):
    ev_fix = lambda es: [dict(e, **({"lostSamples": str(e["lostSamples"])} if "lostSamples" in e else {})) for e in es]
    base = c["base"]
    segs = []   # dicts: start, end, anchor, reanchor, events, centre
    expected = None
    centre = CENTRE
    lost_known = 0
    unknown = 0
    boundaries = 0
    for f in c["frames"]:
        evs = f["events"]
        reanchor, boundary = classify(evs, f["start"], expected)
        if expected is None:
            segs.append({"start": f["start"], "end": f["start"] + f["count"], "anchor": f["start"], "reanchor": True, "events": [], "centre": centre})
        elif boundary:
            for e in evs:
                if e["kind"] == "retune":
                    centre = e["centerFrequencyHz"]
                if e["kind"] == "loss" and e["count"] == "known":
                    lost_known += e["lostSamples"]
                if e["kind"] == "loss" and e["count"] == "unknown":
                    unknown += 1
            if not evs:
                unknown += 1
            boundaries += 1
            anchor = f["start"] if reanchor else segs[-1]["anchor"]
            segs.append({"start": f["start"], "end": f["start"] + f["count"], "anchor": anchor, "reanchor": reanchor, "events": evs, "centre": centre})
        else:
            segs[-1]["end"] += f["count"]
        expected = f["start"] + f["count"]
    # sample lookup by absolute index
    samples = {}
    for f in c["frames"]:
        for j in range(f["count"]):
            samples[f["start"] + j] = (f["data"][2 * j], f["data"][2 * j + 1])
    w = window(c["window"], NFFT)
    sw = float(np.sum(w))
    dec_out, spectra, seg_out = [], [], []
    prev_discard = {"spectra": 0, "fftFrames": 0, "windowSamples": 0, "inputSamples": 0}
    for si, s in enumerate(segs):
        idx = list(range(s["start"], s["end"]))
        x = np.array([samples[k][0] / 32768 + 1j * samples[k][1] / 32768 for k in idx])
        ph = np.array([phase_at(k, s["anchor"]) for k in idx])
        z = x * np.exp(2j * np.pi * ph)
        y = np.zeros(len(idx), dtype=complex)
        for i in range(len(idx)):
            for k, h in enumerate(TAPS):
                if i - k >= 0:
                    y[i] += h * z[i - k]
        out_i = [i for i in range(len(idx)) if (idx[i] - s["anchor"]) % DEC == 0]
        outs = [(idx[i], y[i]) for i in out_i]
        dec_out += [[float(v.real), float(v.imag)] for _, v in outs]
        warm_edge = s["start"] + len(TAPS) - 1
        first_out = outs[0][0] if outs else None
        first_valid = next((k for k, _ in outs if k >= warm_edge), None)
        m = len(outs)
        full = m // NFFT
        emitted = full // c["avg"]
        first_valid_spec = None
        for e in range(emitted):
            a = e * c["avg"] * NFFT
            b = (e + 1) * c["avg"] * NFFT
            p = np.zeros(NFFT)
            for wi in range(c["avg"]):
                blk = np.array([v for _, v in outs[a + wi * NFFT:a + (wi + 1) * NFFT]]) * w
                p += np.abs(np.fft.fft(blk)) ** 2 / (sw * sw)
            p /= c["avg"]
            first = outs[a][0]
            warm = first < warm_edge
            if not warm and first_valid_spec is None:
                first_valid_spec = first
            spectra.append({"segment": si, "first": first, "last": outs[b - 1][0], "warmup": warm, "centre": s["centre"], "power": [float(v) for v in p]})
        pend_frames = full % c["avg"]
        pend_win = m % NFFT
        pend_dec = pend_frames * NFFT + pend_win
        discard = {"spectra": 1 if pend_dec else 0, "fftFrames": pend_frames, "windowSamples": pend_win,
                   "inputSamples": (s["end"] - outs[m - pend_dec][0]) if pend_dec else 0}
        seg_out.append({"segment": si, "startSample": s["start"], "ncoAnchor": "phase0" if s["reanchor"] else "index",
                        "centre": s["centre"], "firstOutputSample": first_out, "firstValidOutputSample": first_valid,
                        "firstValidSpectrumSample": first_valid_spec, "discarded": prev_discard, "eventKinds": [e["kind"] for e in s["events"]]})
        prev_discard = discard
    return {"segments": seg_out, "spectra": spectra, "decimated": dec_out,
            "counters": {"discontinuities": boundaries, "lostSamplesKnown": lost_known, "unknownLossEvents": unknown,
                         "samplesProcessed": sum(f["count"] for f in c["frames"]), "firstSample": c["frames"][0]["start"],
                         "nextSample": expected, "spectraEmitted": len(spectra)},
            "end": prev_discard if c["end"] else None}


def kl(n, cause="file-gap"):
    return {"kind": "loss", "count": "known", "lostSamples": n, "cause": cause}


UL = {"kind": "loss", "count": "unknown", "cause": "usb-drop"}
SEEK = lambda to, auth=True: {"kind": "seek", "toSample": to, "indexAuthoritative": auth}
RETUNE = lambda hz: {"kind": "retune", "centerFrequencyHz": hz}
GAIN = {"kind": "gain-change", "hardware": {"lnaDb": 16}}


def cases(base):
    b = base
    tag = "big" if base else "small"
    cs = []
    cs.append(build(f"known-gap-{tag}", "known missing samples: NCO advances over the gap, FIR resets, decimation resyncs", b,
                    [(0, 70, []), (170, 70, [kl(100)])]))
    cs.append(build(f"known-gap-huge-{tag}", "known loss larger than 2^53 samples", b,
                    [(0, 70, []), (70 + (1 << 54) + 3, 70, [kl((1 << 54) + 3)])]))
    cs.append(build(f"unknown-loss-event-{tag}", "unknown loss: new phase reference", b,
                    [(0, 70, []), (130, 70, [UL])]))
    cs.append(build(f"unexplained-gap-{tag}", "unexplained index jump is inferred unknown loss", b,
                    [(0, 70, []), (130, 70, [])]))
    cs.append(build(f"seek-forward-backward-{tag}", "authoritative seek forward then backward: new epochs, no negative loss", b,
                    [(0, 70, []), (500, 70, [SEEK(b + 500)]), (10, 70, [SEEK(b + 10)])]))
    cs.append(build(f"seek-non-authoritative-{tag}", "non-authoritative seek re-anchors the phase", b,
                    [(0, 70, []), (301, 70, [SEEK(b + 301, False)])]))
    cs.append(build(f"retune-overflow-{tag}", "retune plus overrun at one boundary: both preserved, one reset", b,
                    [(0, 70, []), (82, 70, [kl(12, "overrun"), RETUNE(101e6)])]))
    cs.append(build(f"overflow-unknown-retune-{tag}", "unknown overflow then retune at one boundary", b,
                    [(0, 70, []), (70, 70, [UL, RETUNE(101e6)])]))
    cs.append(build(f"retune-alone-{tag}", "retune with contiguous index", b,
                    [(0, 70, []), (70, 70, [RETUNE(None)])]))
    cs.append(build(f"gain-change-{tag}", "gain change keeps NCO value, resets filters", b,
                    [(0, 70, []), (70, 70, [GAIN])]))
    cs.append(build(f"eof-partial-{tag}", "end of file with an incomplete FFT", b, [(0, 50, [])], end=True))
    cs.append(build(f"eof-partial-avg-{tag}", "end with one FFT accumulated toward a 2-frame average plus a partial window", b,
                    [(0, 90, [])], avg=2, end=True))
    cs.append(build(f"boundary-avg-{tag}", "known loss mid-average discards accumulated FFT frames", b,
                    [(0, 90, []), (190, 90, [kl(100)])], avg=2))
    cs.append(build(f"zero-run-{tag}", "a genuine run of zero samples is not loss", b,
                    [(0, 60, []), (60, 60, [])], zero=(40, 80)))
    # Decimation anchor regressions (API.md 2.4): the grid is (n - anchor) % DEC == 0, anchor = stream start or the segment start
    # of the last re-anchoring boundary; it is never n % DEC == 0. Starts and gaps here are deliberately not multiples of DEC = 3.
    cs.append(build(f"anchor-start-mod1-{tag}", "stream starts at index = 1 mod M: the anchor is the first sample, not a multiple of M", b,
                    [(1, 70, [])]))
    cs.append(build(f"anchor-start-mod2-{tag}", "stream starts at index = 2 mod M", b, [(2, 70, [])]))
    cs.append(build(f"anchor-known-gap-mod1-{tag}", "known loss of 4 (1 mod M) after a nonaligned start: the grid stays on the first anchor", b,
                    [(1, 70, []), (75, 70, [kl(4)])]))
    cs.append(build(f"anchor-known-gap-twice-{tag}", "two known losses (5 = 2 mod M, 7 = 1 mod M): the anchor carries across both", b,
                    [(2, 60, []), (67, 60, [kl(5)]), (134, 60, [kl(7)])]))
    cs.append(build(f"anchor-known-unknown-known-{tag}", "known loss, unknown loss, known loss: unknown resets the anchor to the new segment start, the later known loss keeps it", b,
                    [(1, 60, []), (66, 60, [kl(5)]), (130, 60, [UL]), (195, 60, [kl(5)])]))
    for c in cs:
        c.update(model(c))
    return cs


def main():
    out = {"schema": "rftk-dsp-discontinuity/1", "generator": "conformance/dsp/discontinuity.py",
           "graph": {"format": "cs16", "sampleRateHz": FS, "centerFrequencyHz": CENTRE, "mixHz": MIX_HZ, "phaseRad": PHASE_RAD,
                     "taps": TAPS, "decimation": DEC, "fftSize": NFFT},
           "cases": cases(0) + cases(BIGBASE)}

    def enc(o):
        if isinstance(o, int) and not isinstance(o, bool) and abs(o) > (1 << 31):
            return {"$bigint": str(o)}
        if isinstance(o, dict):
            return {k: enc(v) for k, v in o.items()}
        if isinstance(o, list):
            return [enc(v) for v in o]
        return o
    p = pathlib.Path(__file__).with_name("discontinuity-cases.json")
    p.write_text(json.dumps(enc(out), separators=(",", ":")) + "\n")
    print(len(out["cases"]), "cases", p.stat().st_size, "bytes")


if __name__ == "__main__":
    main()
