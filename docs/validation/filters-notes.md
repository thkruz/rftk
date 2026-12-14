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

## Notch

### Ideal second-order notch

    H(s) = (s^2 + w0^2) / (s^2 + (w0/Q) s + w0^2),   Q = f0 / BW

Source: R. Bristow-Johnson, *Cookbook formulae for audio EQ biquad filter coefficients* (W3C Audio EQ Cookbook note),
section 2, "notch": analog prototype H(s) = (s^2 + 1) / (s^2 + s/Q + 1) (equations are unnumbered on the page;
read 2026-12-14). The same biquad is the standard second-order notch of analog filter texts (for example Sedra and
Smith, *Microelectronic Circuits*, second-order filter functions; not read here). Independent implementation:
`scipy.signal.freqs([1, 0, 1], [1, 1/Q, 1])`.

With x = f / f0 and y = 1/x - x, |H|^2 = y^2 / (y^2 + 1/Q^2). It is 0 at x = 1, 1/2 where |y| = 1/Q, i.e. at
x1,2 = -/+ 1/(2Q) + sqrt(1 + 1/(4Q^2)), so x1 x2 = 1 (f0 is the geometric mean of the half-power points) and
x2 - x1 = 1/Q (BW = f0/Q is their spacing). Symmetric on a log axis; at 1.2 f0 and 0.8 f0 it differs for wide
notches.

### Finite-depth notch (derived; same transfer-function family as the RBJ "peakingEQ" prototype)

    H(s) = (s^2 + (w0/Qz) s + w0^2) / (s^2 + (w0/Qp) s + w0^2)

RBJ peakingEQ (analog prototype H(s) = (s^2 + s A/Q + 1) / (s^2 + s/(A Q) + 1), A = 10^(dBgain/40)) is this with
Qz = Q/A and Qp = A Q; a cut (dBgain < 0, A < 1) is a finite-depth notch with centre amplitude A^2 = Qp/Qz. In terms
of y: |H|^2 = (y^2 + 1/Qz^2) / (y^2 + 1/Qp^2).

- Centre (y = 0): |H|^2 = (Qp/Qz)^2, depth D = 20 log10(Qp/Qz), so Qz = Qp r with r = 10^(D/20).
- Half-power points: (y^2 + 1/Qz^2) = (y^2 + 1/Qp^2)/2, so y^2 = 1/Qp^2 - 2/Qz^2, which has a solution only if
  Qz^2 > 2 Qp^2, i.e. D > 10 log10 2 = 3.0103 dB. As for the ideal notch the two points have x1 x2 = 1 and
  |y| = x2 - x1 = BW / f0 =: b.
- Hence b^2 = (1/Qp^2)(1 - 2/r^2): **Qp = (f0/BW) sqrt(1 - 2 * 10^(-D/10))**, Qz = Qp 10^(D/20). D -> infinity gives
  Q = f0/BW, the ideal notch.

The script `validation/reference/filters.py` uses this Qp, Qz only to choose the SciPy transfer function; the edge
values it records are SciPy evaluations at the independently computed x1, x2 and equal 1/2 to 1e-13 (checked by
the test), which confirms the algebra. The centre depth and the far-off values are SciPy's, not rftk's.

### Breaking change (notch)

Before: `notchPowerRatio({frequencyHz, centreHz, bandwidthHz, order, depthDb})` = 1 - (1 - 10^(-D/10)) B(f), a
Butterworth-shaped dip with no source, W the width at (1 + 10^(-D/10))/2 (not a -3 dB width), and `order` setting
the edge steepness. After:

- `notchPowerRatio`, `notchAttenuationDb`, `prepareNotch` take `{frequencyHz, centreHz, bandwidthHz}` only: the ideal
  second-order notch with infinite rejection at the centre (attenuation Infinity). `order` and `depthDb` are removed
  from these (a second-order response has no order parameter, and an infinite-depth notch has no depth).
- `bandwidthHz` is now the -3.0103 dB spacing and `centreHz` the null (the geometric mean of the -3 dB points); the
  old W was a different width.
- `finiteDepthNotchPowerRatio`, `finiteDepthNotchAttenuationDb`, `prepareFiniteDepthNotch` are new: they add
  `depthDb` (> 3.0103 dB; otherwise `RftkDomainError`, where the old function accepted 0 and any depth below).
- Callers that used `depthDb` should call the finite-depth functions; callers that used `order` have no
  replacement (the old edge steepness was not a filter model). Notch centre, bandwidth and frequency must be finite;
  `centreHz` and `bandwidthHz` > 0.
