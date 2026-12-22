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

### Parameter meaning in rftk (decision: geometric centre)

`centreHz` = f0 = sqrt(f1 f2), the frequency of peak transmission (exactly 0 dB) and, for the notch, of maximum
rejection; `bandwidthHz` = B = f2 - f1, the separation of the two half-power (-3.0103 dB) edges. The edges follow
from f1 f2 = f0^2 and f2 - f1 = B:

    f1,2 = (-/+ B + sqrt(B^2 + 4 f0^2)) / 2

(f1 is evaluated as 2 f0^2 / (B + sqrt(B^2 + 4 f0^2)) in code so that it does not cancel when B is much larger than
f0). `bandpassEdges({centreHz, bandwidthHz})` returns `{lowerHz, upperHz}`; `bandpassFromEdges({lowerHz, upperHz})`
returns `{centreHz: sqrt(lowerHz upperHz), bandwidthHz: upperHz - lowerHz}`. A datasheet that quotes the two -3 dB
edges converts with `bandpassFromEdges`; one that quotes an arithmetic midpoint c and width W converts with
`bandpassFromEdges({lowerHz: c - W/2, upperHz: c + W/2})`. Any B > 0 is valid, including B > 2 f0 (the lower edge
2 f0^2 / (B + sqrt(B^2 + 4 f0^2)) stays above DC). Only positive and finite values are required.

The notch uses the same convention (null at `centreHz`, `bandwidthHz` the -3.0103 dB edge separation, edges as above
with the same formula), so no notch code changed.

### Equivalent noise bandwidth is unchanged

ENBW = integral over f in (0, inf) of |H|^2 df (peak value 1). With v = Omega = (f - f0^2/f) / B,
f = (B v + sqrt(B^2 v^2 + 4 f0^2)) / 2 and df = (B / 2) (1 + B v / sqrt(B^2 v^2 + 4 f0^2)) dv. The second term is
odd in v and |H|^2 is even in v, so it integrates to zero and

    ENBW = (B / 2) * integral over v in (-inf, inf) of 1 / (1 + v^(2n)) dv = B (pi / 2n) / sin(pi / 2n).

This is the formula rftk already used, so it was exact for the exact response and for any f0, B (not only narrow
band). `validation/reference/filters.py` integrates the SciPy |H|^2 numerically (scipy.integrate.quad, cross-checked
with mpmath) for fractional bandwidths B/f0 of 1, 20, 100, 160, 300 and 500 percent and orders 1, 2, 4, 6; agreement is within 1e-11
relative. No code change was needed; the test now checks it against the exact response.

### Breaking changes (band-pass)

Change 1, from the linear model: x = (f - f0) / (W / 2), |H|^2 = 1 / (1 + x^(2n)), symmetric about `centreHz` on a
linear axis, replaced by the exact transform above (symmetric on a log axis; steeper below the band, shallower above).
Change 2, from the earlier arithmetic-midpoint exact version (in the unmerged PR only): `centreHz` and `bandwidthHz` now mean
the geometric centre and the edge separation. Consequences for callers:

- the response is exactly 0 dB at `centreHz` and -3.0103 dB at the edges from `bandpassEdges`, which are no longer
  `centreHz -/+ bandwidthHz / 2`. For a filter whose datasheet gives the edges f1 and f2, pass
  `bandpassFromEdges({lowerHz: f1, upperHz: f2})` (its centre is sqrt(f1 f2), below the midpoint by about
  W^2 / (8 midpoint): 108 kHz for 36 MHz at 1.5 GHz). Passing the midpoint as `centreHz` moves the whole response by that
  amount;
- the response is exactly zero at DC (attenuation Infinity) and a negative frequency is evaluated at its magnitude;
- `bandwidthHz >= 2 * centreHz` no longer throws; only a non-positive or non-finite `centreHz` or `bandwidthHz` does;
- two functions are new: `bandpassEdges` and `bandpassFromEdges`; argument names are otherwise unchanged;
- `butterworthEquivalentNoiseBandwidthHz` is numerically unchanged (it takes `bandwidthHz` = B).

### Validation cases

`validation/reference/filters.py` defines each case by its two edges. Ten geometric cases (B/f0 = 0.01, 0.024, 0.05,
0.2, 0.6, 1, 1.6, 2, 3, 5) take their edges from the formula above; the seven physical filters of the previous contract
(edges 1 -/+ frac/2 with frac = 0.01 to 1.6) are kept and their edges converted to (f0, B) with f0 = sqrt(f1 f2),
B = f2 - f1 (implemented independently in Python with 30-digit mpmath). The edge conversion reference values for
`bandpassEdges` and `bandpassFromEdges` are written to the same JSON (`edges`, `fromEdges`).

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
