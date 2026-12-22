# Numerical tolerances

Every tolerance asserted by the tests of `@rftk/network`, its value, and why. Expected values come from
`validation/reference/network-touchstone.py` (NumPy), never from the package.

| Check | Value | Why |
| ----- | ----- | --- |
| Frequency match (`FREQUENCY_MATCH_RELATIVE_TOLERANCE`) | 1e-12 relative to max(\|f\|, \|g\|) | a Touchstone file prints about 15 significant digits and a unit conversion multiplies by 1e3 to 1e9; this absorbs that and nothing more. One ulp off a sample (2.2e-16 relative) is accepted, 1e-11 is refused |
| Minimum grid spacing | 4 x the match tolerance times f | a match is never ambiguous between two samples |
| Reader against the NumPy parser (RI, MA, DB fixtures) | 1e-12 relative, 1e-15 absolute | MA and DB go through cos, sin and 10^(x/20); both sides are double precision |
| RI, MA and DB equivalence of one fixture | 1e-12 relative | same values written three ways |
| Write then read round trip | 1e-12 relative (1e-13 on the fixture) | text holds 17 significant digits; MA and DB add one trigonometric round trip |
| JSON round trip | exact (0 error) | `JSON.stringify` of a double reproduces it; sign of zero is not kept |
| Insertion loss, return loss, SWR | 1e-13 dB / 1e-13 relative | closed forms, one logarithm |
| Impedance from S11 | 1e-11 ohm at 50 ohm | `Z0 (1+G)/(1-G)`; error grows with 1/(1-\|G\|) |
| Tone output | 1e-13 dB | input dBm plus 20 log10 \|S21\| |
| Two-tone ratio change | 1e-12 dB | difference of two such terms |
| Cascade and bridge against NumPy ABCD product | 1e-10 relative | the core helper converts S to ABCD and back; two matrix inversions |
| \|S11\| = 1 and above | exact comparison, no tolerance | the boundary is the behaviour under test: 1 + 2^-52 is non-passive, 1 - 2^-53 is not |
