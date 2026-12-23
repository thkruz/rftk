"""Independent reference for @rftk/fec. Nothing here is ported from the TypeScript.

Run from packages/fec: python -I reference/make_fixtures.py, then `pnpm exec biome format --write packages/fec/test/vectors/cases.json`.
Needs numpy and galois (https://github.com/mhostetter/galois, made with 0.5.1). Seeded, so reruns reproduce the file.

- CRC: the remainder as a long division of whole Python integers, no register and no table; CRC-32 and CRC-16/XMODEM are
  checked against the standard library's binascii as well.
- Reed-Solomon: check symbols from galois.ReedSolomon.
- CCSDS dual basis: from its definition, z_i = Tr(u a^(117 i)), z_0 sent first (CCSDS 131.0-B, annex on the transformation).
- Convolutional: maximum likelihood by comparing with EVERY codeword of a short block, not by a trellis.
  The bit weights of the K = 7 code come from listing its paths.
"""

import binascii
import itertools
import json
import os

import galois
import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, "..", "test", "vectors", "cases.json")
rng = np.random.default_rng(20261223)


# ---- CRC --------------------------------------------------------------------------------------------------------
def rev(v, w):
    return int(format(v, f"0{w}b")[::-1], 2)


def crc_bits(bits, w, poly, init, refout, xorout):
    """(message x^w + init x^len) mod (x^w + poly), on integers."""
    n = len(bits)
    value = (int("".join(map(str, bits)) or "0", 2) << w) ^ (init << n)
    divisor = (1 << w) | poly
    while value.bit_length() > w:
        value ^= divisor << (value.bit_length() - w - 1)
    return (rev(value, w) if refout else value) ^ xorout


def bits_of(data, refin):
    return [int(b) for v in data for b in (format(v, "08b")[::-1] if refin else format(v, "08b"))]


crc_cases = []
for w in [1, 3, 5, 7, 8, 11, 14, 16, 21, 24, 31, 32]:
    for refin, refout in itertools.product([False, True], repeat=2):
        poly = int(rng.integers(0, 2**w)) | 1
        init, xorout = (int(rng.integers(0, 2**w)) for _ in range(2))
        data = rng.integers(0, 256, int(rng.integers(0, 40))).tolist()
        bits = rng.integers(0, 2, int(rng.integers(1, 100))).tolist()
        crc_cases.append(
            dict(width=w, polynomial=poly, init=init, reflectIn=refin, reflectOut=refout, xorOut=xorout, bytes=data,
                 crc=crc_bits(bits_of(data, refin), w, poly, init, refout, xorout), bits=bits,
                 bitsCrc=crc_bits(bits, w, poly, init, refout, xorout))
        )
probe = bytes(rng.integers(0, 256, 300).tolist())
assert crc_bits(bits_of(probe, True), 32, 0x04C11DB7, 0xFFFFFFFF, True, 0xFFFFFFFF) == binascii.crc32(probe)
assert crc_bits(bits_of(probe, False), 16, 0x1021, 0, False, 0) == binascii.crc_hqx(probe, 0)

# ---- Reed-Solomon -----------------------------------------------------------------------------------------------
def poly_of(v):
    return galois.Poly([int(b) for b in format(v, "b")])


rs_cases = []
for m, poly, parity, first, step, lengths in [
    (8, 0x187, 32, 112, 11, [223, 100]),  # CCSDS 131.0-B
    (8, 0x11D, 24, 0, 1, [231, 60]),
    (8, 0x187, 14, 120, 1, [34]),
    (8, 0x187, 20, 120, 1, [72]),
    (8, 0x187, 6, 120, 1, [249, 5]),
    (5, 0x25, 5, 29, 1, [26, 16]),
    (4, 0x13, 4, 1, 1, [11, 7]),
    (3, 0xB, 2, 3, 2, [5, 1]),
]:
    n = 2**m - 1
    field = galois.GF(2**m, irreducible_poly=poly_of(poly))
    a = field.primitive_element
    assert int(a) == 2
    # galois takes consecutive powers of alpha starting at c, so alpha = a^step and c = first
    code = galois.ReedSolomon(n, n - parity, field=field, alpha=a**step, c=first)
    for k in lengths:
        data = rng.integers(0, 2**m, k)
        rs_cases.append(
            dict(symbolBits=m, fieldPolynomial=poly, parity=parity, firstRoot=first, rootStep=step, data=data.tolist(),
                 check=np.array(code.encode(field(data), output="parity")).tolist())
        )

field = galois.GF(256, irreducible_poly=poly_of(0x187))
a = field.primitive_element
u = field(np.arange(256))
dual = np.zeros(256, int)
for i in range(8):
    dual = (dual << 1) | np.array((u * a ** (117 * i)).field_trace(), int)

# ---- convolutional ----------------------------------------------------------------------------------------------
def encode(k, polys, bits):
    """Each output is the message convolved, mod 2, with the taps, newest bit first."""
    taps = [[int(c) for c in format(p, f"0{k}b")] for p in polys]
    return np.stack([np.convolve(bits, t)[: len(bits)] % 2 for t in taps], 1).ravel()


conv_cases = []
for k, polys, noise in [
    (3, [0o7, 0o5], 0.9),
    (4, [0o17, 0o13], 0.9),
    (7, [0o171, 0o133], 1.0),
    (7, [0o133, 0o171, 0o165], 1.3),
    (9, [0o753, 0o561], 1.0),
    (5, [0o23, 0o10], 0.8),  # taps that skip the newest and the oldest bit
]:
    size = 12
    every = [list(m) for m in itertools.product([0, 1], repeat=size)]
    words = np.array([encode(k, polys, m + [0] * (k - 1)) for m in every])
    for _ in range(12):
        sent = int(rng.integers(0, len(every)))
        soft = np.round((2 * words[sent] - 1 + noise * rng.standard_normal(words.shape[1])) * 256) / 256
        score = words @ soft
        order = np.argsort(score)
        assert score[order[-1]] > score[order[-2]]
        best = int(order[-1])
        conv_cases.append(dict(constraintLength=k, polynomials=polys, sent=every[sent], coded=words[sent].tolist(), soft=soft.tolist(), decided=every[best]))


def bit_weights(k, polys, most):
    """Ones in the messages of all paths that leave the zero state and return once, by the weight of their code bits."""
    paths = {(1 << (k - 2), 1, sum(bin(p >> (k - 1)).count("1") for p in polys)): 1}
    total = {}
    while paths:
        after = {}
        for (state, ones, weight), count in paths.items():
            for bit in (0, 1):
                reg = (bit << (k - 1)) | state
                w = weight + sum(bin(reg & p).count("1") % 2 for p in polys)
                if w > most:
                    continue
                new = reg >> 1
                if new == 0:
                    total[w] = total.get(w, 0) + ones * count
                else:
                    key = (new, ones + bit, w)
                    after[key] = after.get(key, 0) + count
        paths = after
    return total


k7_weights = {str(d): n for d, n in sorted(bit_weights(7, [0o171, 0o133], 20).items())}
print("K = 7 bit weights:", k7_weights)
print("blocks where the most likely message is not the sent one:", sum(c["sent"] != c["decided"] for c in conv_cases), "of", len(conv_cases))

with open(OUT, "w") as f:
    json.dump(dict(crc=crc_cases, reedSolomon=rs_cases, ccsdsDual=dual.tolist(), convolutional=conv_cases, k7BitWeights=k7_weights), f)
