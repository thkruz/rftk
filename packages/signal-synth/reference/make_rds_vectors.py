"""Independent reference for the RDS encoder in @rftk/signal-synth. numpy only; nothing is ported from the TypeScript.

Run from the rftk root:
    python -I packages/signal-synth/reference/make_rds_vectors.py     # writes test/vectors/rds-vectors.json

Checkwords come from carry-less polynomial long division on Python integers (generator
x^10 + x^8 + x^7 + x^5 + x^4 + x^3 + 1). The symbol pulse is not the closed form used by the TypeScript: it is the
numerical inverse transform (trapezoid rule) of the half-cosine spectrum cos(pi f Td / 4), |f| <= 2 / Td.
"""

import json
import os

import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, "..", "test", "vectors", "rds-vectors.json")

GEN = (1 << 10) | (1 << 8) | (1 << 7) | (1 << 5) | (1 << 4) | (1 << 3) | 1
OFFS = {"A": 0x0FC, "B": 0x198, "C": 0x168, "Cp": 0x350, "D": 0x1B4}
FS = 192000
FSC = 57000.0
BITRATE = FSC / 48


def polymod(v: int) -> int:
    """v(x) mod g(x) by long division."""
    while v.bit_length() > 10:
        v ^= GEN << (v.bit_length() - 11)
    return v


def check(info: int) -> int:
    return polymod(info << 10)


def block(info: int, off: int) -> int:
    return (info << 10) | (check(info) ^ off)


def bits_of(v: int, n: int):
    return [(v >> (n - 1 - i)) & 1 for i in range(n)]


def groups():
    pi, pty = 0x54A8, 10
    ps = "RFTK FM1"
    gs = []
    for s in range(4):
        b = (pty << 5) | (1 << 3) | s
        gs.append(([pi, b, 0xE0CD, (ord(ps[2 * s]) << 8) | ord(ps[2 * s + 1])], False))
    rt = "TEST RT"
    rt = [ord(c) for c in rt] + [0x0D]
    while len(rt) % 4:
        rt.append(0x20)
    for s in range(len(rt) // 4):
        b = (2 << 12) | (pty << 5) | s
        gs.append(([pi, b, (rt[4 * s] << 8) | rt[4 * s + 1], (rt[4 * s + 2] << 8) | rt[4 * s + 3]], False))
    return gs


def pulse(t):
    td = 1.0 / BITRATE
    f = np.linspace(-2 / td, 2 / td, 4001)
    spec = np.cos(np.pi * f * td / 4)
    df = f[1] - f[0]
    t = np.atleast_1d(t)
    out = np.empty(t.shape)
    for i, tt in enumerate(t):
        out[i] = np.trapezoid(spec * np.cos(2 * np.pi * f * tt), dx=df)
    return out


def main():
    gs = groups()
    allbits = []
    blocks = []
    for words, vb in gs:
        offs = [OFFS["A"], OFFS["B"], OFFS["Cp"] if vb else OFFS["C"], OFFS["D"]]
        for w, o in zip(words, offs):
            blk = block(w, o)
            blocks.append(blk)
            allbits += bits_of(blk, 26)
    diff = []
    prev = 0
    for b in allbits:
        prev ^= b
        diff.append(prev)
    # waveform: symbol sum for the first 40 bits, sampled at chosen indices (pulse span +-5 bit periods)
    td = 1.0 / BITRATE
    nb = len(diff)
    q0 = pulse(0.0)[0]
    idx = list(range(0, 3000, 37)) + list(range(20000, 20400, 29))
    base = []
    for n in idx:
        t = n / FS
        acc = 0.0
        for k in range(nb):
            c1, c2 = k * td + td / 4, k * td + 3 * td / 4
            if abs(t - c1) > 5 * td and abs(t - c2) > 5 * td:
                continue
            s = 1.0 if diff[k] else -1.0
            if abs(t - c1) <= 5 * td:
                acc += s * pulse(t - c1)[0] / q0
            if abs(t - c2) <= 5 * td:
                acc -= s * pulse(t - c2)[0] / q0
        base.append(acc)
    base = np.array(base)
    carrier = np.cos(2 * np.pi * FSC * np.array(idx) / FS)
    inj = 0.02
    data = {
        "fs": FS,
        "injection": inj,
        "groups": [g[0] for g in gs],
        "checkwords": [check(w) for g in gs for w in g[0]],
        "blocks": blocks,
        "diffBits": diff,
        "index": idx,
        "baseband": base.tolist(),
        "signal": (inj * base * carrier).tolist(),
    }
    with open(OUT, "w", encoding="utf-8", newline="\n") as fh:
        json.dump(data, fh, separators=(",", ":"))
        fh.write("\n")


main()
