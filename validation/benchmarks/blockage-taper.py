"""Central aperture blockage under an edge-tapered illumination (mpmath, 40 digits).

Circular aperture of unit radius, field E(r) = c + (1 - c) (1 - r^2)^n  (n = 1: parabolic on a pedestal c; c = 1: uniform).
A central disc of radius b (area fraction a = b^2) is opaque. On-axis far field is proportional to the integral of E over the
unblocked area. Two normalisations:

  gain efficiency      K_gain = [int_unblocked E dA]^2 / [int_all E dA]^2          (input power fixed, blocked power lost)
  radiated-power dir.  K_dir  = K_gain / (P_unblocked / P_all),  P = int |E|^2 dA   (normalised to the power actually radiated)

Both are ratios to the unblocked antenna with the same taper. Uniform illumination gives K_gain = (1 - a)^2, K_dir = 1 - a.
Run: python blockage-taper.py   (prints a table; used in docs/validation/derivations.md#antenna-ruze-blockage)
"""
from mpmath import mp, mpf, quad, pi

mp.dps = 40


def field(r, c, n):
    return c + (1 - c) * (1 - r * r) ** n


def integrals(b, c, n):
    f1 = lambda r: field(r, c, n) * r
    f2 = lambda r: field(r, c, n) ** 2 * r
    e_all, e_out = quad(f1, [0, 1]), quad(f1, [b, 1])
    p_all, p_out = quad(f2, [0, 1]), quad(f2, [b, 1])
    return e_all, e_out, p_all, p_out


def edge_db(c, n):
    return 20 * mp.log10(field(mpf(1), c, n))


print("n  c      edge dB   a      uniform(1-a)^2  K_gain      K_gain/uniform  K_dir     uniform(1-a)  field-weighted blocked fraction")
for n, c in [(1, mpf(1)), (1, mpf('0.5')), (1, mpf('0.316227766')), (1, mpf('0.1')), (2, mpf('0.1'))]:
    for b in [mpf('0.1'), mpf('0.2'), mpf('0.316227766'), mpf('0.5')]:
        a = b * b
        e_all, e_out, p_all, p_out = integrals(b, c, n)
        k_gain = (e_out / e_all) ** 2
        k_dir = k_gain / (p_out / p_all)
        edge = '-inf' if c == 0 else mp.nstr(edge_db(c, n), 4)
        print(n, mp.nstr(c, 4), edge, mp.nstr(a, 3), mp.nstr((1 - a) ** 2, 6), mp.nstr(k_gain, 6),
              mp.nstr(k_gain / (1 - a) ** 2, 6), mp.nstr(k_dir, 6), mp.nstr(1 - a, 6), mp.nstr(1 - e_out / e_all, 6))
