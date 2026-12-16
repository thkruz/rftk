"""Independent reference for test/passive-sparam.test.ts. Writes passive-sparam-reference.json next to this file.

Run (NumPy 2.x): python -I validation/reference/passive-sparam.py

Nothing here imports or calls rftk. Source: J. Stiles, The University of Kansas, EECS 622 lecture notes, section 3G,
"The Directional Coupler" (p. 13: S = [[0, a, jb, 0], [a, 0, 0, jb], [jb, 0, 0, a], [0, jb, a, 0]] with b = c and
a = sqrt(1 - c^2)), "The 90 Degree Hybrid Coupler" (p. 23: same form, a = b = 1/sqrt(2)) and "The 180 Degree Hybrid
Coupler" (p. 25: anti-symmetric form [[0, a, b, 0], [a, 0, 0, -b], [b, 0, 0, a], [0, -b, a, 0]], a = b = 1/sqrt(2)).
The structural forms are built here with NumPy and checked for the properties the source states: matched (zero
diagonal), reciprocal (S = S^T), lossless (S^H S = I). Each matrix is stored as [re, im] pairs.
"""
import json
import pathlib

import numpy as np

J = 1j


def coupler(c):
    a, b = np.sqrt(1.0 - c * c), c
    return np.array([[0, a, J * b, 0], [a, 0, 0, J * b], [J * b, 0, 0, a], [0, J * b, a, 0]], dtype=complex)


def hybrid90():
    r = 1.0 / np.sqrt(2.0)
    return np.array([[0, r, J * r, 0], [r, 0, 0, J * r], [J * r, 0, 0, r], [0, J * r, r, 0]], dtype=complex)


def hybrid180():
    r = 1.0 / np.sqrt(2.0)
    return np.array([[0, r, r, 0], [r, 0, 0, -r], [r, 0, 0, r], [0, -r, r, 0]], dtype=complex)


def pack(s):
    return [[[float(z.real), float(z.imag)] for z in row] for row in s]


def check(s):
    assert np.allclose(s, s.T, atol=1e-15), "reciprocity"
    assert np.allclose(np.diag(s), 0, atol=1e-15), "match"
    assert np.allclose(s.conj().T @ s, np.eye(4), atol=1e-14), "unitarity"
    return float(np.max(np.abs(s.conj().T @ s - np.eye(4))))


out = {"coupler": [], "hybrid90": None, "hybrid180": None}
worst = 0.0
for c in [0.0, 0.1, 0.25, 0.5, 1.0 / np.sqrt(2.0)]:
    s = coupler(c)
    worst = max(worst, check(s))
    out["coupler"].append({"c": float(c), "s": pack(s)})
for key, s in (("hybrid90", hybrid90()), ("hybrid180", hybrid180())):
    worst = max(worst, check(s))
    out[key] = pack(s)
out["worstUnitarityResidual"] = worst
pathlib.Path(__file__).with_name("passive-sparam-reference.json").write_text(json.dumps(out, indent=2) + "\n", encoding="utf-8")
print("worst unitarity residual", worst)
