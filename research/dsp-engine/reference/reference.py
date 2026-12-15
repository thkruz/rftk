"""float64 reference outputs for every rftk-dsp kernel, from NumPy/SciPy, on the fixture inputs.

Usage: python -I reference.py <inputs.rfxf> <expected.rfxf>
Pinned: SciPy 1.15.1, NumPy 2.2.6 (venv D:/code/tmp/rftk-audit/scipy-scratch/venv).

Authoritative definitions (Oppenheim and Schafer, Discrete-Time Signal Processing, 3rd ed.; section and
equation numbers are from memory and UNCONFIRMED until checked against the book):
  DFT         X[k] = sum_{n=0}^{N-1} x[n] exp(-j 2 pi k n / N)                 Sec. 8.1/8.2, eq. 8.11 (unconfirmed)
  FIR / conv  y[n] = sum_{k=0}^{M} b[k] x[n-k]                                 Sec. 2.3 eq. 2.49 and Sec. 5.2 (unconfirmed)
  Decimation  y[m] = (h * x)[mM]  (filter, then keep every M-th sample)        Sec. 4.6 eq. 4.? (unconfirmed)
  Freq. shift y[n] = x[n] exp(j w0 n), w0 = 2 pi f (modulation property)       Sec. 2.9.? / 2.7 (unconfirmed)
  Periodogram with window w: P[k] = |sum w[n] x[n] exp(-j2pi kn/N)|^2 / (sum w)^2 (Welch 'spectrum'
  scaling), averaged over frames                                              Sec. 10.6 / 10.7 (unconfirmed)
  IQ conversion has no textbook definition; the formulas are defined in DESIGN.md (convention, not mathematics).
Independent cross-checks: scipy.signal.lfilter and upfirdn for FIR/decimation, scipy.signal.welch for the spectrum,
and scipy.fft versus numpy.fft for the DFT.
"""
import struct
import sys
from fractions import Fraction

import numpy as np
import scipy.fft
import scipy.signal

DT = {0: np.uint8, 1: np.int8, 2: np.int16, 3: np.uint32, 4: np.float32, 5: np.float64}
CODE = {np.dtype(v): k for k, v in DT.items()}


def read(path):
    raw = open(path, "rb").read()
    assert raw[:4] == b"RFXF" and struct.unpack_from("<I", raw, 4)[0] == 1
    count = struct.unpack_from("<I", raw, 8)[0]
    o, out = 16, {}
    for _ in range(count):
        nb, code, n = struct.unpack_from("<IIQ", raw, o)
        name = raw[o + 16 : o + 16 + nb].decode()
        o += 16 + ((nb + 7) & ~7)
        dt = np.dtype(DT[code])
        out[name] = np.frombuffer(raw, dtype=dt, count=n, offset=o).copy()
        o += (n * dt.itemsize + 7) & ~7
    return out


def write(path, entries):
    buf = bytearray(b"RFXF" + struct.pack("<III", 1, len(entries), 0))
    for name, a in entries.items():
        a = np.ascontiguousarray(a)
        nb = name.encode()
        buf += struct.pack("<IIQ", len(nb), CODE[a.dtype], a.size) + nb + b"\0" * (((len(nb) + 7) & ~7) - len(nb))
        data = a.tobytes()
        buf += data + b"\0" * (((len(data) + 7) & ~7) - len(data))
    open(path, "wb").write(buf)


def cplx(a):
    a = a.astype(np.float64)
    return a[0::2] + 1j * a[1::2]


def inter(z):
    out = np.empty(2 * z.size, dtype=np.float64)
    out[0::2], out[1::2] = z.real, z.imag
    return out


def main(inp, outp):
    d = read(inp)
    seed, f0, M, N = d["params"]
    M, N = int(M), int(N)
    exp = {}

    for n in (4096, 65536):
        x = cplx(d[f"fft{n}_in"])
        X = scipy.fft.fft(x)
        assert np.max(np.abs(X - np.fft.fft(x))) < 1e-9 * np.max(np.abs(X))  # scipy vs numpy
        exp[f"fft{n}_out"] = inter(X)

    exp["iq_u8_out"] = ((d["iq_u8_in"].astype(np.float64) - 127.5) / 127.5)
    exp["iq_i8_out"] = d["iq_i8_in"].astype(np.float64) / 128.0

    x = cplx(d["fir_in"])
    b = d["fir_taps"]
    y = scipy.signal.lfilter(b, [1.0], x)
    # independent direct convolution, O&S difference equation, truncated to the input length
    y2 = np.convolve(x, b)[: x.size]
    assert np.max(np.abs(y - y2)) < 1e-12
    exp["fir_out"] = inter(y)

    x = cplx(d["dec_in"])
    h = d["dec_taps"]
    yd = scipy.signal.lfilter(h, [1.0], x)[::M]
    yu = scipy.signal.upfirdn(h, x, up=1, down=M)[: yd.size]
    assert np.max(np.abs(yd - yu)) < 1e-12
    exp["dec_out"] = inter(yd)

    x = cplx(d["nco_in"])
    p, q = Fraction(float(f0)).as_integer_ratio()  # exact rational phase increment (power-of-two denominator)
    ph = np.array([((n * p) % q) / q for n in range(x.size)], dtype=np.float64)
    exp["nco_out"] = inter(x * np.exp(2j * np.pi * ph))

    x = cplx(d["spec_in"]).reshape(-1, N)
    w = scipy.signal.get_window("hann", N)  # periodic
    P = np.mean(np.abs(np.fft.fft(x * w, axis=1)) ** 2, axis=0) / np.sum(w) ** 2
    f, Pw = scipy.signal.welch(x.ravel(), window="hann", nperseg=N, noverlap=0, nfft=N, detrend=False,
                               return_onesided=False, scaling="spectrum", average="mean")
    Pw = np.fft.ifftshift(Pw) if f[0] < 0 else Pw  # welch returns fftshift-ordered for two-sided in newer SciPy
    if np.max(np.abs(Pw - P)) > 1e-9 * P.max():
        Pw = np.fft.ifftshift(Pw)
    assert np.max(np.abs(Pw - P)) < 1e-9 * P.max(), "welch cross-check failed"
    exp["spec_lin"] = P
    exp["spec_db"] = 10 * np.log10(np.maximum(P, 1e-30))
    write(outp, exp)
    print("wrote", outp, "scipy", scipy.__version__, "numpy", np.__version__)


if __name__ == "__main__":
    main(sys.argv[1], sys.argv[2])
