"""Independent reference for GaussianNoiseSource (noise.ts), written from the README description only.

Writes test/vectors/noise-cases.json: hash words for a few (seed, counter) pairs, the first samples of both methods,
and samples at far indices. Run from the rftk root: .venv-hw/Scripts/python.exe -I packages/signal-synth/reference/make_noise_fixtures.py
"""

import json
import math
import pathlib

import numpy as np
from scipy.stats import norm

M32 = 0xFFFFFFFF
M64 = (1 << 64) - 1
GOLDEN = 0x9E3779B9
NUMBER_SEED_CONSTANT = 0xA5A5A5A5


def fmix32(h):
    h &= M32
    h ^= h >> 16
    h = (h * 0x85EBCA6B) & M32
    h ^= h >> 13
    h = (h * 0xC2B2AE35) & M32
    h ^= h >> 16
    return h


def round_keys(seed):
    seed &= M64
    k = [seed & M32, seed >> 32]
    return [fmix32((k[r & 1] + (r + 1) * GOLDEN) & M32) for r in range(4)]


def number_seed_key(s):
    """A 32-bit number seed s (negative wraps) is the 64-bit key k0 = s, k1 = fmix32(s xor 0xA5A5A5A5)."""
    s &= M32
    return (fmix32(s ^ NUMBER_SEED_CONSTANT) << 32) | s


def hash_words(seed, n):
    """Feistel: (L, R) = (low word, high word) of the 64-bit counter; four rounds (L, R) -> (R, L xor F(R + rk))."""
    rk = round_keys(seed)
    n &= M64
    left, right = n & M32, n >> 32
    for r in range(4):
        left, right = right, left ^ fmix32((right + rk[r]) & M32)
    return left, right


def exact_sample(seed, n, power_dbfs):
    a, b = hash_words(seed, n)
    sd = math.sqrt(10 ** (power_dbfs / 10) / 2)
    rad = math.sqrt(-2.0 * math.log((a + 0.5) / 2**32)) * sd
    ang = 2 * math.pi * b / 2**32
    return rad * math.cos(ang), rad * math.sin(ang)


def make_table():
    k = np.arange(65536)
    v = norm.ppf((k + 0.5) / 65536)
    return v / math.sqrt(np.mean(v * v))


def fast_sample(table, seed, n, power_dbfs):
    a, b = hash_words(seed, n >> 1)
    w = a if n % 2 == 0 else b
    sd = math.sqrt(10 ** (power_dbfs / 10) / 2)
    return table[w >> 16] * sd, table[w & 0xFFFF] * sd


def main():
    out = pathlib.Path(__file__).resolve().parent.parent / "test" / "vectors" / "noise-cases.json"
    table = make_table()
    seeds = [0, 1, 12345, 0xDEADBEEF, (1 << 40) + 7]
    counters = [0, 1, 2, 2**31, 2**32 - 1, 2**32, 2**53, 2**53 + 1, 2**63 + 5, 2**64 - 1]
    hashes = []
    for s in seeds:
        for n in counters:
            a, b = hash_words(s, n)
            hashes.append({"seed": str(s), "n": str(n), "a": a, "b": b})
    cases = []
    for s, p, start in [(1, -20.0, 0), (0xDEADBEEF, -33.5, 2**32 - 4), (99, -10.0, 2**53 - 2), ((1 << 40) + 7, -60.0, 2**64 - 5)]:
        ex = []
        fa = []
        for i in range(16):
            n = (start + i) & M64
            ex.append(list(exact_sample(s, n, p)))
            fa.append([float(x) for x in fast_sample(table, s, n, p)])
        cases.append({"seed": str(s), "powerDbfs": p, "start": str(start), "exact": ex, "fast": fa})
    number_hashes = []
    for s in [0, 1, 7, -1, 0xDEADBEEF]:
        for n in [0, 1, 2**32, 2**64 - 1]:
            a, b = hash_words(number_seed_key(s), n)
            number_hashes.append({"seed": s, "n": str(n), "a": a, "b": b})
    number_cases = []
    for s, p in [(7, -12.0), (-5, -30.0)]:
        key = number_seed_key(s)
        number_cases.append(
            {
                "seed": s,
                "powerDbfs": p,
                "exact": [list(exact_sample(key, n, p)) for n in range(16)],
                "fast": [[float(x) for x in fast_sample(table, key, n, p)] for n in range(16)],
            }
        )
    data = {
        "numberHashes": number_hashes,
        "numberCases": number_cases,
        "hashes": hashes,
        "cases": cases,
        "tableSample": {str(k): float(table[k]) for k in [0, 1, 100, 20000, 32767, 32768, 65535]},
    }
    out.write_text(json.dumps(data, indent=1) + "\n", newline="\n")


if __name__ == "__main__":
    main()
