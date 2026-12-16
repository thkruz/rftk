"""Independent reference for test/two-port-sparam.test.ts. Writes two-port-sparam-reference.json next to this file.

Run (NumPy 2.x): python -I validation/reference/two-port-sparam.py

Nothing here imports or calls rftk. Conventions: Qucs Technical Papers section 15.1.3 (figure 15.1, equation 15.14):
both currents flow into the two-port and [V1; I1] = A [V2; -I2], cascade A = A1 A2. Waves with equal real Z0:
a = (V + Z0 I) / (2 sqrt(Z0)), b = (V - Z0 I) / (2 sqrt(Z0)), b = S a.
The conversions are NOT the closed-form entries: S -> ABCD drives the network with a = e1 and a = e2, forms the port
voltages and currents from the waves (V = sqrt(Z0)(a + b), I = (a - b)/sqrt(Z0)) and solves M = [V1;I1] [V2;-I2]^-1;
ABCD -> S drives [V2; -I2] = e1, e2, forms the incident and reflected waves and solves S = B A^-1. Terminated response
solves the circuit (Vs - Zs I1 = V1, V2 = -ZL I2 with I2 into the two-port) as a linear system. Passivity is the
largest NumPy singular value. The printed Stiles (EECS 622 section 3G, PDF p. 17) non-ideal coupler matrix is typed
with numpy and permuted by an explicit port order; figures C, D, I, ML use the printed formulas.
"""
import json
import pathlib

import numpy as np

rng = np.random.default_rng(526)
Z0 = 50.0


def pair(z):
    return [float(np.real(z)), float(np.imag(z))]


def mat(m):
    return [[pair(x) for x in row] for row in m]


def s_to_abcd(S, z0):
    a_in = np.eye(2, dtype=complex)  # columns: two independent excitations
    b_out = S @ a_in
    v = np.sqrt(z0) * (a_in + b_out)
    i = (a_in - b_out) / np.sqrt(z0)
    x1 = np.vstack([v[0], i[0]])  # [V1; I1]
    x2 = np.vstack([v[1], -i[1]])  # [V2; -I2]
    return x1 @ np.linalg.inv(x2)


def abcd_to_s(M, z0):
    x2 = np.eye(2, dtype=complex)  # [V2; -I2] states
    x1 = M @ x2
    v = np.vstack([x1[0], x2[0]])  # rows: port 1, port 2
    i = np.vstack([x1[1], -x2[1]])
    a = (v + z0 * i) / (2 * np.sqrt(z0))
    b = (v - z0 * i) / (2 * np.sqrt(z0))
    return b @ np.linalg.inv(a)


def terminated(M, zs, zl, z0):
    # unknowns V1, I1, V2, I2 ; equations: [V1;I1] = M [V2;-I2]; Vs=1: 1 - zs I1 = V1; V2 = -zl I2
    A = np.zeros((4, 4), dtype=complex)
    rhs = np.zeros(4, dtype=complex)
    A[0] = [1, 0, -M[0, 0], M[0, 1]]
    A[1] = [0, 1, -M[1, 0], M[1, 1]]
    A[2] = [1, zs, 0, 0]
    rhs[2] = 1
    A[3] = [0, 0, 1, zl]
    V1, I1, V2, I2 = np.linalg.solve(A, rhs)
    zin = V1 / I1
    pl = 0.5 * np.real(V2 * np.conj(-I2))
    pav = 1.0 / (8 * np.real(zs))
    return {"zin": pair(zin), "gin": pair((zin - z0) / (zin + z0)), "v2v1": pair(V2 / V1), "v2vs": pair(V2), "gt": float(pl / pav)}


def rand_c(scale=1.0):
    return scale * (rng.standard_normal() + 1j * rng.standard_normal())


out = {"cases": [], "cascade": [], "terminated": [], "props": [], "coupler": []}
for _ in range(12):
    S = np.array([[rand_c(0.3), rand_c(0.2)], [rand_c(0.9) + 0.3, rand_c(0.3)]], dtype=complex)
    M = s_to_abcd(S, Z0)
    out["cases"].append({"s": mat(S), "abcd": mat(M), "back": mat(abcd_to_s(M, Z0))})
# series 10 and 15 ohm between 50 ohm ports
ser = lambda z: np.array([[1, z], [0, 1]], dtype=complex)
Mcas = ser(10) @ ser(15)
out["series_10_15"] = {"abcd": mat(Mcas), "s": mat(abcd_to_s(Mcas, Z0)), "s21": 100.0 / 125.0}
# cascades of 3 random lossy two-ports
for _ in range(5):
    Ss = [np.array([[rand_c(0.2), rand_c(0.2)], [rand_c(0.8) + 0.2, rand_c(0.2)]], dtype=complex) for _ in range(3)]
    Mtot = np.eye(2, dtype=complex)
    for S in Ss:
        Mtot = Mtot @ s_to_abcd(S, Z0)
    out["cascade"].append({"stages": [mat(S) for S in Ss], "s": mat(abcd_to_s(Mtot, Z0))})
for _ in range(8):
    S = np.array([[rand_c(0.3), rand_c(0.2)], [rand_c(0.9) + 0.3, rand_c(0.3)]], dtype=complex)
    M = s_to_abcd(S, Z0)
    zs = complex(rng.uniform(10, 150), rng.uniform(-40, 40))
    zl = complex(rng.uniform(10, 150), rng.uniform(-40, 40))
    out["terminated"].append({"s": mat(S), "zs": pair(zs), "zl": pair(zl), **terminated(M, zs, zl, Z0)})
# property cases: S matrices and the numpy measures
def props(S):
    return {"s": mat(S), "recip": float(np.max(np.abs(S - S.T))), "sigma": float(np.linalg.svd(S, compute_uv=False)[0]),
            "unit": float(np.max(np.abs(S.conj().T @ S - np.eye(S.shape[0]))))}
r = 1 / np.sqrt(2)
out["props"].append(props(abcd_to_s(Mcas, Z0)))  # lossy reciprocal
out["props"].append(props(np.array([[0, 0], [1, 0]], dtype=complex)))  # ideal isolator: non-reciprocal, lossless-ish (sigma = 1)
out["props"].append(props(np.array([[0, 1j], [1j, 0]], dtype=complex)))  # lossless line
out["props"].append(props(np.array([[0.2 + 0.1j, 0.9], [1.4, 0.1]], dtype=complex)))  # active (sigma > 1)
out["props"].append(props(np.array([[0, 1, 1j, 0], [1, 0, 0, 1j], [1j, 0, 0, 1], [0, 1j, 1, 0]], dtype=complex) * r))  # quadrature hybrid
for _ in range(4):
    out["props"].append(props(np.array([[rand_c(0.3) for _ in range(4)] for _ in range(4)], dtype=complex)))
# Stiles p. 17 non-ideal coupler and figures
def stiles(s11, s21, s41, c, ph, order):
    jc = c * np.exp(1j * ph)
    P = np.array([[s11, s21, jc, s41], [s21, s11, s41, jc], [jc, s41, s11, s21], [s41, jc, s21, s11]], dtype=complex)
    S = np.zeros((4, 4), dtype=complex)
    for rr in range(4):
        for kk in range(4):
            S[order[rr], order[kk]] = P[rr, kk]
    return S
for (s11, s21, s41, c, ph, order) in [
    (0.02 + 0.01j, 0.93 - 0.05j, 0.03j, 0.3, np.pi / 2, [0, 1, 2, 3]),
    (0.05, 0.9, 0.02 - 0.01j, 0.35, np.pi / 2, [2, 3, 0, 1]),
    (0.01j, 0.95, 0.04, 0.25, -np.pi / 2, [1, 0, 3, 2]),
    (0.0, 0.8, 0.1, 0.5, 0.0, [3, 2, 1, 0]),
]:
    S = stiles(s11, s21, s41, c, ph, order)
    fig = {"coupling": float(-10 * np.log10(c ** 2)), "directivity": float(10 * np.log10(c ** 2 / abs(s41) ** 2)),
           "isolation": float(-10 * np.log10(abs(s41) ** 2)), "mainline": float(-10 * np.log10(abs(s21) ** 2))}
    out["coupler"].append({"s11": pair(s11), "s21": pair(s21), "s41": pair(s41), "c": c, "phase": float(ph), "order": order,
                           "s": mat(S), "fig": fig, "sigma": float(np.linalg.svd(S, compute_uv=False)[0])})
pathlib.Path(__file__).with_name("two-port-sparam-reference.json").write_text(json.dumps(out, indent=1))
