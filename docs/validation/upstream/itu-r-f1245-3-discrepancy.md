# Draft: F.1245-3 average pattern, inputs where the printed formulas are physically inconsistent

Status: DRAFT, not submitted, nobody contacted. Prepared 2026-12-14 for review before anything is sent.
Intended recipient: ITU-R Working Party 5C (fixed wireless systems), the group responsible for Recommendation ITU-R F.1245.

## Recommendation

ITU-R F.1245-3 (01/2019), "Mathematical model of average and related radiation patterns for point-to-point fixed
wireless system antennas for use in interference assessment in the frequency range from 1 GHz to 86 GHz",
recommends 2.1 (D/lambda > 100) and 2.2 (D/lambda <= 100), clauses 2.1.1, 2.1.2, 2.2.1 and 2.2.2, with Notes 2 and 7.

The formulas as printed (angle phi in degrees, 1 to 70 GHz):

- main lobe, 0 <= phi < phi_m: G = Gmax - 2.5e-3 (D phi / lambda)^2, with phi_m = 20 (lambda / D) sqrt(Gmax - G1)
  and G1 = 2 + 15 log10(D / lambda);
- D/lambda <= 100 (2.2.1): G = 39 - 5 log10(D / lambda) - 25 log10(phi) for phi_m <= phi < 48 deg;
- D/lambda > 100 (2.1.1): G = G1 for phi_m <= phi < max(phi_m, phi_r), phi_r = 12.02 (D / lambda)^-0.6, then
  G = 29 - 25 log10(phi) up to 48 deg.

Note 2 gives the default Gmax = 20 log10(D / lambda) + 7.7 dBi when Gmax is not known. Note 7 gives the half-power
angle as about 35 lambda / D.

## What happens when Gmax is a caller input

The Recommendation allows Gmax to be given ("Gmax: main-lobe antenna gain (dBi)"), and states no range for it. The
formulas behave sensibly at the Note 2 default and for typical antennas, but not when Gmax - G1 is small.

1. Gain above Gmax (D/lambda <= 100). The logarithmic segment of 2.2.1 diverges as phi goes to 0. When Gmax is at or
   just above G1 the segment starts at a phi_m that is zero or small, so the pattern exceeds Gmax. Example:
   D/lambda = 100, Gmax = 32 dBi (= G1): phi_m = 0, and the printed gain is 54.0, 79.0 and 104.0 dBi at phi = 0.1, 0.01
   and 0.001 degrees, against Gmax = 32 dBi. The region above Gmax is 0 < phi < 30.2 (D/lambda)^-0.8 degrees (4.79, 1.32
   and 0.759 degrees for D/lambda = 10, 50 and 100). At phi = 0 the main-lobe interval 0 <= phi < phi_m is empty, so no
   printed formula covers boresight.
2. Upward step at phi_m (D/lambda <= 100). The main lobe reaches G1 at phi_m, and the logarithmic segment starts at
   39 - 5 log10(D/lambda) - 25 log10(phi_m). The two agree only when Gmax - G1 is about 14.39 dB at D/lambda = 100; the
   Note 2 default gives 15.7 dB (a step of -0.47 dB). For smaller Gmax - G1 the pattern jumps up at phi_m: 14.47 dB for
   Gmax - G1 = 1 dB, 5.74 dB for 5 dB, 51.97 dB for 0.001 dB (D/lambda = 100); 12.97 dB for 1 dB at D/lambda = 50.
3. Plateau wider than the half-power angle (D/lambda > 100). With Gmax = G1 the gain is the constant G1 from 0 to
   phi_r: 0.392 degrees at D/lambda = 300 and 0.191 at 1000, against the Note 7 half-power angle 35 lambda / D of
   0.117 and 0.035 degrees. The pattern is continuous but has no main-lobe roll-off.
4. Gmax < G1: phi_m is the square root of a negative number; the Recommendation gives no rule.

## Reproduction

`validation/benchmarks/f1245-degenerate.py` (mpmath, 40 digits, written from the printed formulas) prints every number
above; `validation/benchmarks/f1245-applicability.py` prints the thresholds used by the rftk diagnostic. Derivation:
`docs/validation/derivations.md#antenna-f1245-degenerate`. Run with a Python environment that has mpmath:
`python validation/benchmarks/f1245-degenerate.py`.

## Suggested clarification

Any of the following would remove the ambiguity (the choice is for the Working Party):

- state the valid range of Gmax, for example "Gmax - G1 must be at least the value at which the segments of 2.2.1 meet"
  (about 14.4 dB at D/lambda = 100), or "Gmax is to be taken as the Note 2 value unless the antenna data give a higher
  gain within X dB of it";
- state that the pattern is the lesser of the printed segment and Gmax (an explicit envelope), with G(0) = Gmax;
- add the boresight value G(0) = Gmax and define phi_m = 0 when Gmax = G1;
- state what applies when Gmax < G1.

rftk (the library that found this) keeps the formulas as published and adds a diagnostic that reports these cases; it
does not clamp.
