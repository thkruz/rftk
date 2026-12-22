"""Independent reference for @rftk/array. numpy only; nothing here is ported from the TypeScript.

Run from packages/array: python -I reference/make_fixtures.py, then biome format --write test/vectors/cases.json (the repo formatter check wants it)

Writes test/vectors/cases.json. Seeded (numpy default_rng), so reruns reproduce the file. Conventions:
complex buffers are written interleaved [re, im, re, im, ...]; matrices row-major interleaved.
Plane-wave model: ULA x_k = s exp(+j 2 pi d k sin(theta)); UCA x_k = s exp(+j 2 pi r cos(theta - 2 pi k / M)).
"""

import json
import os

import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, "..", "test", "vectors", "cases.json")
rng = np.random.default_rng(20261217)


def cn(*shape):
    """Unit-variance circular complex Gaussian."""
    return (rng.standard_normal(shape) + 1j * rng.standard_normal(shape)) / np.sqrt(2)



def flat(z):
    z = np.asarray(z).ravel()
    return np.stack([z.real, z.imag], -1).ravel().tolist()


def chans(X):  # X: M x N complex -> list of interleaved lists
    return [flat(row) for row in X]


# ---- delay ------------------------------------------------------------------------------------------------------
delay_cases = []
for lag, snr_db in [(7, 10.0), (-12, 10.0), (0, 0.0)]:
    n, pad = 512, 40
    s = cn(n + 2 * pad)
    ref = s[pad : pad + n] + 10 ** (-snr_db / 20) * cn(n)
    # ch[n] = s[n - lag] + noise  (ch late by lag)
    ch = s[pad - lag : pad - lag + n] + 10 ** (-snr_db / 20) * cn(n)
    max_lag = 20
    lags = list(range(-max_lag, max_lag + 1))
    mags = []
    norms = []
    for L in lags:
        a0, a1 = max(0, -L), min(n, n - L)
        r = ref[a0:a1]
        c = ch[a0 + L : a1 + L]
        mags.append(abs(np.sum(c * np.conj(r))))
        norms.append(np.sqrt(np.sum(abs(r) ** 2) * np.sum(abs(c) ** 2)))
    mags = np.array(mags)
    k = int(np.argmax(mags))
    mask = np.abs(np.arange(len(mags)) - k) > 1
    delay_cases.append(
        {
            "trueLag": lag, "snrDb": snr_db, "maxLag": max_lag, "ref": flat(ref), "ch": flat(ch),
            "lag": lags[k], "peakToSidelobeDb": float(20 * np.log10(mags[k] / mags[mask].max())),
            "correlationPeak": float(mags[k] / norms[k]),
        }
    )

# ---- phase / amplitude / coherence ------------------------------------------------------------------------------
n = 1024
s = cn(n)
gains = np.array([1.0, 0.8 * np.exp(0.5j), 1.2 * np.exp(-2.0j), 0.9 * np.exp(3.0j)])
snr_db = 20.0
X = gains[:, None] * s[None, :] + 10 ** (-snr_db / 20) * cn(4, n)
ref_index = 0
z = np.array([np.sum(X[k] * np.conj(X[ref_index])) for k in range(4)])
e = np.sum(abs(X) ** 2, axis=1)
phase_case = {
    "gains": flat(gains), "snrDb": snr_db, "refIndex": ref_index, "channels": chans(X),
    "phaseRad": np.angle(z).tolist(),
    "amplitudeRatio": np.sqrt(e / e[ref_index]).tolist(),
    "coherence": (abs(z) ** 2 / (e * e[ref_index])).tolist(),
}

# ---- eigen ------------------------------------------------------------------------------------------------------
eig_cases = []
for m in (2, 4, 6, 8):
    A = cn(m, m)
    H = A @ A.conj().T + np.diag(np.arange(m) * 0.1)
    w = np.linalg.eigvalsh(H)
    eig_cases.append({"n": m, "matrix": flat(H), "values": w.tolist()})
# repeated eigenvalue case
Hdeg = np.diag([1.0, 1.0, 3.0, 3.0]).astype(complex)
Q, _ = np.linalg.qr(cn(4, 4))
Hdeg = Q @ Hdeg @ Q.conj().T
eig_cases.append({"n": 4, "matrix": flat(Hdeg), "values": [1.0, 1.0, 3.0, 3.0]})

# ---- DOA --------------------------------------------------------------------------------------------------------
def ula(m, d, th):
    return np.exp(2j * np.pi * d * np.arange(m) * np.sin(th))


def uca(m, r, th):
    return np.exp(2j * np.pi * r * np.cos(th - 2 * np.pi * np.arange(m) / m))


def cov(X, fb=False):
    R = X @ X.conj().T / X.shape[1]
    if fb:
        J = np.eye(X.shape[0])[::-1]
        R = 0.5 * (R + J @ R.conj() @ J)
    return R


def spectra(R, A, nsrc, load):
    m = R.shape[0]
    out = {}
    out["bartlett"] = [float(np.real(a.conj() @ R @ a) / np.real(a.conj() @ a)) for a in A]
    Rl = R + load * np.trace(R).real / m * np.eye(m)
    Ri = np.linalg.inv(Rl)
    out["capon"] = [float(1 / np.real(a.conj() @ Ri @ a)) for a in A]
    w, V = np.linalg.eigh(R)
    En = V[:, : m - nsrc]
    out["music"] = [float(1 / np.real(a.conj() @ En @ En.conj().T @ a)) for a in A]
    return out, w


def doa_case(name, kind, m, geom, angles_deg, snr_db, nsnap, grid_deg, fb=False, load=1e-3):
    th = np.radians(angles_deg)
    steer = ula if kind == "ula" else uca
    Amat = np.stack([steer(m, geom, t) for t in th], axis=1)  # M x S
    S = np.sqrt(10 ** (snr_db / 10)) * cn(len(th), nsnap)
    X = Amat @ S + cn(m, nsnap)
    R = cov(X, fb)
    grid = np.radians(grid_deg)
    A = [steer(m, geom, t) for t in grid]
    sp, w = spectra(R, A, len(th), load)
    return {
        "name": name, "kind": kind, "m": m, "geometry": geom, "anglesDeg": list(angles_deg), "snrDb": snr_db,
        "nSnapshots": nsnap, "forwardBackward": fb, "loading": load, "channels": chans(X),
        "covariance": flat(R), "eigenvalues": w.tolist(), "gridDeg": list(map(float, grid_deg)), **sp,
    }


g_ula = np.arange(-90, 90.001, 1.0)
g_uca = np.arange(0, 360, 1.0)
doa = [
    doa_case("ula4-1src", "ula", 4, 0.5, [20.0], 10.0, 256, g_ula),
    doa_case("ula4-2src", "ula", 4, 0.5, [-10.0, 25.0], 15.0, 256, g_ula),
    doa_case("ula4-2src-fb", "ula", 4, 0.5, [-10.0, 25.0], 15.0, 256, g_ula, fb=True),
    doa_case("uca4-1src", "uca", 4, 0.5, [40.0], 10.0, 256, g_uca),
    doa_case("uca4-2src", "uca", 4, 0.5, [40.0, 130.0], 15.0, 256, g_uca),
]

with open(OUT, "w") as f:
    json.dump({"seed": 20261217, "delay": delay_cases, "phase": phase_case, "eigen": eig_cases, "doa": doa}, f, separators=(",", ":"))
print("wrote", OUT, os.path.getsize(OUT), "bytes")
