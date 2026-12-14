"""Independent reference values for the batch 2 decision tests (interference overlap, C/IM0, C/N0 combination).

Not derived from rftk. Uses mpmath at 50 digits. Run:  python -I validation/benchmarks/link-b2dec.py
Every printed number is pasted as a literal into test/b2dec-interference.test.ts and test/b2dec-intermod.test.ts.

Part 1  ITU-R SM.337-6 eq. (2): FDR = 10 log10( int P(f) df / int P(f) |H(f)|^2 df ), with a flat PSD
        P(f) = Pt/BT over the interferer band and an ideal brick-wall |H|^2 = 1 inside the receiver band.
        The in-band power Pt * 10^(-FDR/10) is found by numerical integration over the receiver passband,
        with quadrature breakpoints at every edge of the flat PSD.
Part 2  Intermodulation noise as white noise (ITU Handbook on Satellite Communications, 3rd ed. 2002,
        section 2.1.5.2 and 2.3.4.2): (c/n0)IM = c / (P_IM / B), evaluated in linear units.
Part 3  ITU Handbook section 2.3.4.1 to 2.3.4.3, relations (34) and (35):
        (c/n0)total^-1 = sum of (c/n0)x^-1, evaluated in linear units.
"""

from mpmath import mp, mpf, log10, quad

mp.dps = 50


def db10(x):
    return 10 * log10(x)


def show(name, v):
    print(f"{name} = {mp.nstr(v, 20)}")


# --- Part 1: flat-PSD overlap by numerical integration -------------------------------------------------
def in_band_power(pt, ci, bi, cr, br):
    """Integrate the flat PSD of the interferer over the receiver passband [cr-br/2, cr+br/2]."""
    lo_i, hi_i = ci - bi / 2, ci + bi / 2
    lo_r, hi_r = cr - br / 2, cr + br / 2
    psd = lambda f: pt / bi if lo_i <= f <= hi_i else mpf(0)
    pts = sorted({lo_r, hi_r, lo_i, hi_i})
    pts = [p for p in pts if lo_r <= p <= hi_r]
    return quad(psd, pts) if len(pts) > 1 else mpf(0)


M = mpf(10) ** 6
cases = {
    # name: (Pt W, interferer centre, interferer bandwidth, receiver centre, receiver bandwidth) in Hz
    "partial 10 MHz at 100 MHz vs 4 MHz at 103 MHz": (mpf(2), 100 * M, 10 * M, 103 * M, 4 * M),
    "partial lower side 10 MHz at 100 MHz vs 6 MHz at 96 MHz": (mpf(3), 100 * M, 10 * M, 96 * M, 6 * M),
    "contained: interferer 2 MHz inside receiver 8 MHz": (mpf(5), 100 * M, 2 * M, 101 * M, 8 * M),
    "containing: interferer 20 MHz over receiver 5 MHz": (mpf(4), 100 * M, 20 * M, 100 * M, 5 * M),
    "disjoint: 4 MHz at 100 MHz vs 4 MHz at 110 MHz": (mpf(1), 100 * M, 4 * M, 110 * M, 4 * M),
}
for name, (pt, ci, bi, cr, br) in cases.items():
    p = in_band_power(pt, ci, bi, cr, br)
    show(f"in-band W [{name}]", p)
    if p > 0:
        show(f"  FDR dB [{name}]", db10(pt / p))  # eq. (2) with the brick-wall H

# --- Part 2: C/IM0 from carrier power and IM power -----------------------------------------------------
im_cases = {
    "C 10 dBW, IM -20 dBW, B 36 MHz": (mpf(10), mpf(-20), mpf(36) * M),
    "C -10.6 dBW, IM -33.0 dBW over 4 kHz (Handbook Table AN2-3d input value)": (mpf("-10.6"), mpf(-33), mpf(4000)),
    "C 0 dBW, IM 0 dBW, B 1 Hz": (mpf(0), mpf(0), mpf(1)),
    "C 25.3 dBW, IM -8.7 dBW, B 2.5 MHz": (mpf("25.3"), mpf("-8.7"), mpf("2.5") * M),
}
for name, (c_dbw, im_dbw, b) in im_cases.items():
    c = mpf(10) ** (c_dbw / 10)
    pim = mpf(10) ** (im_dbw / 10)
    n0 = pim / b  # uniform IM spectral density, W/Hz
    show(f"C/IM0 dB-Hz [{name}]", db10(c / n0))

# --- Part 3: reciprocal combination -------------------------------------------------------------------
def combine(cn0_db):
    inv = sum(mpf(10) ** (-x / 10) for x in cn0_db)
    return -db10(inv)


for name, terms in {
    "two equal 80 dB-Hz": [mpf(80), mpf(80)],
    "up 85, down 80": [mpf(85), mpf(80)],
    "up 85, down 80, IM 90": [mpf(85), mpf(80), mpf(90)],
    "up 85.5, down 79.2, IM 91.7, interference 88.4": [mpf("85.5"), mpf("79.2"), mpf("91.7"), mpf("88.4")],
    "single term 72.3": [mpf("72.3")],
    "dominant 60 with 100": [mpf(60), mpf(100)],
}.items():
    show(f"combined dB-Hz [{name}]", combine(terms))
