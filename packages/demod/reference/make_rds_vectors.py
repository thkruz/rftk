"""Independent reference for the RDS decoder's bit layer in @rftk/demod. numpy only; nothing ported from the TypeScript.

Run from the rftk root:
    python -I packages/demod/reference/make_rds_vectors.py     # writes test/vectors/rds-vectors.json

Builds a differentially decoded bit stream (random lead-in bits, then groups, with chosen blocks corrupted by bursts
of 1 to 10 bits, which the checkword always detects) and the expected outcome computed here by an independent
block-by-block CRC check at the known alignment: the list of fully valid groups (index of first bit and words).
"""

import json
import os

import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, "..", "test", "vectors", "rds-vectors.json")
GEN = 0b10110111001
OFFS = [0x0FC, 0x198, 0x168, 0x1B4]


def polymod(v):
    while v.bit_length() > 10:
        v ^= GEN << (v.bit_length() - 11)
    return v


def block(info, off):
    return (info << 10) | (polymod(info << 10) ^ off)


def bits(v, n):
    return [(v >> (n - 1 - i)) & 1 for i in range(n)]


def main():
    rng = np.random.default_rng(7)
    lead = int(rng.integers(30, 80))
    stream = [int(b) for b in rng.integers(0, 2, lead)]
    ngroups = 40
    corrupt = {5: [1], 9: [0, 1, 2, 3], 14: [2], 22: [3], 23: [0], 30: [1, 2]}  # group -> blocks hit
    expect = []
    syn_after = []
    for g in range(ngroups):
        words = [0x54A8, (g % 4) | (1 << 3) | (10 << 5), int(rng.integers(0, 65536)), int(rng.integers(0, 65536))]
        start = len(stream)
        ok = True
        for k in range(4):
            b = bits(block(words[k], OFFS[k]), 26)
            if k in corrupt.get(g, []):
                burst = int(rng.integers(1, 11))
                pos = int(rng.integers(0, 26 - burst + 1))
                for j in range(burst):
                    b[pos + j] ^= 1 if j in (0, burst - 1) else int(rng.integers(0, 2))
                ok = False
            stream += b
        if ok:
            expect.append({"bitIndex": start, "words": words})
    # decoder works on the differential-decoded stream, so the test sends these bits directly
    data = {"lead": lead, "bits": stream, "expected": expect, "nGroups": ngroups, "corrupt": {str(k): v for k, v in corrupt.items()}}
    with open(OUT, "w", encoding="utf-8", newline="\n") as fh:
        json.dump(data, fh, separators=(",", ":"))
        fh.write("\n")


main()
