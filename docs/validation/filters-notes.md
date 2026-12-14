# Filters: Butterworth band-pass and notch

Reference data: `validation/reference/filters.py` (writes `filters-reference.json`; run
`python -I validation/reference/filters.py` with SciPy 1.13.1 and NumPy 1.26; SciPy 1.12 with NumPy 2 does not
import). Tests: `test/filters.test.ts`. Neither rftk nor any consumer produces an expected value.

## Butterworth band-pass: exact low-pass to band-pass transform

Low-pass prototype (Butterworth, order n): |H_LP(j Omega)|^2 = 1 / (1 + Omega^(2n)).

Band-pass substitution (SciPy `scipy.signal.lp2bp_zpk`, Notes, SciPy 1.13.1; the same transformation is printed in
filter-design texts such as Williams and Taylor, *Electronic Filter Design Handbook*, and Zverev, *Handbook of
Filter Synthesis*; those two are not in the HQ reference library and their section and equation numbers were not
checked, so the matrix cites the SciPy page, which was read):

    s -> (s^2 + w0^2) / (s BW),   w0 = sqrt(w1 w2),   BW = w2 - w1

On the jw axis this gives Omega = (w^2 - w0^2) / (BW w), so

    |H(f)|^2 = 1 / (1 + Omega^(2n)),   Omega = |(f^2 - f0^2) / (B f)|,   f0 = sqrt(f1 f2),   B = f2 - f1.

At f = f1 or f2, Omega = 1 exactly (f1^2 - f1 f2 = -f1 B), so both edges are -3.0103 dB for every order and
bandwidth. The response peaks at the geometric centre f0 and has geometric symmetry: |H(f0 r)| = |H(f0 / r)|.

### Parameter meaning in rftk

`centreHz` = (f1 + f2) / 2, the midpoint of the two -3.0103 dB edges; `bandwidthHz` = f2 - f1. This is what the
function documented before this change (edges at centreHz +/- bandwidthHz / 2), so a datasheet "centre and
-3 dB bandwidth" maps straight on. The peak is at sqrt(f1 f2) = sqrt(centreHz^2 - bandwidthHz^2 / 4), below
centreHz by about W^2 / (8 centreHz) (108 kHz for 36 MHz at 1.5 GHz, 0.3 percent of W). The alternative
reading (centreHz is the geometric centre, so the edges are not centreHz +/- W/2) was not chosen; it is a one-line
change in `bandpassOmega` if wanted. `bandwidthHz` must be less than 2 `centreHz`.

### Equivalent noise bandwidth is unchanged

ENBW = integral over f in (0, inf) of |H|^2 df (peak value 1). With v = Omega = (f - f0^2/f) / B,
f = (B v + sqrt(B^2 v^2 + 4 f0^2)) / 2 and df = (B / 2) (1 + B v / sqrt(B^2 v^2 + 4 f0^2)) dv. The second term is
odd in v and |H|^2 is even in v, so it integrates to zero and

    ENBW = (B / 2) * integral over v in (-inf, inf) of 1 / (1 + v^(2n)) dv = B (pi / 2n) / sin(pi / 2n).

This is the formula rftk already used, so it was exact for the exact response and for any f0, B (not only narrow
band). `validation/reference/filters.py` integrates the SciPy |H|^2 numerically (scipy.integrate.quad, cross-checked
with mpmath) for fractional bandwidths 1, 20, 100 and 160 percent and orders 1, 2, 4, 6; agreement is within 1e-11
relative. No code change was needed; the test now checks it against the exact response.

### Breaking change (band-pass)

Before: x = (f - f0) / (W / 2), |H|^2 = 1 / (1 + x^(2n)), a response symmetric about `centreHz` on a linear axis.
After: the exact transform above. Consequences for callers:

- the response is symmetric about sqrt(f1 f2) on a log axis, so the skirts are steeper below the band and shallower
  above it; at 1.5 GHz, 36 MHz, n = 4 centreHz + W is 23.79 dB (old 24.10), centreHz - W is 24.42 dB (old 24.10), and centreHz + 1.5 W is 37.63 dB (old 38.17);
- at `centreHz` the loss is no longer exactly 0 dB for wide filters (1.7e-4 dB at n = 4 for a 100 percent
  bandwidth; below 1e-15 dB for 2.4 percent); the peak is at sqrt(f1 f2);
- the response is exactly zero at DC (attenuation Infinity) and a negative frequency is evaluated at its magnitude;
- `bandwidthHz >= 2 * centreHz` and `centreHz <= 0` now throw `RftkDomainError` (the old model accepted them);
- band edges, order and the argument names are unchanged.
