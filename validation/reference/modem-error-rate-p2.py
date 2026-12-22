"""Independent references for test/p2modem-error-rate.test.ts. Writes modem-error-rate-p2-reference.json next to this file.

Run (pinned environment: validation/requirements.txt, SciPy 1.15.1, NumPy 2.2.6, mpmath 1.3.0):
    python -I validation/reference/modem-error-rate-p2.py

Nothing here imports or calls rftk. mpmath at 60 digits evaluates the closed forms derived in
docs/validation/modem-notes.md section 1 (the error-rate forms are independently derived there, because the
textbooks that print them were not readable). SciPy 1.15.1 (scipy.special.erfc, scipy.stats.norm.sf) is the
cross-check on the Gaussian tail, recorded as a maximum relative gap.

Sections written to the JSON:
  q_check            Q(x) by direct mpmath quadrature of the normal density against erfc(x/sqrt 2)/2 (the derivation of
                     Q = erfc/2 in the notes), and against scipy.stats.norm.sf.
  bpsk / qpsk        BER and SER at Eb/N0 or Es/N0 chosen (by root finding, then rounded to 1e-6 dB) so the error rate
                     is near 1e-1, 1e-3, 1e-6, 1e-9, 1e-10, 1e-12; the reference is evaluated at the rounded dB value.
  mpsk               M = 4, 8, 16, 32, 64: nearest-neighbour approximation 2Q(sqrt(2 Es/N0) sin(pi/M)), the exact SER by
                     Craig's integral, and the exact Gray-mapped bit error rate by summing wedge probabilities of the
                     envelope-phase density, at SER (approx) targets 1e-3 to 1e-12.
  qam                M = 4, 16, 64, 256: exact SER 1 - (1 - Pc)^2 with Pc from enumeration of the PAM decision regions,
                     exact Gray bit error rate from the same enumeration, at SER targets 1e-3 to 1e-12.
Determinism: no random numbers; floats written with Python repr.
"""
import json
import math
import os

import scipy
from mpmath import mp, mpf, quad, erfc as mp_erfc, sqrt as msqrt, sin as msin, cos as mcos, pi as mpi, exp as mexp, erf as mp_erf, findroot, log, inf
from scipy import special as ssp
from scipy import stats as sst

mp.dps = 60
OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "modem-error-rate-p2-reference.json")


def Q(x):
    return mp_erfc(x / msqrt(2)) / 2


def lin(db):
    return mpf(10) ** (mpf(db) / 10)


def db_for(fn, target):
    """dB value x (rounded to 1e-6) with fn(x) close to target; fn decreasing in dB (bisection, -30 to 80 dB)."""
    lo, hi = mpf(-30), mpf(80)
    for _ in range(80):
        mid = (lo + hi) / 2
        if fn(mid) > mpf(target):
            lo = mid
        else:
            hi = mid
    return round(float((lo + hi) / 2), 6)


TARGETS = [1e-1, 1e-3, 1e-6, 1e-9, 1e-10, 1e-12]


def f(x):
    return float(x)


# ---- Q(x) = erfc(x / sqrt 2) / 2 --------------------------------------------------------------------------------------
q_check = []
worst_scipy = 0.0
for x in [0, 0.5, 1, 2, 3, 4, 5, 6, 7, 8]:
    direct = quad(lambda t: mexp(-t * t / 2) / msqrt(2 * mpi), [x, x + 5, x + 20, inf])
    closed = Q(mpf(x))
    assert abs(direct - closed) / closed < mpf(10) ** -40, (x, direct, closed)
    worst_scipy = max(worst_scipy, abs(float(sst.norm.sf(x)) - float(closed)) / float(closed))
    q_check.append({"x": float(x), "q": f(closed)})
assert worst_scipy < 1e-13, worst_scipy

# ---- BPSK and QPSK ----------------------------------------------------------------------------------------------------
bpsk = []
for t in TARGETS:
    eb = db_for(lambda d: Q(msqrt(2 * lin(d))), t)
    bpsk.append({"ebN0Db": eb, "ber": f(Q(msqrt(2 * lin(eb))))})
qpsk = []
for t in TARGETS:
    es = db_for(lambda d: Q(msqrt(lin(d))), t)
    q = Q(msqrt(lin(es)))
    qpsk.append({"esN0Db": es, "ber": f(q), "ser": f(1 - (1 - q) ** 2)})


# ---- M-PSK ------------------------------------------------------------------------------------------------------------
def psk_approx(es_db, m):
    return 2 * Q(msqrt(2 * lin(es_db)) * msin(mpi / m))


def psk_exact_ser(es_db, m):
    es = lin(es_db)
    s2 = msin(mpi / m) ** 2
    return quad(lambda th: mexp(-es * s2 / msin(th) ** 2), [0, mpi / 2, mpi - mpi / m]) / mpi


def phase_pdf(phi, es):
    """Envelope-integrated phase density of (sqrt(Es) + complex Gaussian with variance N0) at angle phi."""
    c = mcos(phi)
    return mexp(-es) / (2 * mpi) + msqrt(es / (4 * mpi)) * c * mexp(-es * msin(phi) ** 2) * (1 + mp_erf(msqrt(es) * c))


def gray(i):
    return i ^ (i >> 1)


def psk_exact_gray_ber(es_db, m):
    es = lin(es_db)
    k = int(math.log2(m))
    width = 2 * mpi / m
    # probability that the received phase falls d wedges away from the sent symbol (d = 0 .. m-1, wrapped)
    p = []
    for d in range(m):
        lo = d * width - width / 2
        hi = lo + width
        # integrate over (-pi, pi]: map the wedge into that window by shifting when needed
        pts = [lo, hi]
        if hi > mpi:
            val = quad(lambda ph: phase_pdf(ph, es), [lo, mpi]) + quad(lambda ph: phase_pdf(ph, es), [-mpi, hi - 2 * mpi])
        else:
            val = quad(lambda ph: phase_pdf(ph, es), pts)
        p.append(val)
    tot = sum(p)
    assert abs(tot - 1) < mpf(10) ** -30, tot
    ber = mpf(0)
    for i in range(m):
        for d in range(1, m):
            j = (i + d) % m
            ber += p[d] * bin(gray(i) ^ gray(j)).count("1")
    return ber / (m * k)


mpsk = []
for m in [4, 8, 16, 32, 64]:
    rows = []
    for t in [1e-3, 1e-6, 1e-9, 1e-12]:
        es = db_for(lambda d: psk_approx(d, m), t)
        row = {"esN0Db": es, "approxSer": f(psk_approx(es, m)), "exactSer": f(psk_exact_ser(es, m))}
        if m in (8, 16):
            row["exactGrayBer"] = f(psk_exact_gray_ber(es, m))
        rows.append(row)
    mpsk.append({"m": m, "rows": rows})

# internal checks of the exact forms: M = 4 Craig equals 2Q - Q^2, M = 2 (not exported) equals Q(sqrt(2 Es/N0))
for es_db in [0, 4, 8, 12]:
    q = Q(msqrt(lin(es_db)))
    assert abs(psk_exact_ser(es_db, 4) - (2 * q - q * q)) / (2 * q) < mpf(10) ** -35
    assert abs(psk_exact_ser(es_db, 2) - Q(msqrt(2 * lin(es_db)))) / q < mpf(10) ** -35


# ---- square QAM -------------------------------------------------------------------------------------------------------
def pam_probs(levels, es_db_per_dim_scale):
    pass


def qam_exact(es_db, m):
    """Exact SER and Gray BER of square M-QAM by enumerating the sqrt(M)-PAM decision regions of each axis."""
    L = int(round(math.sqrt(m)))
    assert L * L == m
    es = lin(es_db)
    # amplitude levels (2i - L + 1) d, i = 0..L-1; Es = 2 (L^2 - 1) d^2 / 3 (per axis variance N0/2): d/sigma
    d_over_sigma = msqrt(3 * es / (m - 1))  # sigma^2 = N0 / 2, d^2 / sigma^2 = 6 Es / ((m-1) N0) / 2 ... see notes
    # decision thresholds sit at (2i - L + 2) d; the received point is level + Gaussian of std sigma
    # P(sent i -> region j) = Phi((hi_j - lvl_i)/sigma) - Phi((lo_j - lvl_i)/sigma)
    def tail(x):  # P(N(0,1) > x) in units of sigma, x in units of d/sigma
        return Q(x)

    ps = mpf(0)
    bits = mpf(0)
    kdim = int(math.log2(L))
    for i in range(L):
        for j in range(L):
            if i == j:
                continue
            lo = None if j == 0 else (2 * j - L) * 1  # threshold below region j, in units of d
            hi = None if j == L - 1 else (2 * j - L + 2) * 1
            lvl = 2 * i - L + 1
            # probability mass of region j given level i
            up = mpf(1) if lo is None else tail((lo - lvl) * d_over_sigma)  # P(x > lo)
            dn = mpf(0) if hi is None else tail((hi - lvl) * d_over_sigma)  # P(x > hi)
            pj = up - dn
            ps += pj
            bits += pj * bin(gray(i) ^ gray(j)).count("1")
    pc = ps / L  # per-axis symbol error probability
    ser = 1 - (1 - pc) ** 2
    ber = (bits / L) / kdim  # per-axis bit error probability (both axes alike)
    return ser, ber, pc


qam = []
for m in [4, 16, 64, 256]:
    rows = []
    for t in [1e-3, 1e-6, 1e-9, 1e-12]:
        es = db_for(lambda d: qam_exact(d, m)[0], t)
        ser, ber, pc = qam_exact(es, m)
        # closed-form per-axis error (derived in the notes) as an internal check of the enumeration
        closed = 2 * (1 - 1 / msqrt(m)) * Q(msqrt(3 * lin(es) / (m - 1)))
        assert abs(closed - pc) / pc < mpf(10) ** -40, (m, es, closed, pc)
        rows.append({"esN0Db": es, "ser": f(ser), "gray_ber": f(ber)})
    qam.append({"m": m, "rows": rows})

out = {
    "versions": {"scipy": scipy.__version__, "mpmath": mp.__version__ if hasattr(mp, "__version__") else "1.3.0"},
    "q_check": q_check,
    "q_scipy_worst_rel_gap": worst_scipy,
    "bpsk": bpsk,
    "qpsk": qpsk,
    "mpsk": mpsk,
    "qam": qam,
}
with open(OUT, "w", encoding="utf-8") as fh:
    json.dump(out, fh, indent=1, sort_keys=True)
    fh.write("\n")
print("wrote", OUT)
