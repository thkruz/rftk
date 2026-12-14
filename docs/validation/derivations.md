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

## interference-power-in-band

Row: `interferencePowerInBandW` (`src/link/interference.ts`). Published starting point: ITU-R SM.337-6, section
"recommends" (frequency-dependent rejection), equation (2), and equation (7) for the off-channel rejection with
infinite integration limits. Equation (1) of the same Recommendation takes the rejection as a subtraction in dB.

Equation (2) defines the frequency-dependent rejection as the ratio of the interferer power to the part of it that
passes the receiver:

    FDR = 10 log10( integral P(f) df / integral P(f) |H(f + df)|^2 df )

with P the interferer power spectral density (W/Hz) and H the receiver's equivalent IF response. The power passed
by the receiver is therefore `P_in = P_total * 10^(-FDR/10) = integral P(f) |H|^2 df`.

Model of rftk (an explicit specialisation, not a general statement of SM.337):

1. Flat PSD: `P(f) = Pt / BT` for `|f - fT| <= BT/2`, zero elsewhere (so `integral P df = Pt`).
2. Ideal brick-wall receiver: `|H|^2 = 1` for `|f - fR| <= BR/2`, zero elsewhere (unit passband gain; selectivity
   beyond the passband is the caller's job, as in the docstring).

Then `integral P |H|^2 df = (Pt / BT) * |[fT - BT/2, fT + BT/2] intersect [fR - BR/2, fR + BR/2]|`. The length of the
intersection of two intervals is `max(0, min(upper edges) - max(lower edges))`, which is `spectralOverlapHz`. Hence

    P_in = Pt * overlap / BT          (BT > 0)
    FDR  = -10 log10(overlap / BT)

Zero-bandwidth interferer: the PSD becomes `Pt * delta(f - fT)`, so the integral is `Pt * |H(fT)|^2`, equal to Pt when
the line is inside the closed passband and 0 otherwise. This is the limit of the formula above for BT -> 0 and is
also what the code does.

Independent check: `validation/benchmarks/link-b2dec.py` integrates the flat PSD over the receiver passband
numerically (mpmath quadrature, breakpoints at every spectral edge) and prints the in-band power and the FDR of
equation (2). It does not use the interval-intersection formula. Named tests: `test/b2dec-link-derivations.test.ts`.

Limit: real carriers (for example root-raised-cosine) are not flat over their occupied bandwidth; generalised
spectral integration is on the roadmap.

## intermod-cn0

Row: `intermodCarrierToNoiseDensityDbHz`. Published starting point: ITU Handbook on Satellite Communications (FSS),
3rd edition (2002), sections 2.1.5.2 and 2.3.4.2, where the modulated intermodulation products of multicarrier
operation are treated as white noise accounted for by the term (C/N0)IM, and section 2.3.4.3 relation (35) which
adds that term reciprocally to the other contributions. The Handbook does not print the conversion from an IM power
to (C/N0)IM; it follows from the definition of a noise spectral density. The edition has no table numbered 12 on
C/IM0; the tabulated IM inputs are in the Annex 2 link-budget examples (Table AN2-3d prints the satellite transponder
intermodulation as -33.0 dBW per 4 kHz, referred to the satellite output), and Appendix 5.2 gives IM as C/T per carrier.

Assumption (uniform intermodulation spectral density): the total IM power `P_IM` (W) falls uniformly over the
intermodulation bandwidth `B_IM` (Hz), so `N0_IM = P_IM / B_IM` (W/Hz). With carrier power `C` (W) at the same
reference plane:

    (c/n0)_IM = C / N0_IM = C * B_IM / P_IM

In decibels, with C and P_IM in dBW and B_IM in Hz:

    (C/N0)_IM [dB-Hz] = C [dBW] - P_IM [dBW] + 10 log10(B_IM)

The code parameter `bandwidthHz` is this `B_IM`: the bandwidth over which the total `intermodEirpDbw` is spread. It
is not the carrier bandwidth and not a transponder bandwidth unless the IM power was totalled over that bandwidth.
Proposal (API not changed): rename to `intermodBandwidthHz` in the next major version.

Independent check: `validation/benchmarks/link-b2dec.py` computes `C / (P_IM / B_IM)` in linear units at 50 digits.
The reciprocal combination of (C/N0)IM with the other terms (Handbook relation (35)) is validated separately
against `combineCarrierToNoiseDb`.
