# Derivations

Rows whose `source.sourceClass` is `independently-derived` point at a section of this file through
`source.derivation`. Each section states the assumptions, derives the formula from a published relation or from
definitions, and names the independent numerical check. The text is original; the publications are cited, not copied.

## spectral-overlap

Row: `spectralOverlapHz`. Two bands centred at `f1`, `f2` with widths `B1`, `B2` occupy `[f1 - B1/2, f1 + B1/2]` and
`[f2 - B2/2, f2 + B2/2]`. A frequency belongs to both exactly when it is at least the larger lower edge and at most
the smaller upper edge, so the common set is an interval of length `min(u1, u2) - max(l1, l2)` when that is
positive, and empty (length 0) otherwise. Touching bands give length 0. Check: the numerical integral of the product
of the two indicator functions in the benchmark script, and the hand cases in the named tests.

## mixer-inversion

Rows: `downconvertInvertsSpectrum`, `upconvertInvertsSpectrum`. For a mixer the difference frequency is
`IF = |RF - LO|` (NAWCWD TP 8347 p. 5-7.3) and the sum or difference outputs are `LO + IF` and `LO - IF`
(NEETS Module 12, ch. 1). A spectrum is inverted when increasing the input frequency decreases the output
frequency, that is, when the derivative of the output with respect to the input is negative.

- Down-conversion, high-side LO (`LO > RF`): `IF = LO - RF`, `dIF/dRF = -1`, inverted.
- Down-conversion, low-side LO (`LO < RF`): `IF = RF - LO`, `dIF/dRF = +1`, not inverted.
- Up-conversion taking the sum `f = LO + IF`: slope +1, not inverted. Taking the difference `f = LO - IF`: slope -1,
  inverted.

The tests evaluate the output at two input frequencies and compare the order of the outputs, which is the
definition of the slope sign without using the rule.

