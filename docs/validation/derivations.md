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

## polarization-jones

Rows: `linearPolarizationLossDb`, `circularPolarizationEfficiency`, `circularPolarizationLossDb`,
`axialRatioFromOppositeHandLossDb`. Published starting point: NAWCWD TP 8347 section 3-2, Table 1, which prints the
end points (0 dB, -3 dB, infinite) and the definition of axial ratio. The Jones-vector form is the definition of
polarization mismatch: the power received is the squared magnitude of the inner product of the unit polarization
vectors, `eta = |<p_ant, p_wave>|^2`.

Linear to linear at skew angle `psi`: unit vectors `(1, 0)` and `(cos psi, sin psi)` give `eta = cos^2 psi`, so
`L = -20 log10 |cos psi|`. An antenna of axial ratio `r >= 1` (linear, major to minor axis) has the unit Jones vector
`(1, +-j/r)/sqrt(1 + 1/r^2)` and the ideal circular wave `(1, -j)/sqrt(2)`. The inner product magnitude squared is

    eta = (r +- 1)^2 / (2 (1 + r^2))      (+ for the matched hand, - for the opposite hand)

At `r = 1` the matched hand is 1 (0 dB) and the opposite hand is a null; as `r -> infinity` (linear antenna) both
hands give 1/2 (-3 dB), the Table 1 end points. The opposite-hand relation inverts to `r` by solving the quadratic
`(1 - 2 eta) r^2 - 2 r + (1 - 2 eta) = 0`.

Independent check: `validation/benchmarks/p2hw.py` and `validation/benchmarks/antenna-misc.py` evaluate the Jones
inner product numerically in mpmath (40 digits) without calling rftk. Assumption: plane wave, ideal circular
incident wave, no cross-pol from the propagation path. Named tests: `test/p2hw-antenna-polarization.test.ts` (see the
evidence entries on each row).

## spectrum-analyzer-relations

Rows: `bandpassTransmissionDb`, `butterworthRolloffDbPerDecade`, `channelPowerDbm`, `detectorNoiseBiasDb`,
`displayedAverageNoiseLevelDbm`, `gaussianRbwNoiseBandwidthHz`, `gaussianRbwSignalReadingDbm`,
`noiseDensityFromReadingDbmPerHz`. Published starting point: Keysight AN 150 chapters 2 and 5 (RBW defined at the
3 dB points, near-Gaussian filter, noise bandwidth 1.05 to 1.13 times the 3 dB width, log-detected noise reads
2.5 dB low, DANL = kTB + NF + detector term) and SciPy `butter`. AN 150 prints values and worked examples, not
the closed forms below.

- Gaussian RBW: `|H(f)|^2 = exp(-4 ln2 f^2/RBW^2)` is 3.0103 dB down at `f = RBW/2`. Its noise bandwidth is the
  integral `RBW sqrt(pi/(4 ln2)) = 1.0644670194 RBW`; a CW line at offset `d` reads `-10 log10(e) 4 ln2 d^2/RBW^2`
  dB, which is -3.0103 dB at `RBW/2` and -12.0412 dB at `RBW`. A flat rectangular signal reads the Gaussian-weighted
  fraction of its power times ENBW over its width (normal-interval probability with `sigma = RBW/(2 sqrt(2 ln2))`).
- Log-detected noise: for `X ~ Exp(1)` (noise power in a bin) `E[10 log10 X] = -(10/ln10) gamma = -2.5068 dB`
  (`gamma` Euler's constant, DLMF 5.4.12), matching the 2.5 dB of AN 150. The peak over `M` bins is
  `E[10 log10 max]` with density `M e^-x (1 - e^-x)^(M-1)`, integrated numerically.
- Sums by definition: channel power is `sum(P_i) * binSpacing / ENBW` in linear units (the integral of the PSD
  where each bin power is a reading in an ENBW); DANL is `-174 dBm/Hz + 10 log10(B) + NF + bias`; the noise density
  is that relation solved for the density; net band-pass transmission is `-IL - A(f)`.
- Butterworth: `|H|^2 = 1/(1 + w^(2n))` tends to `w^(-2n)`, so the stop band falls `20 n` dB per decade.

Independent check: `validation/benchmarks/p2hw.py` (mpmath quadrature, SciPy 1.15.1 `butter`) prints the ENBW,
the log-noise bias and its standard deviation, the peak-over-M-bins values, the rectangular-signal readings, the
band-pass ENBW and the low-pass slope without rftk. Limits: Gaussian RBW only (real analyzers are near-Gaussian);
noise assumed white and Gaussian; detector biases are for independent bins.

## amplifier-curves

Rows: `envelopeResponse`, `outputPowerDbm`, `compressionDb`, `p1dbBelowPsatDb`, `p1dbDbm`, `rappSmoothnessForGap`,
`inputForOutputDbm`, `salehSaturationInputDbm`, `linearInterceptInputDbm`, `outputBackoffFromP1dbDb`,
`inputBackoffFromSaturationDb`, `inputBackoffFromLinearInterceptDb`, `inputForOutputBackoffFromSaturationDb`,
`inputBackoffFromSaturationForOutputBackoffDb`, `inputBackoffFromLinearInterceptForOutputBackoffDb`. Published
starting point: C. Rapp, ESA SP-332 (1991), section 3: eqs. (11) and (12) (the Saleh AM/AM and AM/PM forms with
parameters aA, bA, aPhi, bPhi), eq. (14) (the SSPA form with small-signal gain `v`, limiting output amplitude `A0`
and smoothness `p`), eq. (16) (`OBO = 10 log10(P0/Ps)`). Section 3 says the parameters are chosen for "small signal
gain v = 1 and the same maximum (saturated) output power P0" for all three models. Decisions (Ted, 2026-12-14): the
back-off references stay mathematical functions of the curve, classified published-definition (OBO from saturation,
eq. 16) or independently-derived (the rest).

Parameter conversion. rftk takes the small-signal power gain `G` (dB) and the saturated output power `Psat` (dBm).
With powers as squared envelope amplitudes in mW (the paper's complex-envelope convention, eqs. 9 and 10) these are
`v = 10^(G/20)` and `A0 = sqrt(10^(Psat/10))` sqrt(mW).

- Rapp: `v` is `v`, `A0` is `A0`, rftk's `smoothness` is the paper's `p`. Nothing else changes.
- Saleh: `aA = v` (small-signal slope of eq. 11). Eq. (11) peaks at `A = 1/sqrt(bA)` with value `aA/(2 sqrt(bA))`; the
  saturated output amplitude is that peak, so `aA/(2 sqrt(bA)) = A0` gives `bA = (v/(2 A0))^2`. The paper's TWT
  values `aA = 1`, `bA = 0.25` satisfy this with `v = 1`, `A0 = 1`.
- Saleh phase: with `u^2 = bA A^2`, eq. (12) is `Phi = (aPhi/bA) u^2 / (1 + (bPhi/bA) u^2)`; rftk's `amPm` holds
  the ratios `alphaPhi = aPhi/bA` and `betaPhi = bPhi/bA` (paper: 1.04 and 1.0). `Phi` is in radians. That unit is
  inferred from Rapp 1991 Fig. 1 and is not stated in the text: the asymptote `0.26/0.25` rad = 59.6 degrees against
  the 0 to 60 degree axis and 42.6 degrees at +10 dB input match the plotted curve, which the independent Fig. 1
  check in `test/refs-amplifier.test.ts` reproduces. Read as degrees the asymptote would be 1.04 degrees, far off the
  plotted curve, so the reading is firm, but it is a reading.

Dependent functions, from the definitions:

- Output power `Pout = 10 log10(g(A)^2)` for input `Pin = 10 log10(A^2)`; gain compression is `G - (Pout - Pin)`.
- Saleh P1dB: compression of 1 dB means `g/(vA) = 1/(1 + x) = 10^(-1/20)` with `x = bA A^2`, so `x = 10^0.05 - 1`;
  `P/Psat = g^2/A0^2 = 4x/(1 + x)^2`, giving the gap `-10 log10(4x/(1+x)^2) = 4.1151` dB.
- Rapp P1dB: with `u = vA/A0`, `g/(vA) = (1 + u^(2p))^(-1/(2p))`; 1 dB gives `u^(2p) = 10^(0.1p) - 1` and
  `Pout/Psat = u^2 10^(-0.1)`; the gap is `-(10/ln10) ln(1 - 10^(-0.1p))/p`, which falls to 0 as `p -> infinity`.
- `rappSmoothnessForGap` is the root `p` of that gap function (the gap falls monotonically with `p`).
- Input for a target output: with `o = A_target/A0`, Saleh `u = (1 - sqrt(1 - o^2))/o` (`u^2 = bA A^2`, rising
  branch, `u <= 1`); Rapp `(vA/A0)^(2p) = o^(2p)/(1 - o^(2p))`. A target at or above Psat has no rising-branch input.
- Back-off references: output from saturation `Psat - Pout` (eq. 16 with `P0 = Psat`); output from P1dB `P1dB - Pout`;
  input from the Saleh saturating input (`Psat - G + 10 log10 4`, the peak `A = 1/sqrt(bA)` of eq. 11 at `bA =
  (v/(2 A0))^2`); input from the linear intercept `Psat - G` (where the small-signal line `vA` reaches `A0`, the
  only input reference a Rapp curve has). Each is a difference of two dB values; the names state the reference.

Independent check: `validation/benchmarks/amplifier-refs.py` evaluates eqs. (11), (12), (14) in mpmath (40 digits)
from `v` and `A0`, and finds P1dB, the Saleh peak (root of dA/dr), the smoothness for a gap and every inverse input
by root-finding on the curve, not by the closed forms above. Named tests: `test/refs-amplifier.test.ts`.
Limits: memoryless (frequency-independent) model; one carrier; power in the complex-envelope convention (the same
convention for input, output and Psat, so gain is convention-free); Rapp has no AM/PM; the inverse covers the rising
branch only.

## phase-noise

Definitions (NIST SP 250-90 eqs. (3), (4); NIST 1840 eqs. (9), (12), (13)): the phase spectral density `S_phi(f)` is in
rad^2/Hz, double-sideband; the single-sideband level is `L(f) = S_phi(f)/2`. By Parseval the phase variance in a band
is `sigma_phi^2 = integral S_phi df = 2 integral L(f) df` (NIST 1840 eq. (12) with the analysis filter `H(f) = 1`),
valid for small phase excursions (NIST SP 250-90 section 2.1, eq. (13): integrated PM noise well below 0.01 rad^2).

- Profile (the caller's model, not a standard): `L(f) = L0` for `f < fc`, `L0 (fc/f)^2` for `f >= fc`. The integral
  over `[f1, f2]` is `L0 (min(fc, f2) - f1)` for the flat part plus `L0 fc^2 (1/max(fc, f1) - 1/f2)` for the 1/f^2
  part; `phaseNoiseResidualJitterRad2` returns twice that sum.
- SNR ceiling. Write the carrier as `cos(w t + phi)`; for small `phi` it is `cos(w t) - phi sin(w t)`. The error term
  has mean power `sigma_phi^2/2` against a carrier power `1/2`, so `SNR = 1/sigma_phi^2` and
  `SNR(dB) = -10 log10(sigma_phi^2) = -20 log10(sigma_phi)`. With `sigma_phi = 2 pi f_in t_jitter` (NIST 1840 eq. (9):
  `x/T = dphi/(2 pi nu0 T)`, i.e. `sigma_t = sigma_phi/(2 pi nu0)`) this is the ADC relation
  `SNR = -20 log10(2 pi f_in t_jitter)` of TI SLYT379 eq. (2). The two forms are the same relation, so the test
  evaluates the TI form from the timing jitter `sigma_phi/(2 pi f0)`.
- Limits of the relation (stated here; the TI note gives the formula without them): a sinusoidal signal of frequency
  `f_in`; jitter only (no quantisation or thermal noise: those add as powers); jitter treated as a stationary
  zero-mean random timing error, taken as white across the band that is integrated (the integral of `L` over the band
  is what is used, so shaped noise is fine, but the result is the in-band-only noise); small phase error
  (`sigma_phi^2` well below 0.01 rad^2; at 0.4 rad^2 the linearised result is no longer reliable); the noise lies in the
  signal band (the Nyquist-zone and aliasing behaviour of an ADC is not modelled here).
- Sources now printed (read from page images): IEEE Std 1139-2022 Table A.1 (L(f) = S_phi,1-sided/2; variance int 2 L df; the 2023 correction sheet changes only the S2 integral limit) and NIST SP 1065 section 5.2.19 eqs. (38)-(41) and p. 35 (ratio of phase noise to signal 10 log delta phi^2). The x = -1 case of eq. (41) is printed as `x = 1` with an unbased log; the profile integrals use the direct integral K ln(f2/f1).
- `combinePhaseNoiseDbcHz`: independent noise sources have uncorrelated phases, so their spectral densities add in
  linear units, `L = sum 10^(Li/10)`, and the total is `10 log10 L`.

Independent check: `validation/benchmarks/phase-noise-refs.py` integrates `L(f)` numerically in mpmath (40 digits),
converts the variance to timing jitter at several carrier frequencies, and evaluates the TI form; it also computes the
power sums in 40 digits. Named tests: `test/refs-phase-noise.test.ts`.

## antenna-ruze-blockage

### Ruze efficiency and loss

Source: GBT Memo 302 eq. (8), `eta_a = eta_0 exp[-(4 pi sigma/lambda)^2]`, `eta_0` the long-wavelength aperture
efficiency (0.71 for the GBT), `sigma` the rms surface error, `lambda` the wavelength. `ruzeEfficiency` is the
exponential factor alone: the caller multiplies by the baseline aperture efficiency (illumination, spillover, blockage)
and passes the product to `apertureGainDbi`. `ruzeLossDb = -10 log10(exp(-x)) = (10/ln 10) x = 4.3429 (4 pi sigma/lambda)^2`
is the same factor in dB (a unit conversion, no new physics).

Published check (GBT Memo 302 section 4.2.2, Table 2): at 86 GHz, `lambda = c/f = 3.4860 mm`; with `sigma = 235 um`,
`4 pi sigma/lambda = 0.84714`, its square is `0.71763`, the factor is `exp(-0.71763) = 0.48790`, and
`eta_a = 0.71 x 0.48790 = 0.3464`. The memo prints `0.347 +/- 0.032`: the agreement is 0.2 percent, well inside the
printed uncertainty. With the 230 um surface the memo calls optimal, `eta_a = 0.3570`. The memo's 235 um is an effective
value for all losses (pointing, focus, tracking and surface), so the check supports the form of eq. (8) and not a
claim that 235 um is the physical surface error.

Limits: Ruze's form is for small, uncorrelated (random) surface errors; correlated errors over a correlation radius
`c` need the longer expressions of the memo (its eqs. 32 to 36, not implemented) and the form fails for `sigma` near
`lambda/(4 pi)` and beyond. It is not clamped: a large `sigma` returns a small positive value. The original 1966
paper was not read; the equation is taken from its use in the memo.

### Blockage efficiency

Model: circular aperture of area `A` with a uniform (constant amplitude and phase) aperture field `E = 1`. A region of
area `A_b` is opaque (field zero). The on-axis far field is proportional to the integral of the aperture field,
`F = integral E dA = A - A_b`. The power fed to the aperture is fixed by the feed and is taken as `P = integral |E_unblocked|^2 dA = A`;
the power that hits the blockage is lost, not redirected. The on-axis directivity is `D = (4 pi/lambda^2) |F|^2 / P`,
so relative to the unblocked uniform aperture `D_0 = 4 pi A/lambda^2`,

`eta_block = D/D_0 = (A - A_b)^2 / A^2 = (1 - a)^2`, `a = A_b/A`.

Gain efficiency and radiated-power directivity are different normalisations. With the input power `P_in` fixed by the
feed and the blocked power lost, the gain efficiency is `G/G_0 = (A - A_b)^2/A^2 = (1 - a)^2` (above). If instead the
directivity is normalised to the power actually radiated, `P_rad = P_in (1 - a)` for a uniform field (the blocked
fraction `a` of the power is gone), then `D/D_0 = (1 - a)^2/(1 - a) = 1 - a`. The two differ by the factor `1 - a` (the lost power);
the second is what one gets if the blocked power is renormalised into the unblocked area. rftk returns the gain
efficiency `(1 - a)^2`; apply it with `apertureGainDbi`, whose `efficiency` argument is a gain efficiency.

Assumptions: uniform illumination; centred or off-centre blockage (the on-axis field depends on the blocked area only,
not its shape or position); blocked power lost; scalar aperture-field model. Excluded effects: scattering by the
struts and subreflector (the blockage's own scattered field adds to the pattern and raises sidelobes), spillover,
diffraction at the edges, and a tapered illumination.

Tapered illumination: central blockage costs more than `(1 - a)^2`, so the uniform formula is optimistic, not conservative
(an earlier version of this section said conservative; that was wrong). A taper concentrates the field at the centre,
so a blocked centre removes more than the area fraction `a` of the field integral. With aperture field `E(r)` the
gain efficiency is `(1 - integral_blocked E dA / integral E dA)^2` and the radiated-power directivity is that divided by
`1 - P_blocked/P_total` with `P = integral E^2 dA`. `validation/benchmarks/blockage-taper.py` integrates
`E = c + (1 - c)(1 - r^2)^n` (parabolic on a pedestal `c`, `n = 1`) with a central disc blocked, in mpmath (40 digits):

| edge taper | a | uniform (1-a)^2 | tapered gain efficiency | tapered / uniform | tapered directivity | uniform 1-a |
|---|---|---|---|---|---|---|
| parabolic on 0.5 (-6.0 dB) | 0.04 | 0.9216 | 0.8972 | 0.974 | 0.9618 | 0.96 |
| parabolic on 0.5 (-6.0 dB) | 0.10 | 0.8100 | 0.7569 | 0.934 | 0.9043 | 0.90 |
| parabolic on 0.316 (-10 dB) | 0.04 | 0.9216 | 0.8837 | 0.959 | 0.9631 | 0.96 |
| parabolic on 0.316 (-10 dB) | 0.10 | 0.8100 | 0.7280 | 0.899 | 0.9074 | 0.90 |
| parabolic on 0.316 (-10 dB) | 0.25 | 0.5625 | 0.4259 | 0.757 | 0.7663 | 0.75 |
| parabolic on 0.1 (-20 dB) | 0.10 | 0.8100 | 0.6829 | 0.843 | 0.9065 | 0.90 |
| quadratic-parabolic on 0.1 (-20 dB, `n = 2`) | 0.10 | 0.8100 | 0.5956 | 0.735 | 0.9311 | 0.90 |

Direction: for every taper and `a` tried, the tapered gain efficiency is below `(1 - a)^2` (for a = 0.1 and a -10 dB
edge taper, 0.728 against 0.810, 0.46 dB more loss); the loss grows with taper depth and blocked area. The
field-weighted blocked fraction is above `a` (0.147 against 0.10 at a = 0.1, -10 dB). The radiated-power directivity of a
tapered aperture is slightly above the uniform `1 - a` (0.9074 against 0.90) because the lost power fraction is larger
than `a` and the renormalisation gives it back. A pattern or gain budget for a tapered feed therefore has to integrate
`E(r)`; the uniform value understates central-blockage loss.

NRAO 25M memo 134 (ESSCO/Collins Ltd, January 1980, "The Performance and Economics of Radome-Enclosed Antenna
Subsystems", https://library.nrao.edu/public/memos/25/25M/25M_134.pdf) gives the general form in Figure 1 (PDF page 7,
printed page 5): `K = G/G_0 = (1/A_0^2) [A_0 - A_1 - ICR_avg (A_2 + A_3)]^2`, where `A_0` is the unobstructed aperture,
`A_1`, `A_2`, `A_3` are the optical shadow areas of the hub and of two kinds of strut region, all "illumination
weighted", and `ICR_avg` is the average induced current ratio (relative scattering efficiency) of the struts. Applying it
to this derivation: (a) the squared form on the blocked field, which is the form derived above, with the blocked area
weighted by the illumination, which is the field-weighted fraction computed in the taper table; (b) `blockageEfficiency`
is the special case of one blocked area, uniform weighting and `ICR_avg = 1` (fully lost field, no partial
transmission or re-radiation); (c) for strut structures the memo's `ICR_avg` below 1 reduces the loss, which
`blockageEfficiency` does not model; and the memo notes (section I.B, PDF pages 10 to 11) that supports also raise
sidelobes and noise temperature. The memo's numbers (13.7 m reflector: exposed supports K = 0.83, about -0.8 dB; ogival
radome-enclosed supports K = 0.94, about -0.3 dB, Figure 1; text of section I.A, PDF page 6) are vendor design values from
areas and ICR values the memo does not print, so they do not test `(1 - a)^2`; they are context. The memo cites Ruze,
"Antenna Gain Loss due to Feed Support Blockage", CAMROC Technical Memorandum 19, MIT Lincoln Laboratory (1967), and
Lantz, "The Blockage Gain Loss of a STADAN Reflector Antenna", NASA Goddard (1969), for the detailed blockage theory;
neither was read here.

Independent check: `validation/benchmarks/antenna-refs.py` integrates the aperture field numerically in mpmath (a
centred annulus in polar coordinates, and an off-centre disc by ray intersection) and divides by the full-aperture
power; the values equal `(1 - a)^2` for `a = 0, 0.01, 0.04, 0.1, 0.25` (annulus, `b/a = 0, 0.1, 0.2, 0.316, 0.5`) and
`0.04`, `0.09` (off-centre). Named tests: `test/refs-antenna.test.ts`.

### ITU-R F.1245-3 pattern

The model is printed piecewise in Recommendation ITU-R F.1245-3 recommends 2.1 and 2.2 (formulas in
`src/antenna/f1245.ts`). Its internal checks are used as evidence: Note 7 gives the main-lobe half-power angle as
`35 lambda/D`; solving `G(phi) = Gmax - 3` in the main-lobe term `Gmax - 2.5e-3 (D phi/lambda)^2` gives
`sqrt(3/2.5e-3) lambda/D = 34.64 lambda/D`, within 1 percent of the printed 35. The values for the other regions are
the printed formulas evaluated in 40-digit arithmetic (`validation/benchmarks/antenna-refs.py`); they check the
implementation and the region selection, not the Recommendation itself. The Recommendation states the model is an
average, statistical pattern for interference assessment, for one co-polarization of a rotationally symmetric antenna.

## antenna-f1245-degenerate

Behaviour of `f1245AveragePatternDbi` at the edge of its inputs, from the printed formulas (mpmath, 40 digits,
`validation/benchmarks/f1245-degenerate.py`; not from rftk).

Boresight. The main-lobe term `Gmax - 2.5e-3 (D phi/lambda)^2` is `Gmax` at `phi = 0`. The printed interval is
`0 <= phi < phi_m`, `phi_m = 20 (lambda/D) sqrt(Gmax - G1)`, which is empty when `Gmax = G1` (`phi_m = 0`). Reading the
formula as the continuous main-lobe term, `G(0) = Gmax` for every `Gmax >= G1`; rftk returns `Gmax` at `phi = 0` after
validating the inputs (D/lambda > 0 and finite, Gmax finite and at least G1, phi in 0 to 180 and finite). Before the fix,
`D/lambda = 100`, `Gmax = 32` (= G1), `phi = 0` fell to the `D/lambda <= 100` logarithmic segment and returned Infinity.
This is a boundary reading, not an extra clamp: it is the value of the Recommendation's own main-lobe formula.

Gmax = G1 at `phi > 0`: `phi_m = 0`, so the main lobe has zero width and the printed formulas apply from the first
segment after it. They are applied as printed and are physically inconsistent:

- `D/lambda <= 100`: the segment `39 - 5 log10(D/lambda) - 25 log10(phi)` exceeds `Gmax = G1` for
  `0 < phi < 30.2 (D/lambda)^-0.8` degrees and diverges as `phi -> 0`: `D/lambda` = 10, 50, 100 give 4.79, 1.32, 0.759
  degrees; at `D/lambda = 100` (`Gmax = G1 = 32 dBi`) the pattern reads 54.0, 79.0 and 104.0 dBi at 0.1, 0.01 and
  0.001 degrees, against `Gmax = 32` dBi, and is infinite at exactly 0 (now handled as boresight).
- `D/lambda > 100`: the pattern is the constant `G1 = Gmax` from 0 to `phi_r = 12.02 (D/lambda)^-0.6` degrees (0.392 deg at
  `D/lambda = 300`, 0.191 deg at 1000), then `29 - 25 log10(phi)`. It is continuous and defined, but a flat top wider than
  the Note 7 half-power angle `35 lambda/D` (0.117 deg at 300, 0.035 deg at 1000) has no main-lobe roll-off.

Gmax slightly above G1, `D/lambda <= 100`: the main lobe reaches `G1` at `phi_m` and the logarithmic segment starts at
`39 - 5 log10(D/lambda) - 25 log10(phi_m)`. The two agree only when `Gmax - G1` is about 14.39 dB at `D/lambda = 100`
(the Note 2 default gives 15.7 dB). Below that the pattern steps up at `phi_m`: step = 51.97, 26.97, 14.47, 5.74 dB for
`Gmax - G1` = 0.001, 0.1, 1, 5 dB at `D/lambda = 100` (50.47, 25.47, 12.97, 4.23 dB at `D/lambda = 50`); at the default
Gmax the step is -0.47 dB (D/lambda = 100) and -1.43 dB (D/lambda = 50). So for `D/lambda <= 100` the printed model
is physically consistent (monotone decreasing, near-continuous) only for `Gmax` within about 1.3 dB of the default.
`D/lambda > 100` has no step: the G1 segment joins the main lobe at `phi_m` and the `29 - 25 log10` segment at `phi_r`.

Decision (Ted, 2026-12-14): F.1245-3 is preserved as published. rftk applies the formulas as printed and does not clamp or
throw for Gmax at or just above G1 with `phi > 0` (the result can exceed Gmax or step upward). Instead
`f1245Applicability(dOverLambda, gMaxDbi)` reports where that happens (`validation/benchmarks/f1245-applicability.py`,
mpmath 40 digits):

- `D/lambda <= 100`: the logarithmic segment at `phi_m`, `L = 39 - 5 log10(D/lambda) - 25 log10(phi_m)` (infinite at
  `phi_m = 0`). The pattern exceeds Gmax when `L > Gmax`, for `phi_m <= phi < 10^((39 - 5 log10(D/lambda) - Gmax)/25)`
  degrees (0.7585775750 deg at `D/lambda = 100`, `Gmax = 32`). It steps up at `phi_m` when `L - G1 > 0` (14.47425010840047
  dB at `D/lambda = 100`, `Gmax - G1 = 1`; -0.4744955467 dB at the Note 2 default, so the default is applicable).
- `D/lambda > 100`: not applicable when `Gmax - G1 < 3` dB and the plateau end `max(phi_m, phi_r)` exceeds the exact
  main-lobe -3 dB angle `sqrt(1200) lambda/D = 34.64 lambda/D` (0.3923121105 deg against 0.1154700538 deg at
  `D/lambda = 300`, `Gmax = G1`). At `Gmax - G1 = 3` dB `phi_m` equals that angle and the pattern is applicable.
- `Gmax < G1`: reported as `gmaxBelowG1`; the pattern function keeps throwing.

The draft report for the ITU-R is `docs/validation/upstream/itu-r-f1245-3-discrepancy.md` (not submitted).

## gaussian-rbw-enbw-factor

Row: `GAUSSIAN_RBW_ENBW_FACTOR`. Assumption: the resolution filter has the Gaussian power response
`|H(f)|^2 = exp(-4 ln2 f^2/RBW^2)`, which is 3.0103 dB down at `f = RBW/2`, so `RBW` is the 3 dB width. The noise
bandwidth of a filter with unit peak gain is `ENBW = integral |H(f)|^2 df` over the real line. The Gaussian integral
`integral exp(-a f^2) df = sqrt(pi/a)` with `a = 4 ln2/RBW^2` gives `ENBW = RBW sqrt(pi/(4 ln2)) = 1.0644670194 RBW`.
Keysight AN 150 prints only the range 1.05 to 1.13 for near-Gaussian filters; 1.0645 lies inside it.

Independent check: `validation/benchmarks/gaussian-enbw.py` (mpmath 1.3.0, 25 digits) integrates the response numerically
and prints 1.064467019431226179315268, equal to the closed form to all printed digits, and -3.0103 dB at `RBW/2`.
Limits: Gaussian response only; real analyzer filters are near-Gaussian.

## ppm-frequency-offset

Rows: `effectiveLoFrequencyHz`, `loFrequencyErrorHz`. Primary source (2026-12-14): NIST 2683 (Lombardi 2013) Eq. (1), `f_off = (f_meas - f_nom) / f_nom`, with the worked example that `f_off = 1e-6` is 1 Hz at 1 MHz and 10 Hz at 10 MHz (named tests `NIST 2683 example ...`). The two rows are Eq. (1) solved for `f_meas` and for `f_meas - f_nom`; ppm is the factor 1e-6. NIST 1840 below is the secondary reference. The matrix previously cited an "SI prefix convention" for these two
rows; no publication was read that prints ppm as a unit, so the rows are now independently derived. Assumption: a
fractional frequency offset `y = delta f / f0` (NIST 1840 eq. (9) relates `delta nu / nu0` to the timing deviation, so the
fractional form is the published quantity) is quoted in parts per million, meaning `y = e x 10^-6` for a stated number
`e`. Then `delta f = e x 10^-6 x f0` and the effective frequency is `f0 + delta f = f0 (1 + e x 10^-6)`. Both follow by
substitution; there is no model choice. Independent check: the named tests take their expected values from `validation/benchmarks/link-core-p2.py`
(mpmath), for example 1 ppm of 10.6 GHz is 10.6 kHz and -2.5 ppm of 12.8 GHz is -32 kHz; by hand,
`10.6e9 x 1e-6 = 10 600 Hz`. Limit: a constant offset; drift and phase noise are separate rows.

## link-noise-sum

Rows: `carrierToNoisePlusInterference`, `carrierToNoisePlusInterferenceDb`, `combineCarrierToNoiseDb`,
`transparentTransponderCn0DbHz`, `linkCarrierToNoiseDensityDbHz`, `ebN0Db`. Published support (read 2026-12-14):
ITU-R Handbook, Mobile-satellite service, 2002 edition, printed p. 83 (PDF p. 97) prints the one-hop equation
`C/N0 = e.i.r.p. - L + G/T - 10 log k - M` and, immediately before Table 12, the reciprocal equation for the overall
C/N0 including intermodulation, `(C/N0)^-1 = (C/N0up)^-1 + (C/IM0)^-1 + (C/N0down)^-1` (the printed equation labels all
three terms alike and reuses the subscript `th`; the Table 12 numbers show the intended reading: uplink, IM, downlink).
JHU APL Technical Digest 20(3) (1999), p. 291, states `C/N0 = (Eb/N0) R`, `R = 1/T` the bit rate. Neither source prints
the dB forms below or the C/(N+I) form, so the rows are `independently-derived` with those publications as support.

**Reciprocal sum of independent noise.** A receiver output holds carrier power `C` and additive zero-mean noise
contributions (thermal `N`, interference or intermodulation `I_k`), mutually uncorrelated. Powers of uncorrelated
signals add, so the disturbance power is `N + sum I_k`, and

    C/(N + sum I_k) = 1 / ( N/C + sum I_k/C ) = 1 / ( (C/N)^-1 + sum (C/I_k)^-1 )

with `C/N`, `C/I_k` linear. In dB, `x_j = 10 log10(r_j)` gives `-10 log10( sum 10^(-x_j/10) )`, which is
`combineCarrierToNoiseDb`. The same sum holds with every `r_j` a C/N0 (noise densities add, the carrier is common), so
`transparentTransponderCn0DbHz` is `combineCarrierToNoiseDb([up, im, down])`. Assumptions: uncorrelated disturbances;
one carrier and one reference plane for all terms; the same noise bandwidth for every C/N and C/I term (or all C/N0);
interference already reduced by any receiver selectivity.

**One-hop C/N0.** Received carrier `C = EIRP - L_path - L_other + G_r` (dB, at the receive antenna terminal), system noise
density `N0 = k T_sys`; `C/N0 = EIRP - L - L_other + G_r - 10 log10 T_sys - 10 log10 k = EIRP - L - L_other + G/T - 10 log10 k`
with `G/T = G_r - 10 log10 T_sys`. `10 log10 k = -228.5992` dBW/(K Hz) for the exact SI `k = 1.380649e-23`; the handbook
arithmetic uses -228.6. The transponder gain, uplink noise referred through it and output back-off are outside the row;
the downlink term is taken as already including output back-off (stated limitation).

**Eb/N0.** Energy per bit `Eb = C T_b = C / R`, so `Eb/N0 = (C/N0) / R`; in dB `Eb/N0 = C/N0 - 10 log10 R`. This is the
JHU relation rearranged.

**Independent check.** `validation/benchmarks/link-closeout.py` evaluates the linear forms in mpmath (50 digits) without
rftk: C/(N+I) for zero to three interferers, series combinations, Eb/N0 at six rates and a GEO budget computed from
`EIRP (G/T) / (k L)` in linear power with `L = (4 pi d f / c)^2`. Named tests: `test/link-closeout.test.ts`.

**Table 12 check and its bound.** Printed (dB-Hz): uplink 49.3, C/IM0 67.0, downlink 54.5, overall 48.1; hop inputs
e.i.r.p. 30.0 / -4.5 dBW, L 190.3 / 197.6 dB, G/T -14.0 / 29.0 dB/K, M 5.0 / 1.0 dB. Computed: the hops are 49.2992 and
54.4992 dB-Hz (exact k) and the combination of 49.3, 67.0, 54.5 is 48.0976. Every printed value is rounded to 0.1 dB, so
each is uncertain by 0.05. Combination bound: `y(x) = -10 log10 sum 10^(-x_i/10)` is increasing in each `x_i` and obeys
`y(x + c) = y(x) + c` for a common shift `c`, so inputs rounded by at most 0.05 move `y` by at most 0.05 (exact, no
linearisation); the printed result adds 0.05: the test tolerance is 0.10 dB. Hop bound: with the printed inputs taken as the
arithmetic's inputs, the printed result's rounding (0.05) plus 228.6 versus 228.5992 (0.0008): 0.051 dB. Observed
differences: 0.0024 (combination), 0.0008 (each hop).

## polarization-xpd-phase-average

Row: `linearPolarizationLossWithXpdDb`. Context: `polarization-jones` above. Assumptions (approved 2026-12-14):
(1) the co-polar and cross-polar field components of the incident wave on the antenna are `cos psi` and `sqrt(L) sin psi`
in amplitude, where `psi` is the linear skew angle and `L = 10^(-XPD/10)` the cross-polar power ratio, lumping the
cross-polar leakage of both ends into one `XPD`; (2) their relative phase `phi` is uniformly distributed on `[0, 2 pi)`
and independent of `psi`; (3) the loss reported is that of the phase-averaged received power, `-10 log10 E[|c|^2]`, not
the average of the dB loss.

Coherent coupling: `c(phi) = cos psi + sqrt(L) sin psi e^(j phi)`. Then

    |c|^2 = cos^2 psi + L sin^2 psi + 2 sqrt(L) sin psi cos psi cos phi

and `E_phi[cos phi] = 0`, so `E[|c|^2] = cos^2 psi + L sin^2 psi` exactly, which is the argument of the logarithm in the
function. At `psi = 90 deg` it is `L`, so the loss is `XPD`; at `psi = 0` it is 0 dB. The coherent extremes are
`(cos psi +/- sqrt(L) sin psi)^2`; the mean lies between them (not implemented as separate rows). Limit: the value is a mean
of power, not a probability or a bound; a single link with a fixed phase sees the best-to-worst range, which near the null
(psi near 90 deg) spans several dB (about 10 dB at skew 89, XPD 30 dB).

Independent evidence: mpmath `quad` of `|c(phi)|^2` over `[0, 2 pi]` (50 digits) at ten (psi, XPD) pairs; a Monte Carlo over
uniform phase (numpy, seeds 1 to 20, 1e6 draws each) whose pooled loss agrees with the analytic value to 0.0005 dB, with
per-seed z scores of mean 0.18 and rms 0.68; and in the test a uniform phase-grid average of the complex coupling. All in
`validation/benchmarks/link-closeout.py` and `test/link-closeout.test.ts`.

## two-tone-envelope

Rows: `twoToneResponse`, `carrierToIm3Db`. Method: apply a memoryless AM/AM and AM/PM curve (Rapp 1991 eqs. 11, 12, 14,
see `amplifier-curves`) to the instantaneous envelope of two equal tones, and read the carrier and third-order lines from the
output spectrum. Power is the squared complex-envelope amplitude in mW.

Assumptions (the `sourceException`): (1) the device is memoryless in the envelope, so the output envelope and phase are
`A(e(t))` and `Phi(e(t))` of the instantaneous input envelope `e(t)`; (2) the carrier is far above the beat spacing and the
envelope bandwidth, so only the first zone is kept (harmonics at multiples of the carrier are filtered and play no part);
(3) no frequency dependence of the curves; (4) equal tones, total power `P = 2 a^2` so each tone has power `a^2`.

Derivation. Input `x(t) = a (cos w1 t + cos w2 t) = 2a cos(dw t / 2) cos(wc t)`, with `wc = (w1 + w2)/2`, `dw = w2 - w1`.
The signed envelope is `x_e(t) = 2a cos(phi)`, `phi = dw t / 2`, period `2 pi` in `phi`. A memoryless odd curve gives
`y_e(phi) = sgn(cos phi) A(2a |cos phi|) e^{j Phi(2a |cos phi|)}`, odd under `phi -> phi + pi`, so it holds only odd
harmonics of `phi`: `y_e = sum_k c_k e^{j k phi}`, k odd. The terms `k = +-1` sit at `wc +- dw/2`, which are the two carriers
`w1`, `w2`; the terms `k = +-3` sit at `wc +- 3 dw/2`, which are `2 w2 - w1` and `2 w1 - w2`, the third-order products.
With AM/PM the coefficients `c_1` and `c_3` are complex and the lower and upper product powers are equal because `y_e` is
a function of `|cos phi|`, even in `phi`. Per-tone power is `|c_1|^2` and IM3 power is `|c_3|^2`; rftk evaluates the
coefficient integral with a 512-point midpoint rule.

Small-signal check, hand derivation. For `A(r) = g r - k r^3`, `(2a cos phi)^3 = 2 a^3 (3 cos phi + cos 3 phi)`, so
the IM3 amplitude is `k a^3` and each tone has `g a - 3 k a^3`, so C/IM3 rises 2 dB per dB (AN 150's TOI slope); and a real passband
cubic `y = g x - c x^3` gives the carrier `g a - (9/4) c a^3` and IM3 `(3/4) c a^3`, which is the envelope result for
`k = (3/4) c` (the identity `cos^3 = (3 cos + cos 3)/4` at the carrier). The test `a real passband cubic ...` evaluates the
real record by FFT and compares it with those closed forms.

Independent numerical check (`validation/benchmarks/two-tone-timedomain.py`, fixture
`validation/fixtures/two-tone-timedomain.json`): a real two-tone record on a coherent grid (carrier bins 8000 and 8016 of 2^16
and 2^18 samples; every spectral line is an integer bin, no window, no leakage), instantaneous envelope by the analytic signal
(Hilbert transform), the curve applied sample by sample, then an FFT. It is a different computation from rftk's Fourier
integral over the beat period: it works on a sampled real waveform. Reference noise: double precision over 2^16 to 2^18
samples puts about 1e-14 of the carrier amplitude into any line, so the comparison tolerance for C/IM3 is
`1e-9 + (20/ln 10) 1e-14 10^(C/IM3 / 20)` dB, 1e-9 dB where the reference is clean and about 7e-7 dB at 138 dB C/IM3. Rows
above 140 dB C/IM3 are not used. Measured: rftk agrees with the record at every used row (Saleh with and without AM/PM, Rapp
s = 1, 2, 5; -50 to +20 dBm total input, up to 14 dB past 1 dB compression and into saturation); the difference tracks the
reference noise floor and is 1e-13 dB per tone.

Where the assumption holds: any carrier well above the beat spacing and the curve's envelope bandwidth, a memoryless
device with harmonics filtered. In the record the C/IM3 is unchanged to 1e-9 dB for carriers from 8008 bins down to 68 bins
(4 beat spacings); at 2 beat spacings the sampled envelope picks up the negative-frequency image and C/IM3 moves by 0.2 dB
(26.868 to 27.065 dB). Where it fails: devices with memory (bias or thermal), AM/PM or gain that depends on frequency
across the tone spacing, in-band harmonic products when the carrier is below about 3 times the bandwidth, and any
real-device effect the AM/AM curve does not contain. The model also differs from a real passband cubic beyond third order:
with the matched cubic `c = (4/3) aA bA` the Saleh C/IM3 agrees to 8.7e-4 dB at -30 dBm total and is 0.006 dB off by -20 dBm.

## amplifier-from-datasheet

Row: `amplifierFromDatasheet`. A mathematical construction, not a standard: it builds the Saleh or Rapp curve whose
small-signal gain `G`, output-referred 1 dB compression point `P1dB` and (Rapp) saturated output `Psat` equal the stated
values. It makes no claim about any real amplifier.

Existence and uniqueness. Write `x = bA r^2` (Saleh) or `u = v r / A0` (Rapp). Gain compression in dB depends on `x` (or on
`u` and `s`) only: Saleh `C = 20 log10(1 + x)`, Rapp `C = (10/s) log10(1 + u^(2s))`. Both increase strictly with their argument, so
1 dB compression fixes `x*` (or `u*`) uniquely. The output power there is `Pout = G + Pin - 1` with
`Pin = 10 log10(x* / bA)` etc.; carrying it through, Saleh `P1dB = Psat - gap_S` with `gap_S = -10 log10(4 x* / (1 + x*)^2)`,
`x* = 10^(1/20) - 1`, a constant (4.115 dB) that does not depend on `G` or `Psat`. So `G` fixes `aA`, `P1dB` fixes `Psat`
(`bA` follows), and nothing is free: the map `(G, P1dB) -> (aA, bA)` is injective, with `Psat = P1dB + 4.115 dB`. Rapp:
`G` fixes `v`, `Psat` fixes `A0`, and `P1dB` fixes `s` through `gap(s) = -(10 / ln 10) ln(1 - e^(-kappa s)) / s`,
`kappa = ln 10 / 10`. With `w = kappa s`, `-ln(1 - e^(-w))` is positive and strictly decreasing in `w` and `1/s` is positive and
strictly decreasing in `s`, so their product `gap(s)` is strictly decreasing: each gap has at most one `s`, and exactly one
inside the range `gap(s)` takes.

Feasibility. Saleh: every finite `(G, P1dB)` is realisable and `Psat` is not an input (a datasheet `Psat` other than
`P1dB + 4.115 dB` cannot be realised, so `amplifierFromDatasheet` throws `RftkDomainError` for it). A stated Saleh `Psat` is
accepted when `|Psat - (P1dB + gap_S)| <= 32 eps max(1, |P1dB|, |Psat|)`, `eps = 2^-52`. Basis: the gap is evaluated from
`x = 10^0.05 - 1` with absolute error about 1.2e-16, and `d gap / dx = (10/ln 10)(2/(1+x) - 1/x)` is about 28 dB per unit, so the
gap carries up to about 4.5e-15 dB (20 eps); the sum and difference add a few ulps of the largest operand. The bound is no wider
than that, so a `Psat` rounded to a printed figure (for example 37.115 for P1dB 33) is rejected. Omitting `Psat` is unchanged. Rapp: the gap `Psat - P1dB` must lie in `(gap(30), gap(0.2))` =
(1.448e-4 dB, 67.336 dB), the search range of `s`; a gap outside it (including `P1dB >= Psat`) is rejected with
`RftkDomainError`. OIP3 is not an input; a built curve has an implied OIP3 that follows from `G`, `P1dB` and the shape.

Independent numerical check (`validation/benchmarks/amplifier-datasheet.py`, fixture
`validation/fixtures/amplifier-datasheet.json`): mpmath at 40 digits root-finds the free curve parameters so that the printed
curves (eqs. 11 and 14) meet the datasheet requirements, with the 1 dB point itself root-found on each trial curve (nested
bisection, no closed form). The test also evaluates the model rftk returns with a transcription of eqs. 11 and 14 and checks the
small-signal gain, the 1 dB point (output = P1dB at input `P1dB - G + 1`) and the saturated output, to 1e-9 dB.

Resolved (PR #26): for `kind: 'saleh'` a `psatDbm` that differs from `P1dB + gap_S` beyond the tolerance above now throws `RftkDomainError`; the former `it.fails` test is a normal test and regression tests cover exact, within-tolerance, just-outside and omitted `psatDbm`.

## dish-composite

Rows: `dishPatternGainDbi`, `dishPointingLossDb`. Two questions are kept apart. Implementation correctness: does the code compute the
composite documented here? Model validity: does that composite match real antennas? The first is evidenced below with an independent
mpmath transcription. The second is compared with published theory only; no measured pattern or manufacturer datasheet was
used, so nothing here claims experimental validity.

### The composite that is implemented

Inputs: peak gain `P` (dBi), off-axis angle `t` (deg, magnitude), half-power beamwidth `T3` (deg), `D`, `f`, optional envelope.
Every piece is a published formula; the join is an rftk construction.

- Main lobe, ITU-R S.672-4 recommends 1 eq. (1) with `psi_b = T3 / 2`: `ML(t) = P - 3 (t / (T3/2))^2 = P - 12 (t / T3)^2`.
  The identity is exact, so `ML(T3/2) = P - 3`.
- First side lobe, ITU-R F.699-6 recommends 2.1 and 2.2: `G1 = 2 + 15 log10(D / lambda)`, `lambda = c / f`, `c = 299 792 458 m/s`.
- Envelope, ITU-R S.580-6 recommends 1 with Note 5: `29 - 25 log10 t` for `t <= 20`; `-3.5` for `20 < t <= 26.3`;
  `32 - 25 log10 t` for `26.3 < t < 48`; `-10` for `t >= 48`. The standard starts the first piece at `1 deg` or `100 lambda / D`;
  rftk extends it to every `t > 0`.
- Envelope, ITU-R S.465-6 recommends 2: `32 - 25 log10 t` for `t < 48`, `-10` for `t >= 48`. The standard starts at `phi_min`
  (1 deg or `100 lambda / D` for `D/lambda >= 50`; 2 deg or `114 (D/lambda)^-1.09` below); rftk extends it to every `t > 0`.
- Default envelope when none is given: S.580 if `D / lambda >= 50` (S.580-6 Note 3), else S.465. The ratio is evaluated in IEEE
  doubles as `D / (c / f)`; a tie at exactly 50 is S.580.
- Composite: `G(t) = P` at `t = 0`; for `t > 0`, `G(t) = min(P, max(ML(t), min(G1, E(t))))`, `E` the chosen envelope.
  Pointing loss is `P - G(t)` with `t` the pointing error.

Branches (each exercised by `test/p3dish-composite.test.ts`): axis; peak cap (`ML` or the floor reaches `P`); main lobe; floor =
`G1`; floor = envelope in each of S.580 near-in, flat, `32 - 25 log10 t`, far, and S.465 formula, far. Boundaries: `t = 0`, 1, 20,
26.3, 47.863 (where `32 - 25 log10 t = -10`), 48; the crossings `ML = G1`, `ML = E`, `G1 = E`, `P = E`, `P = G1`; `D/lambda = 50`.
The crossings are found by bisection in mpmath (50 digits) on the sign change of each pair of pieces, for nine dishes (D/lambda
from 0.1 to 1000, peak from -20 to 70 dBi), and each crossing is checked on both sides at relative offsets of 1e-9 and one ulp.

### Independent check (implementation correctness)

`validation/reference/dish-composite-p3.py` writes 3315 cases and 208 continuity records from the exact double inputs, using the literal
piecewise text of each recommendation, not rftk's `min`/`max` clamps. `test/p3dish-composite.test.ts` requires agreement within
1e-11 dB everywhere except the two clamp slivers below. Result: no defect against the documented composite.

### Found while testing (all recorded, none changed)

1. Continuity. The composite is continuous at every crossing (the max-min structure guarantees it; the jump across each was compared
   with mpmath to 1e-11 dB). There are two steps. (a) The S.580 envelope steps up by +0.0257 dB at 20 deg: `29 - 25 log10 20 = -3.5257`
   just below, the flat `-3.5` just above. That step is in the recommendation; the composite shows it wherever the envelope is the
   floor. (b) The default rule switches envelope at `D / lambda = 50`, a parameter step of 3 dB wherever the envelope sets the floor
   (S.465 minus S.580 = 3 dB for 1 to 20 deg).
2. Clamp slivers. rftk writes the envelopes with `min(-3.5, ...)` and `max(-10, ...)`. The literal text differs in two intervals: between
   26.3 and 26.3027 deg S.580 returns -3.5 where the text gives `32 - 25 log10 t` (up to 0.0011 dB higher in the text), and
   between 47.863 and 48 deg both envelopes return -10 where the text gives down to -10.031 (up to 0.0311 dB lower in the text,
   which also leaves a 0.031 dB step at 48 deg that rftk removes). These are continuity choices, within the 0.05 dB tolerance of the
   component tests, and they are the only places the reference exceeds 1e-11 dB. They are not counted as defects.
3. Argument validation at `t = 0`. The function returns `P` before it checks `D`, `f` or the envelope name, so
   `offAxisDeg: 0` with `diameterM: 0` or an unknown envelope does not throw; with `t > 0` they do. Tested as the
   documented behaviour.
4. Limits. As `t -> 0+`, `G -> P` (continuous with the `t = 0` value). As `t -> infinity`, `G -> max(-10 or the lower G1 when
   D/lambda < 0.158, capped by P)`: -10 dBi for ordinary dishes, `G1 = 2 + 15 log10(D / lambda)` when that is lower (-13 dBi at
   `D / lambda = 0.1`), and `P` itself when `P` is below the far floor. Pointing loss is never negative.
5. The documented envelope `phi_min` limits are not enforced (no minimum angle is passed): values below 1 deg or
   `100 lambda / D` are an extension, not standard values.

### Model validity (published comparisons only)

`validation/reference/dish-validity-p3.py`, `test/p3dish-validity.test.ts`. Reading the PDFs on 2026-12-14 (S.672-4, S.580-6, S.465-6;
F.699 could not be downloaded; the F.699 values quoted above come from the earlier read recorded in the bibliography).

- Uniform circular aperture (the textbook `|2 J1(u) / u|^2`, `u = pi (D/lambda) sin t`, J1 in mpmath). Its half-power width is
  58.86 lambda/D degrees. With the parabola's `T3` set to that width, `P - 12 (t/T3)^2` agrees within 0.05 dB out to 0.55 `T3`, 0.1 dB
  to 0.58, 0.5 dB to 0.72 and 1 dB to 0.80 `T3`. At `t = T3` it is 4.2 dB high (12.0 versus 16.2 dB down). The parabola has no null: the
  uniform aperture's first null is at 1.187 `T3` and first side lobe (-17.57 dB) at 1.591 `T3`. At 0.1 `T3` pointing loss is 0.120 dB
  (rftk) versus 0.113 dB (uniform), within 6 percent up to 0.5 `T3`.
- Gaussian beam: `12 (t/T3)^2` versus `4 ln2 x 10 log10 e = 12.0412` `(t/T3)^2`; rftk is 0.34 percent low at every angle, 0.0103 dB at the
  half-power point.
- ITU-R S.672-4 recommends 1 eq. (1) is the same expression, so the main-lobe term is the published form; S.672-4 applies it out to
  `a psi_b` (2.58 `psi_b` = 1.29 `T3` for a circular beam, provisional) and then a side-lobe shoulder at `LN`, which rftk does not use. S.672-4
  is a design objective for spacecraft antennas, not earth stations.
- Beamwidth constant. With the sourced k = 70 (NAWCWD) instead of 58.86, the same physical pointing error costs 25 to 28 percent less
  than the uniform aperture predicts. A real tapered dish lies between; the pointing-loss value is only as good as `T3`.
- Side lobes. The composite floor `min(G1, E)` is a smooth bound with no nulls. At `D/lambda = 120` the ideal uniform aperture's first two
  side-lobe peaks (33.96, 27.72 dBi) are 2.3 and 1.4 dB above the composite floor; at `D/lambda = 1000` the first (52.4 dBi) is 5.4 dB above
  `G1 = 47 dBi`. Uniform illumination has higher side lobes than a tapered dish, so this does not show the floor is wrong, and it shows the
  floor is not a bound on an ideal uniform aperture. The S.580-6 text defines the envelope as a level not exceeded by "at least 90% of the
  side-lobe peaks", and S.465-6 considering (b) speaks of the level exceeded by a small percentage of side-lobe peaks, so neither is a
  strict maximum; the docstring's "regulatory MAXIMUM envelope" overstates this (documentation point, no code change made).
- What is not shown: agreement with any measured pattern. Without that, "the composite matches real dishes" is unsupported.

## channel-measurements

Assumptions. A trace is bins of equal width w. Each reading is proportional to the power density at the bin (a reading is the power in one noise bandwidth, so the density is the reading over that bandwidth). The density is uniform inside a bin. Readings are true power (linear).

Occupied bandwidth is defined in Recommendation ITU-R SM.328-12 (No. 1.153 of the Radio Regulations: mean powers below and above the limits are each a stated fraction, 0.5 percent for the usual 99 percent bandwidth); the related x dB bandwidth (SM.328-12 recommends 1.8) is implemented by `xDbBandwidthHz` and derived in its own section. The trace model below discretises the definition.

Occupied bandwidth. Let P_i be the linear bin readings, W = sum P_i and C(x) the cumulative power at frequency x measured in bin widths from the lower edge of bin 0. Within bin i, C(i + u) = sum_{j<i} P_j + u P_i for 0 <= u <= 1, piecewise linear. For a percentage q, the occupied bandwidth is the width between x_lo and x_hi where C(x_lo) = (1 - q/100) W / 2 and C(x_hi) = W - (1 - q/100) W / 2: each tail holds half of the excluded fraction. OBW = (x_hi - x_lo) w. For a flat trace C is linear, so OBW = (q/100) N w exactly. For a Gaussian density with standard deviation sigma the continuum value is 2 sigma z with z the normal quantile at 1 - (1 - q/100)/2 (5.1517 sigma for 99 percent); the trace value differs by the bin discretisation only.

Noise addition. Independent noise and signal add in mean power: P_read = P_S + P_N, so the reading in dB is 10 log10(10^(S/10) + 10^(N/10)). At S = N the reading is S + 10 log10(2) = S + 3.0103 dB. The inverse is P_S = P_read - P_N, in dB 10 log10(10^(R/10) - 10^(N/10)), undefined for R <= N.

ACPR. The ratio of the power in the adjacent channel to the power in the main channel, each the sum of the bin readings in the band (bins whose centre lies in [centre - width/2, centre + width/2)) times the bin spacing over the noise bandwidth; in dB the difference of the two channel powers.

## phase-noise-profile-and-exact-evm

Profile. Between table points (f_a, L_a) and (f_b, L_b), L in dBc/Hz is linear in log10 f. In linear units L(f) = L_a (f / f_a)^s with s = (L_b,dB - L_a,dB) / (10 log10(f_b / f_a)).

Integral. For a segment [x, y] inside one table interval, integral L df = L(x) x integral_1^(y/x) u^s du = L(x) x (r^(s+1) - 1)/(s + 1), r = y / x. With t = (s + 1) ln r this is L(x) x ln(r) expm1(t) / t, and the factor expm1(t)/t -> 1 as t -> 0 (s = -1, the 10 dB per decade slope). The SSB power in a band is the sum over segments; the double-sideband phase variance is twice that (NIST SP 250-90 eq. 4, NIST 1840 eq. 12).

Exact EVM. For phase error theta ~ N(0, sigma^2) about the reference phase, the error vector of the unit carrier is e^(j theta) - 1, with |e^(j theta) - 1|^2 = 2 - 2 cos theta. E[cos theta] = exp(-sigma^2 / 2). So mean square EVM = 2 - 2 exp(-sigma^2 / 2) and EVM = sqrt(2 - 2 exp(-sigma^2/2)); for small sigma it tends to sigma. The SNR set by phase noise is -10 log10(EVM^2). The mean (coherent) carrier is E[e^(j theta)] = exp(-sigma^2 / 2), a power fraction exp(-sigma^2). Assumption: Gaussian phase, receiver reference equal to the mean phase (no tracking of the noise itself).

## butterworth-bandpass-phase

The substitution s -> (s^2 + w0^2) / (s B), s = j w, gives Omega = (w^2 - w0^2) / (w B) as the real argument of the low-pass response H_lp(j Omega); f replaces w when w0 and B are both in Hz. The Butterworth prototype H_lp(s) = prod_k (-p_k) / (s - p_k) has poles p_k = exp(j pi (2k + n + 1) / (2n)), k = 0 .. n-1, all with Re p_k < 0. Phase = sum_k [arg(-p_k) - arg(j Omega - p_k)]; arg(-p_k) cancels over conjugate pairs and is 0 for the real pole, and arg(j Omega - p_k) = atan2(Omega - Im p_k, -Re p_k) lies in (-pi/2, pi/2), so no unwrapping is needed. Group delay tau = -d(phase)/d(omega) = -(d phase / d Omega)(d Omega / d omega); d atan2(Omega - Im p, -Re p)/d Omega = -Re p / (Re p^2 + (Omega - Im p)^2), and d Omega / d omega = (1 + w0^2 / w^2) / B_rad, so tau = (1 / (2 pi B)) (1 + f0^2 / f^2) sum_k |Re p_k| / (Re p_k^2 + (Omega - Im p_k)^2) with B in Hz. At n = 1, f = f0: p = -1, Omega = 0, tau = 2 / (2 pi B) ... the one-pole band-pass has |Re p| = 1 and denominator 1, so tau = 2 / (2 pi B) = 1 / (pi B), the RLC resonator delay.

## mixer-products-and-image-rejection

Products. A memoryless nonlinearity y = sum_p a_p x^p applied to x = cos(2 pi f_L t) + cos(2 pi f_R t) expands, through the multinomial theorem and cos A cos B = (cos(A - B) + cos(A + B))/2, into cosines at |m f_L +/- n f_R| with m, n integers >= 0 and m + n <= p. Each (m, n) with both positive gives the sum and the difference line; with one of them zero it gives a harmonic. All coefficients are positive for in-phase tones, so no line cancels. The table lists the union for p <= maxOrder, which is all (m, n) with m + n <= maxOrder, (0, 0) excluded.

Image rejection. Take an input at f_L + d (desired) or f_L - d (image), r(t) = cos(2 pi (f_L +/- d) t). The I arm multiplies by cos(w_L t), the Q arm by -g sin(w_L t + phi) (g the arm gain ratio, phi the quadrature error), and the complex low-pass output is z = I + j Q. Low-pass parts: for an input at f_L + sigma d (sigma = +1 desired, -1 image), I -> (1/2) cos(sigma d t) and Q -> (g/2) sin(sigma d t - phi). The baseband component at +d is, for the desired input, (1/4)(1 + g e^(-j phi)) and, for the image input, (1/4)(1 - g e^(-j phi)), up to a common phase; the other baseband frequency carries the complementary combination. Hence IRR = |1 + g e^(j phi)|^2 / |1 - g e^(j phi)|^2 = (1 + g^2 + 2 g cos phi) / (1 + g^2 - 2 g cos phi). The test compares this with a time-domain simulation of the two arms and an FFT (validation/reference/matrix-e.py), which does not use these algebraic steps.

## relativistic-doppler-and-rate

One way. A source receding at speed v emitting at f is received at f sqrt((1 - beta) / (1 + beta)), beta = v / c (special relativity, longitudinal Doppler). The shift is f (sqrt((1 - beta)/(1 + beta)) - 1) = -2 f beta / ((1 + beta)(1 + sqrt((1 - beta)/(1 + beta)))); the second form avoids cancellation at small beta. Two way: the reflector or a coherent transponder receives the shifted frequency and re-emits it in its own frame, so the factor applies twice, f ((1 - beta)/(1 + beta)) and the shift is f ((1 - beta)/(1 + beta) - 1) = -2 f beta / (1 + beta). First order in beta these are -f beta and -2 f beta, the NAWCWD TP 8347 section 2-6 forms.

Rate. With beta(t) = beta_0 + beta_dot t, d/dt of f sqrt((1 - beta)/(1 + beta)) is f beta_dot d/dbeta [(1 - beta)^(1/2) (1 + beta)^(-1/2)] = -f beta_dot (1 + beta)^(-3/2) (1 - beta)^(-1/2); of f (1 - beta)/(1 + beta) it is -2 f beta_dot / (1 + beta)^2. First order, -f beta_dot and -2 f beta_dot.
## ula-lobes-and-grating-limit

`src/antenna/array.ts`: `uniformLinearArrayLobeAnglesDeg`, `gratingLobeFreeSpacingLimitWavelengths`. Source for the array factor: MIT 6.013
(Staelin) section 10.4, equation 10.4.11.

1. N equal-amplitude isotropic elements on a line, spacing `a`, phase step `delta`, theta from the array axis. The array factor is
   `sum_{n=0}^{N-1} exp(j n psi)`, `psi = delta + k a cos(theta)`, `k = 2 pi / lambda`, so its power relative to the peak is
   `sin^2(N psi / 2) / (N^2 sin^2(psi / 2))` (10.4.11 divided by `N^2`).
2. The ratio has full strength (equal to 1) exactly where the denominator zero is also a numerator zero, `psi = 2 pi m`, m an integer.
   Lobes are at `cos(theta_m) = (2 pi m - delta) / (k a)` for every integer m with `|cos(theta_m)| <= 1`. m = 0 is the main lobe; the
   others are grating lobes. This is the function `uniformLinearArrayLobeAnglesDeg`.
3. Steering. The main lobe at `theta0 = 90 deg - s` (s the angle off broadside) needs `delta + k a sin(s) = 0`, so `delta = -k a sin(s)`
   (equation 10.4.14 with `theta = 90 deg + beta`, `sin(beta) = delta / (k a)`).
4. A first grating lobe (m = -1 or +1) becomes visible when `|cos(theta_m)|` reaches 1 at the end-fire direction. For the steered array,
   `cos(theta_m) = (2 pi m + k a sin(s)) / (k a) = m lambda / a + sin(s)`. The nearest grating lobe is m = -1 (for s > 0), so it is
   invisible while `lambda / a - sin(s) > 1`, which is `a / lambda < 1 / (1 + sin(s))`. By symmetry the limit is
   `1 / (1 + |sin s|)`. At s = 0 this is one wavelength; at s = 90 deg it is half a wavelength, the usual rule that a scanned array wants
   `a < lambda / 2` (printed in Staelin section 10.4.3 as a text rule, without the formula).
5. Edge case: at `a / lambda` exactly equal to the limit the lobe sits on the end-fire axis; the function counts lobes with
   `|cos| <= 1` inclusive, so it appears from that spacing.

## polarization-efficiency-poincare

`src/antenna/polarization-general.ts`: `polarizationEfficiency`, `polarizationLossDb`.

1. For unit Jones vectors `e1`, `e2`, the power coupling is `rho = |e1^H e2|^2` (a received amplitude is the inner product of the incident
   field with the polarization the antenna would transmit; the matched case is 1, the orthogonal case 0).
2. The density matrix of a unit Jones vector is `P = e e^H = (I + p . sigma) / 2`, sigma the Pauli matrices and `p` the Stokes vector divided
   by S0 (the Poincare sphere point). Then `|e1^H e2|^2 = tr(P1 P2) = (1 + p1 . p2) / 2`, because `tr(sigma_i) = 0` and
   `tr(sigma_i sigma_j) = 2 delta_ij`.
3. An ellipse with linear axial ratio r >= 1, major-axis tilt `tau` and ellipticity angle `epsilon` (`tan epsilon = 1 / r`, positive for one
   hand and negative for the other) is the point `(cos 2 epsilon cos 2 tau, cos 2 epsilon sin 2 tau, sin 2 epsilon)`. Linear is the
   equator (`epsilon = 0`), circular the poles.
4. Which hand is positive is a convention; both ellipses must use the same viewing convention, and the antenna ellipse is the polarization of
   the wave it would transmit. The loss is `-10 log10 rho`, +Infinity for the exact orthogonal pair.
5. The check in `test/antenna-matrix-d.test.ts` builds the Jones vectors directly (numpy) and takes `|e1^H e2|^2`, so it does not use the
   Poincare form.

## coax-attenuation

`src/antenna/feed-line.ts`: `coaxialLineAttenuation`, `scaleLineLossDb`. Background: Steer, Microwave and RF Design II, Transmission Lines,
chapter 2 (RLGC line model, skin depth, loss tangent). The text printed in the library copy has no readable equations, so the
expressions are derived here.

1. Telegrapher model: `gamma = alpha + j beta = sqrt((R + j w L)(G + j w C))` per unit length.
2. Coax, inner radius `a`, outer radius `b`, relative permittivity `er`, loss tangent `tan d`, conductivity `sigma`, both conductors
   nonmagnetic. External inductance and capacitance per metre are `L = mu0 ln(b/a) / (2 pi)` and `C = 2 pi eps0 er / ln(b/a)`.
3. Skin effect: surface resistance `Rs = 1 / (sigma delta_s)` with `delta_s = sqrt(2 / (w mu0 sigma))`, so `Rs = sqrt(pi f mu0 / sigma)`.
   Current flows on the inner conductor of circumference `2 pi a` and the outer of `2 pi b`, in series: `R = Rs (1/a + 1/b) / (2 pi)`.
4. Dielectric: `G = w C tan d`. `Z0 = sqrt(L / C)` (the lossless value).
5. Low-loss split: for `R << w L` and `G << w C`, `alpha ~ R / (2 Z0) + G Z0 / 2`. The function returns these two terms and also the exact
   `alpha = Re gamma`; the exact value is what `attenuationNpPerM` reports. dB per metre = `alpha x 20 / ln 10`.
6. Scaling. `Rs` is proportional to `sqrt f` and `Z0` does not depend on f, so the conductor term is proportional to `sqrt f`; `G` is
   proportional to `f` at constant `tan d`, so the dielectric term is proportional to `f`. `scaleLineLossDb` applies those two exponents to
   datasheet values given at a reference frequency. Not modelled: conductor internal inductance, surface roughness, the frequency
   dependence of `tan d` and `er`, and connector or bend loss.

## noise-temperature-rise

Rows: `noiseRiseDb`, `addedNoiseTemperatureForRiseK`, `interferenceNoiseTemperatureK`, `deltaTOverT`. Published support
(read 2026-12-16): ITU-R P.372-16 section 1.2.1 eq. (2) prints the available noise power of a receiving system,
`pn = fa k T0 b` (`k` Boltzmann's constant, `b` the noise power bandwidth); eq. (1) and (5) show that external and
internal noise add as powers in one bandwidth. The rows apply that to a second, uncorrelated noise source.

**Noise rise.** A receiver with system noise temperature `T` in noise bandwidth `B` has noise power `N = k T B`. An
additional uncorrelated source of equivalent temperature `dT` adds power, so the total is `k (T + dT) B` and the rise in
dB is `10 log10(1 + dT/T)`. Inverting, a rise of `r` dB needs `dT = T (10^(r/10) - 1)`. Both are independent of `B` and
`k`. Assumption: one reference plane and one bandwidth for `T` and `dT`; uncorrelated sources.

**Interference temperature.** Interference power `P_i` received in noise bandwidth `B` is equivalent to a temperature
`T_i` with `P_i = k T_i B` (the definition of equivalent noise temperature of a power in a bandwidth), so
`T_i = P_i / (k B)`. The ratio `dT/T = T_i / T_sys` is the dimensionless quantity coordination criteria are written in;
rftk computes the ratio only. Any threshold applied to it is policy and stays in the caller. Assumption: the
interference is noise-like (its power is what adds), measured at the same reference plane as `T_sys`.

## db-power-sum

Row: `sumPowersDb`. The decibel level of a power is defined as `x_dB = 10 log10(P / P_ref)` (a definition; the reference power is the unit
of the result, 1 mW for dBm and 1 W for dBW). Uncorrelated signals add in power (their cross terms average to
zero), so the level of the sum is `10 log10( sum_i 10^(x_i/10) )` in the unit of the inputs. Computing it as
`m + 10 log10(1 + sum_{i != max} 10^((x_i - m)/10))` with `m` the largest level is algebraically identical and avoids
overflow of `10^(x/10)` for levels above 3000 dB and the loss of the small excess to rounding (`log1p` form). A level
of `-Infinity` is zero power. Assumption: incoherent signals; coherent signals of equal frequency add in amplitude and
are outside the row.

## reed-solomon-block-failure

Rows: `reedSolomonCorrectableSymbols`, `reedSolomonBlockFailureProbability`, `reedSolomonSymbolErrorForBlockFailure`.
Published support (read 2026-12-16): ITU-R Handbook on Satellite Communications (FSS), 3rd edition (2002), Appendix 3.2,
section AP3.2-3.2: an RS code has `k = n - 2t` information symbols out of `n`, minimum distance `d = n - k + 1 = 2t + 1`,
and corrects up to `t` symbol errors; symbol errors are taken as independent and equally likely. The handbook does not
print the block failure sum, so the rows are independently derived.

**Block failure.** With independent symbol errors of probability `p`, the number of errors in a block of `n` symbols
is binomial `(n, p)`. A bounded-distance decoder succeeds exactly when that number is at most `t = floor((n - k)/2)`, so
`P_fail = sum_{j = t+1}^{n} C(n, j) p^j (1 - p)^(n - j)`. Terms are evaluated as
`exp(ln n! - ln j! - ln (n-j)! + j ln p + (n-j) ln(1-p))`. The function increases strictly with `p` on (0, 1), from 0 to 1,
so the inverse exists and is found by bisection on `ln p`. Assumptions: independent equiprobable symbol errors (ideal
interleaving, memoryless channel); bounded-distance decoding; a decoded block with more than `t` errors counts as failed
whether detected or miscorrected.

## cubic-ip3-compression

Rows: `cubicIp3AboveCompressionInputDb`, `cubicIp3AboveCompressionOutputDb`. Memoryless cubic nonlinearity
`y = a1 x - a3 x^3` with `a1, a3 > 0`. Single tone `x = A cos(w t)`: the fundamental output amplitude is
`a1 A - (3/4) a3 A^3`, which relative to the linear `a1 A` is `1 - (3/4)(a3/a1) A^2`. At `c` dB of compression this ratio is
`10^(-c/20)`, so `A_c^2 = (4/3)(a1/a3)(1 - 10^(-c/20))`. Two tones of amplitude `A`: the third-order product at
`2 w1 - w2` has amplitude `(3/4) a3 A^3`, and its extrapolated intersection with the linear output `a1 A` is at
`A_ip3^2 = (4/3) a1/a3`. Hence `A_ip3^2 / A_c^2 = 1 / (1 - 10^(-c/20))` and the input distance is
`20 log10(A_ip3/A_c) = -10 log10(1 - 10^(-c/20))`, which is 9.636 dB for `c = 1`. The output distance adds the
compression: at `A_c` the output is `c` dB below its linear extrapolation, so `OIP3 - OP_c = (IIP3 - IP_c) + c`, 10.636 dB for
`c = 1`. Valid for this model only (no `x^5` term, no memory, no saturation). The common rule of thumb "IP3 is about 10 dB
above P1dB" is this result rounded.

## self-screening-burn-through

Row: `selfScreeningBurnThroughRangeM`. TP 8347 section 4-7 eq. [5] gives the self-screening `J/S` in dB with a range
term `+20 log10(R)` and every other term independent of range. Setting `J/S = J/S_req` and solving gives
`20 log10 R = J/S_req - J/S(1 m)`, so `R = 10^((J/S_req - J/S(R = 1 m))/20)`, the range at which the radar echo has grown
to the required margin over the jammer (section 4-8 defines the burn-through range as that crossover). The required
`J/S` is an input: its value depends on the radar and processing and is policy.

## passive-coupler-split

Rows: `couplerThroughLossDb`, `equalSplitLossDb`. Published support (read 2026-12-16): Steer, Microwave and RF Design III:
Networks, 3rd ed., section 2.4.6 (the scattering matrix of a lossless network is unitary) and section 5.11.1
(the two-way Wilkinson divider, 3 dB per output).

**Coupler.** A lossless, matched, perfectly isolated four-port has `|S21|^2 + |S31|^2 = 1` for the through and coupled
paths (a column of a unitary S matrix has unit norm). With coupling `C` dB, `|S31|^2 = 10^(-C/10)`, so the through loss is
`-10 log10(1 - 10^(-C/10))`; 3 dB coupling gives 3.02 dB. Dissipative loss of a real coupler is separate and added by
the caller.

**Equal split.** A lossless split of power `P` into `N` equal outputs gives `P/N` each, a loss of `10 log10 N` dB. A
lossless, matched, reciprocal three-port does not exist, so for `N > 2` this is a lower bound a practical divider cannot
reach; for the Wilkinson divider with its isolation resistor the ideal matched case has `|S21|^2 = 1/2`.

## rectangular-array-factor

`src/antenna/array-general.ts`: `rectangularArrayPowerPattern`. Published starting point: MIT 6.013 (Staelin) section 10.4.3, equation 10.4.5,
`F = sum_i I_i exp(-j k r_i)`; section 10.4.4, equation 10.4.10 for one line of equal elements.

1. Far field: `r_i = r - rhat . p_i`, so up to the common `exp(-j k r)` the factor is `F = sum_i I_i exp(j k rhat . p_i)`, with
   `rhat = (sin t cos p, sin t sin p, cos t)`.
2. Elements at `p_mn = (m dx, n dy, 0)`, m = 0..Nx-1, n = 0..Ny-1, currents `I_mn = exp(j (m deltax + n deltay))` (equal amplitude,
   progressive phase). The exponent separates, `F = [sum_m exp(j m psix)] [sum_n exp(j n psiy)]`, with `psix = deltax + k dx sin t cos p`
   and `psiy = deltay + k dy sin t sin p`.
3. Each factor is the geometric sum of 10.4.7 to 10.4.10: `|sum_{m=0}^{N-1} exp(j m psi)|^2 = sin^2(N psi / 2) / sin^2(psi / 2)`. Dividing
   by `(Nx Ny)^2` (the value at a main lobe) gives the relative power pattern, the product of two linear-array ratios (10.4.11 per axis).
   The ratio is set to 1 where `sin(psi / 2) = 0` (limit).
4. Independent check: the test sums eq. 10.4.5 over every element with the exact distance `r_i` to an observer at 1e12 wavelengths
   (mpmath, 40 digits), which does not use the far-field approximation of step 1 or the closed form of step 3.

## fm-single-tone-improvement

Eq. (1) of ITU Handbook on Satellite Communications (FSS) 4.1.1.1 gives s/n = (c/n) 3 f_tt^2 B_RF p w / (f2^3 - f1^3) for a test tone of r.m.s. deviation f_tt measured in the baseband band [f1, f2] (the f^2 weighting of the discriminator noise is the origin of the cubes: integral of f^2 from f1 to f2 is (f2^3 - f1^3)/3). For one tone of frequency f_m the output band is [0, f_m], so f2^3 - f1^3 = f_m^3. A sinusoidal tone of peak deviation beta f_m has r.m.s. deviation f_tt = beta f_m / sqrt 2, so f_tt^2 = beta^2 f_m^2 / 2. Carson's rule (eq. (4), with the peak deviation) gives B_RF = 2 (beta f_m + f_m) = 2 (beta + 1) f_m. Then s/n = (c/n) 3 (beta^2 f_m^2 / 2) 2 (beta + 1) f_m / f_m^3 = (c/n) 3 beta^2 (beta + 1) for p = w = 1. The test integrates the discriminator noise density N0 f^2 / C (Hz^2/Hz, one-sided N0, carrier power C) over [0, f_m] numerically, which is a separate route: signal (beta f_m)^2 / 2 divided by N0 f_m^3 / (3 C), with C / N = C / (N0 B_RF).

## apsk-union-bound

AWGN gives each real coordinate of the received point the variance sigma^2 = N0 / 2 (Gallager 6.450 ch. 7). For two points a_j, a_k at distance d the ML decision is the perpendicular bisector, and the noise component along the line joining them is N(0, sigma^2), so the probability that the observation lies beyond the bisector given a_j is Q((d / 2) / sigma) = Q(d / (2 sigma)) (section 8.3 for the binary case). Given symbol j the error event is the union over k != j of these half-plane events (section 8.4.1), so P(e | j) <= sum_{k != j} Q(d_jk / (2 sigma)) by the union bound, and with equiprobable symbols SER <= (1/M) sum_j sum_{k != j} Q(d_jk / (2 sigma)). With unit mean symbol energy sigma^2 = 1 / (2 Es/N0), so d / (2 sigma) = d sqrt(Es / N0 / 2). The test checks the bound against the exact SER, computed independently as (1 / 2 pi) times the integral over the angle of exp(-r(theta)^2 / (2 sigma^2)) around each point, r(theta) the distance to the nearest bisector along the ray (the Voronoi cell is convex and contains the point), averaged over points; that integral is first checked against the closed-form exact SER of QPSK and 16-QAM.

## analyzer-averaging

For noise power x ~ Exp(1) (a Rayleigh envelope squared), Var(x) = 1 and Var(ln x) = polygamma(1, 1) = pi^2 / 6 (DLMF 5.15.1 and 25.6.1), so the variance of a log-averaged measurement exceeds that of a power-averaged one by pi^2 / 6 = 1.645 for the same independent samples (Keysight 5966-4008E p. 20 prints 1.64). Averaging the power of N samples gives a relative standard deviation 1 / sqrt(N); in dB (10 / ln 10) times that, to first order in 1 / sqrt(N), where the mean of N exponentials is Gamma(N, 1/N) and the exact dB standard deviation is (10 / ln 10) sqrt(polygamma(1, N)), larger by about 1 / (4 N). The preamplifier displayed noise is kT0 B times the Friis system noise factor F_pre + (F_SA - 1) / G_pre (existing `cascadeNoiseFigureDb`) plus the detector bias (existing `detectorNoiseBiasDb`); AN 150 p. 78 approximates this in two limiting regimes. Named tests: `test/analyzer-averaging-an1.test.ts`.

## x-db-bandwidth

ITU-R SM.328-12 1.8 defines the x dB bandwidth as the width of a band such that beyond its lower and upper limits any discrete component or continuous spectral power density is at least x dB below the 0 dB reference level. The Recommendation does not say how a sampled trace is evaluated. rftk uses the trace model of `traceOccupiedBandwidthHz` (a uniform power density in each cell): the smallest band of whole cells beyond which no cell is above reference - x, so the band runs from the lower edge of the lowest to the upper edge of the highest cell above the threshold and a spectrum with several peaks is measured outermost to outermost. Because the definition says "beyond its limits", the limits are the outermost components above the threshold, not the first crossing. A cell exactly x dB below the reference is outside ("at least x dB lower"). The reference level (x dBsd, x dBc, x dBpp) is a caller choice. Named tests: `test/x-db-bandwidth-an1.test.ts`.

## am-dsb-sc-powers

For s(t) = (A + m(t)) cos(2 pi fc t) with a zero-mean message and fc far above its bandwidth, the mean of s^2 is (A^2 + <m^2>) / 2 (the cross term 2 A m cos^2 averages to zero) and the carrier and sidebands are orthogonal, so the powers add; across a load R the mean power is divided by R (Stanford EE 179 lecture 6 p. 20). The tone m = mu A cos wm t has two sidebands of amplitude mu A / 2 each, 20 log10(mu / 2) relative to the carrier. The envelope is |A + m(t)|, so the peak envelope power is (A + m_max)^2 / (2 R) while A + m >= 0, and for DSB-SC the envelope is |m(t)| with mean power <m^2> / (2 R) and PEP max|m|^2 / (2 R). The sampled-waveform reference averages s^2 over whole periods. Named tests: `test/analog-am-an1.test.ts`.

## analog-demodulator-output-snr

Supporting derivation for the published relations of Mesiya chapter 7 and Couch 7-37 (the rows cite the publication; this section shows the factor-of-2 bookkeeping). Convention: gamma = P_r / (N0 W), P_r the received modulated power including any carrier, N0 the one-sided noise density (two-sided N0 / 2), W the one-sided message bandwidth. A product detector multiplies by 2 cos(2 pi fc t) and low-passes.

DSB-SC. s = A m cos(2 pi fc t) with <m^2> = Ps. P_r = A^2 Ps / 2. Predetection band fc +- W is 2W wide, so the noise power there is (N0 / 2)(4W) = 2 N0 W. Write the noise as n_c cos - n_s sin with <n_c^2> = 2 N0 W. The detector output is A m + n_c: signal A^2 Ps, noise 2 N0 W. Equivalently, multiplying by 2 cos shifts the band-pass PSD down and up and adds the two images, so the output PSD is N0 / 2 + N0 / 2 = N0 over |f| < W, integral 2 N0 W. S/N = A^2 Ps / (2 N0 W) = P_r / (N0 W) = gamma. Each channel gets N0 / 2 from both sidebands, so the 2 in the noise cancels the 1/2 in P_r.

SSB (upper). s = (A/2)(m cos - m^ sin), P_r = <s^2> = (A^2 / 4)(Ps / 2 + Ps / 2) = A^2 Ps / 4, because the Hilbert transform preserves power and the cos and sin terms are uncorrelated. The band fc to fc + W holds noise (N0 / 2)(2W) = N0 W. The output is (A / 2) m + n_c with the 2 cos product detector: signal A^2 Ps / 4, and the output PSD is N0 / 2 from the single image on each side of f = 0, so N0 W after integration over |f| < W. S/N = A^2 Ps / (4 N0 W) = P_r / (N0 W) = gamma.

AM. s = A (1 + m_n) cos(2 pi fc t) with <m_n> = 0. P_r = (A^2 + A^2 <m_n^2>) / 2. The detector output after DC removal is A m_n + n_c: signal A^2 <m_n^2>, noise 2 N0 W as for DSB-SC. S/N = A^2 <m_n^2> / (2 N0 W) = [<m_n^2> / (1 + <m_n^2>)] P_r / (N0 W) = eta gamma, eta = amPowerEfficiency (tone: mu^2 / (2 + mu^2)). With mean-square message 0.08 (mu = 0.4): eta = 0.08 / 1.08 = 2/27 = 0.0741, -11.303 dB, matching Couch 7-37.

Limits. Ideal filters, white Gaussian noise, ideal phase lock. Envelope detection matches coherent detection only when the carrier amplitude is much larger than the noise envelope (above threshold); below it the output S/N falls faster than linearly (threshold effect, not modelled). Converting an RF S/N measured in bandwidth B_RF: multiply by B_RF / W. The reference script `validation/reference/analog-snr-an1.py` does not use these results: it builds the waveforms, filters them and integrates the demodulated noise PSD numerically.
## tdoa-fdoa-forward-model

Rows: `emitterRangeM`, `rangeDifferenceM`, `tdoaS`, `emitterRangeRateMPerS`, `rangeRateDifferenceMPerS`, `fdoaHz`. Published
starting point: NAWCWD TP 8347 p. 5-8.6 describes the time-difference-of-arrival method as measuring the difference in
arrival time of one pulse at spatially separate receivers, the emitter lying on a hyperbola of constant `T2 - T1`; the
one-way Doppler relation `f_D = -(f0 / c) dR/dt` is the relation `dopplerShiftHz` already implements. The library
holds no source that prints the TDOA and FDOA equations of the geolocation literature (Ho and Chan, Torrieri, Stein),
so the formulas below are derived here.

Assumptions: straight-line signal path at the reception instant (no light-time iteration, atmosphere or relativistic
terms), a common inertial frame, a carrier received without offset. A receiver `k` at `p_k` with velocity `v_k` and an
emitter at `p_e` with velocity `v_e` have range `R_k(t) = |p_e(t) - p_k(t)|` with `p(t) = p0 + v t` over the instant of
interest. The range difference is `R1 - R2` and `TDOA = (R1 - R2) / c`, so a constant TDOA is a constant range
difference, the hyperboloid with foci at the receivers: for foci at `(-c, 0, 0)` and `(c, 0, 0)` and
`x^2 / a^2 - (y^2 + z^2) / b^2 = 1` with `b^2 = c^2 - a^2`, `R1 - R2 = 2a` on the branch `x > 0` (the definition of the
hyperbola). Differentiating the range, `dR_k/dt = (p_e - p_k) . (v_e - v_k) / R_k`, positive when the pair separates.
`FDOA = f_D1 - f_D2 = -(f0 / c)(dR1/dt - dR2/dt)`. The sign conventions are choices stated in the module header
(receiver 1 minus receiver 2; positive range rate separating).

Independent checks: points on the hyperboloid (closed form `R1 - R2 = 2a`); positions on the baseline extension and on
the bisector plane; hand velocities (approach, tangential, common-velocity cancellation, receiver swap); and a 40-digit
numerical derivative of `|p_e(t) - p_k(t)|` (mpmath) for 30 LEO and airborne geometries in
`validation/reference/tdoa-fdoa.py`, which does not use the analytic derivative.

## relayed-tdoa-fdoa

Rows: `relayedPathLengthM`, `relayedPathRateMPerS`, `relayedTdoaS`, `relayedFdoaHz`. Extends tdoa-fdoa-forward-model. The
library holds no source that prints the two-relay equations (Ho and Chan, IEEE Trans. AES 1997, treats relayed TDOA and
FDOA geolocation but was not read for this entry), so they are derived here.

Assumptions: the signal travels emitter to relay `k` and on to one station along straight legs at the instant of
reception; a common inertial frame; both relays translate the carrier by the same amount, so the offset itself cancels in the
difference, but the Doppler shift on each leg still scales with the carrier frequency on that leg. The path through relay `k` is `L_k = |p_e - p_k| + |p_k - p_s|`. `TDOA = (L_1 - L_2) / c` (relay 1 is the
primary, relay 2 the adjacent). Differentiating, `dL_k/dt = (p_e - p_k).(v_e - v_k)/|p_e - p_k| + (p_k - p_s).(v_k - v_s)/|p_k - p_s|`
(positive when the path lengthens). Split the path into the uplink leg `U_k = |p_e - p_k|` and the downlink leg
`D_k = |p_k - p_s|`. The emitter radiates at `f_up`; relay `k` receives `f_up (1 - U_k'/c)` (prime: time derivative), translates it by the fixed
offset `T` and retransmits `f_up (1 - U_k'/c) + T`; the station receives `[f_up (1 - U_k'/c) + T](1 - D_k'/c)`. To first order
in `v/c`, with `f_dn = f_up + T`, that is `f_dn - [f_up U_k' + f_dn D_k'] / c`. The difference between relays 1 and 2 cancels
`f_dn` and gives `FDOA = -(1/c)[f_up (dU_1/dt - dU_2/dt) + f_dn (dD_1/dt - dD_2/dt)]`, the sign of `fdoaHz`. For
`f_up = f_dn = f0` this is `-(f0 / c)(dL_1/dt - dL_2/dt)`, the earlier single-carrier form. A single carrier on both legs
is wrong for a frequency-translating transponder: in C band (6 GHz up, 3.775 GHz down) it overstates the result by about
22 percent in the reference geometry (-84.19 Hz against -69.17 Hz).

Independent checks: 3-4-5 hand geometry (paths 10 and 26 Mm); the limit in which both relays are equally far from the
station, where the station legs cancel and the result is the single-hop `tdoaS`; FDOA against minus f0 times a central
difference of the relayed TDOA over time (a regression check against the relayed TDOA, equal frequencies only); and 40-digit
paths with a numerical derivative (mpmath) for each leg separately, with independent uplink and downlink frequencies and a
C-band geostationary case (6 GHz up, 3.775 GHz down, metre-per-second relay drifts), in
`validation/reference/tdoa-fdoa-relayed.py`, which does not use the analytic derivative.

## lossy-line-abcd

Row: `lossyLineAbcd`. Steer, Microwave and RF Design II: Transmission Lines, section 2.5.3, prints only the input impedance of
a lossy line, `Zin = Z0 (ZL + Z0 tanh(gl)) / (Z0 + ZL tanh(gl))`, so the chain matrix is derived here.

Telegrapher's solution on a uniform line with propagation constant `g = alpha + j beta` and characteristic impedance `Z0`:
`V(x) = V+ e^(-gx) + V- e^(gx)`, `I(x) = (V+ e^(-gx) - V- e^(gx)) / Z0`. At `x = 0`: `V1 = V+ + V-`, `I1 = (V+ - V-) / Z0`,
so `V+ = (V1 + Z0 I1) / 2` and `V- = (V1 - Z0 I1) / 2`. At `x = l` (current positive into the line at port 1 and out of
it at port 2, so `[V1; I1] = [[A, B], [C, D]] [V2; I2]` with `I2 = I(l)` and `V2 = V(l)`):
`V2 = V+ e^(-gl) + V- e^(gl) = V1 cosh(gl) - Z0 I1 sinh(gl)` and `I2 = (V+ e^(-gl) - V- e^(gl)) / Z0 = I1 cosh(gl) - (V1 / Z0) sinh(gl)`.
Solving for `(V1, I1)` in terms of `(V2, I2)` (the determinant `cosh^2 - sinh^2 = 1`):
`V1 = V2 cosh(gl) + Z0 I2 sinh(gl)`, `I1 = (V2 / Z0) sinh(gl) + I2 cosh(gl)`, that is
`A = D = cosh(gl)`, `B = Z0 sinh(gl)`, `C = sinh(gl) / Z0`, and `AD - BC = 1` (reciprocal). Terminating in `ZL` gives
`Zin = (A ZL + B) / (C ZL + D) = Z0 (ZL + Z0 tanh(gl)) / (Z0 + ZL tanh(gl))`, which is Steer's equation and the check of the
derivation. With `g l = x + j y` the complex functions expand as `cosh(x + jy) = cosh x cos y + j sinh x sin y` and
`sinh(x + jy) = sinh x cos y + j cosh x sin y`.

Assumption: `Z0` is real. For a line with series `R`, `L` and shunt `C` (`G = 0`), `g = j w sqrt(LC) sqrt(1 + R / (j w L))`,
`Z0 = (R + j w L) / g`. To first order in `alpha / beta` (low loss), `Z0 = Z0_lossless (1 - j alpha / beta)`, so treating `Z0`
as real drops a relative imaginary part of about `alpha / beta` (equal to `1 / (2 Q)` for a line of quality factor `Q = beta / 2 alpha`).
The error in `Zin` is of the same order, at most about `alpha / beta` relative. At the validated range (`alpha l` up to
2 Np over `beta l` up to 9 rad) a line with `alpha / beta` of 0.1 or more is outside the low-loss assumption; callers
needing it supply a complex `Z0` (unsupported). Independent checks: lossless eighth-, quarter- and half-wave hand values,
a matched termination, the shorted line `Z0 tanh(gl)`, the reciprocity identity and a multi-bounce quarter-wave transformer,
all in `test/lossy-line-abcd.test.ts` and not computed by rftk.

## analog-prototypes-pf1

Rows: the Chebyshev type II, Bessel and elliptic low-pass exports (`chebyshevII*`, `bessel*`, `elliptic*`). All three are lossless prototypes with all poles in the left half plane; frequencies are scaled by a corner (or stop-band edge) in hertz, and group delay is the radian-frequency delay divided by 2 pi times that corner.

Chebyshev type II. Start from the Chebyshev I magnitude with the frequency inverted: |H|^2 = eps^2 T_n(1/w)^2 / (1 + eps^2 T_n(1/w)^2), w = f / f_stop, with eps = 1 / sqrt(10^(Rs/10) - 1) so that |H|^2 = 1 / 10^(Rs/10) at w = 1 (T_n(1) = 1). Zeros: T_n(1/w) = 0 at 1/w = cos((2i - 1) pi / 2n), i = 1..n (a zero at infinity is removed for odd n). Poles: the Butterworth-type circle poles of the Chebyshev I function warped by sinh and cosh of mu = asinh(1/eps) / n, then inverted (p -> 1/p). The gain is fixed so that H(0) = 1. ADI Basic Linear Design ch. 8 (Eq. 8-45) prints the lobe magnitude as eps^2 / (1 - eps) which cannot be reconciled with this definition, so it is not used; the stop-band lobe peaks are instead eps^2 / (1 + eps^2) from the closed form, tested at 1/w = cos(k pi / n).

Bessel. H(s) = theta_n(0) / theta_n(s), theta_n the reverse Bessel polynomial theta_n(s) = sum a_k s^k with a_k = (2n - k)! / (2^(n-k) k! (n - k)!). The delay normalisation is the polynomial as printed (unit low-frequency group delay, so the corner is 1 / delay in rad/s); the phase normalisation divides the poles by a_0^(1/n) (the phase asymptote of the high-order limit, SciPy norm="phase"); the magnitude normalisation scales the poles so that |H| = 1 / sqrt 2 at the corner (bisection). Poles are the roots of theta_n, found by Aberth iteration. Hand checks: n = 2, theta_2 = s^2 + 3 s + 3, so |H(j)|^2 = 9 / ((3 - 1)^2 + 9) = 9 / 13 (amplitude 3 / sqrt 13) at 1 rad/s in the delay normalisation; maximal flatness means the phase is -w + O(w^(2n + 1)).

Elliptic (Cauer). |H|^2 = 1 / (1 + eps^2 R_n(w, L)^2) with R_n the elliptic rational function, eps^2 = 10^(Rp/10) - 1, and discrimination factor k1^2 = eps^2 / (10^(Rs/10) - 1). The selectivity m = k^2 follows from the degree equation n K'(m) / K(m) = K'(k1^2) / K(k1^2) (K the complete elliptic integral of the first kind, K'(m) = K(1 - m)); the stop-band edge is 1 / sqrt(m). Zeros and poles come from the Jacobi functions at u_i = (2i - 1) K(m) / n (Orfanidis, Lecture Notes on Elliptic Filter Design). DC gain is 1 for odd n and 10^(-Rp/20) for even n. The implementation uses the AGM for the Jacobi functions and the nome series for the degree equation; the test solves the degree equation separately with mpmath at 40 digits by bisection. Properties tested independently of the construction: -Rp exactly at the corner and within [-Rp, 0] dB below it, -Rs exactly at the stop-band edge, every stop-band lobe at or below -Rs and the highest reaching it (equiripple), transmission zeros equal to SciPy's. SciPy's `_ellipdeg` docstring prints the degree-equation ratios inverted relative to its code; the code (and this derivation) are consistent.

Named tests: `test/analog-prototypes-pf1.test.ts`; reference `validation/reference/analog-prototypes-pf1.py` (scipy.signal.cheby2, bessel, ellip with analog zpk and freqs_zpk).

## two-port-s-abcd

Convention (Qucs Technical Papers section 15.1.3, figure 15.1, equation 15.14): both port currents point into the two-port and `[V1; I1] = [[A, B], [C, D]] [V2; -I2]`. With the same real reference impedance `z0` at both ports the waves are `a = (V + z0 I) / (2 sqrt(z0))` and `b = (V - z0 I) / (2 sqrt(z0))`, `b = S a`. Hence `V = sqrt(z0)(a + b)` and `I = (a - b) / sqrt(z0)`.

Drive port 1 only (`a2 = 0`): `V1 = sqrt(z0)(1 + S11) a1`, `I1 = (1 - S11) a1 / sqrt(z0)`, `V2 = sqrt(z0) S21 a1`, `-I2 = S21 a1 / sqrt(z0)`. Drive port 2 only: `V1 = sqrt(z0) S12 a2`, `I1 = -S12 a2 / sqrt(z0)`, `V2 = sqrt(z0)(1 + S22) a2`, `-I2 = -(1 - S22) a2 / sqrt(z0)`. Solving `[V1; I1] = M [V2; -I2]` for the two states gives the entries in the doc comment of `sToAbcd`, all divided by `2 S21`; they are singular at `S21 = 0`, which is why the function throws below a caller-set magnitude. The inverse relations use `Dn = A + B/z0 + C z0 + D`. The test reference does not use these closed forms; it builds `M` from the two driven states numerically and solves for the matrix.

Assumptions: linear, time-invariant, single frequency; equal real reference impedances (complex references need power waves and are not implemented).

## s-matrix-measures

For a network with incident waves `a` and reflected waves `b = S a` (equal real reference impedances), the net power into the network is `(|a|^2 - |b|^2) / 2 = a^H (I - S^H S) a / 2`. The network is passive when this is non-negative for every `a`, i.e. when the largest eigenvalue of `S^H S` (the squared largest singular value of `S`) is at most 1. It is lossless when `S^H S = I` (every singular value 1). Reciprocity of a linear network without non-reciprocal media gives `S = S^T`. These are residual measures: `max|S - S^T|`, `sigma_max(S)` and `max|S^H S - I|`; they are zero (reciprocal), at most 1 (passive) and zero (lossless) only for the corresponding device classes. A series resistor between matched ports (`S = [[R/(R+2z0), 2z0/(R+2z0)], [2z0/(R+2z0), R/(R+2z0)]]`) is passive and reciprocal with `sigma_max = 1` (the even mode is fully reflected) and is not unitary. `sigma_max` is computed by Jacobi diagonalisation of the real symmetric embedding `[[P, -Q], [Q, P]]` of `S^H S = P + jQ`, whose eigenvalues are those of `S^H S` each twice.

## stretched-string-upper-hull

Published starting point: ITU-R P.526-16 section 4.4, equation 44. Viewed from string point s, profile sample i > s has the elevation `e_i = (h_i - h_s) / d_si - d_si / (2 a_e)` (d_si = d_i - d_s), and the next string point is the sample with the highest e_i, from the transmitter to the receiver.

Define `H_i = h_i - d_i^2 / (2 a_e)`. Then `(H_i - H_s) / d_si = (h_i - h_s) / d_si - (d_i + d_s) / (2 a_e) = e_i - d_s / a_e`, because `d_i^2 - d_s^2 = d_si (d_i + d_s)` and `d_i + d_s = d_si + 2 d_s`. The offset `d_s / a_e` does not depend on i, so the sample with the highest e_i from s is the sample with the steepest slope of H from s (a tie in e_i is a tie in the slope). Repeating that choice from the transmitter to the receiver is the gift-wrapping construction of the upper convex hull of the points (d_i, H_i), and the string points are its vertices. The hull is built in one pass (monotone chain) in `stretchedStringPointsP526`.

Ties (implementation policy, not printed). When two samples have exactly the same highest e_i from s they are collinear with s in (d, H). The search takes the nearest; from that sample the farther one again has the highest slope, so every collinear contact becomes a string point. The one-pass hull reproduces this by removing a vertex only when it lies strictly below the chord of its neighbours (cross product > 0) and keeping it when the cross product is exactly 0. Ties are decided in double precision, so collinearity is detected only when the arithmetic is exact for the inputs.

Independent check: `validation/reference/p526-stretched-string.py` evaluates equation 44 sample by sample in exact rational arithmetic with the nearest-maximum rule and no hull; named test `string points of 55 profiles equal the exact evaluation of equation 44` in `test/diffraction-string.test.ts`.

## bandstop-lc-response

Published starting point: Chatterjee, Electrical Circuit Analysis and Network Theory (AICTE, 2022), section 8.4.1: the mapping Omega = BW w / (w^2 - w0^2) and the element recipe (an inductor becomes a parallel LC, a capacitor a series LC, then impedance scaling). Under that substitution each prototype element keeps its impedance at the mapped frequency, so a doubly terminated lossless ladder has the transfer of its prototype at Omega. For the Butterworth prototype with equal terminations the power transmission is `1 / (1 + Omega^(2n))`, Omega = |BW w / (w^2 - w0^2)|, which is 1/2 at Omega = 1, i.e. at `f = (+/-B + sqrt(B^2 + 4 f0^2)) / 2` with `w0 = 2 pi f0`, `BW = 2 pi B`.

Response of the ladder: the ABCD matrices multiply (series branch `[[1, z], [0, 1]]`, shunt branch `[[1, 0], [y, 1]]`); between equal real terminations `Z0`, `|S21|^2 = |2 / (A + B/Z0 + C Z0 + D)|^2` (the same relation as in two-port-s-abcd). A parallel LC has `z = 1 / (j (w C - 1 / (w L)))`, a series LC has `y = 1 / (j (w L - 1 / (w C)))`.

Independent check: `validation/reference/lc-bandstop.py` multiplies the same matrices with 40-digit complex arithmetic from the section 8.4.1 element values, and separately evaluates `1 / (1 + Omega^(2n))`; the two agree to better than 1e-20 relative at every tested frequency before the tests use them. Named tests: `test/lc-bandstop.test.ts`.

Assumptions: lossless elements, equal real terminations, a Butterworth prototype for the closed form (the ABCD chain holds for any prototype).

## bandstop-response

Published starting point: Chatterjee, Electrical Circuit Analysis and Network Theory (AICTE, 2022), section 8.4.1, printed pp. 292-293: the low-pass to band-stop mapping `Omega = BW w / (w^2 - w0^2)`, in the s domain `S = (v - u) s / (s^2 + u v)` for the angular edges `u` and `v` (SciPy `lp2bs_zpk` Notes give the same substitution with `w0^2 = u v`, `BW = v - u`).

Derived equivalence (not printed). On the imaginary axis `s = j w`, `S = j B w / (w0^2 - w^2)`, so `|S| = B w / |w0^2 - w^2|` and, for a prototype with real coefficients, `|H(S)|` depends on `S` only through `|S|` for an all-pole or all-imaginary-zero prototype (a polynomial in `S` with `S` purely imaginary has `|P(jOmega)| = |P(-jOmega)|`). The band-stop magnitude response is therefore the prototype magnitude at `Omega = B f / |f0^2 - f^2|` with `f0 = sqrt(f1 f2)` and `B = f2 - f1`. `Omega = 1` at the two edges (`f1 f2 = f0^2`, `f2 - f1 = B`), 0 at DC and at infinity, and infinite at `f0`. The prototype normalisation is preserved, so the edges are the prototype's unit frequency: -3.0103 dB for Butterworth, the ripple edges for Chebyshev I and elliptic, the stop-band edges (attenuation `Rs`) for Chebyshev II, the unit frequency of the chosen normalisation for Bessel.

Limits at the exact centre (`Omega -> Infinity`): all-pole prototypes (Butterworth, Chebyshev I, Bessel) go to 0. Chebyshev II uses `x = 1 / Omega`, `T_n(0)^2 = 1` for even order and 0 for odd: `|H|^2 = eps^2 / (1 + eps^2) = 10^(-Rs/10)` for even order and 0 for odd order. The even-order elliptic prototype has `4 Z = 2 P` (finite zeros `n/2`, poles `n`), so its power tends to `gain^2`, which is nonzero; odd order tends to 0.

Independent check: `validation/reference/bandstop-response.py` evaluates each family at 60 digits from its definition (Chebyshev polynomials by the three-term recurrence, the elliptic design from the degree equation with mpmath Jacobi functions and asserted edge identities, the Bessel polynomial from its coefficients, and the ABCD chain of the Example 8.6 ladder); it agrees with SciPy `lp2bs_zpk` designs to 1e-13 or better (`--scipy`). Published evidence: the printed coefficients of SciPy 1.15.3 `test_ba_output` for Chebyshev I, Chebyshev II and elliptic, and the gsignal `besself` example, are evaluated beside the exact design.

Assumptions: lossless, magnitude only, real positive `f0`, `B`; no phase or group delay.

## bandstop-response-conditioning

Where it bites. The published numerator and denominator arrays of the Chebyshev II band-stop (SciPy 1.15.3 `TestCheby2.test_ba_output`, `cheby2(5, 20, [2010, 2100], 'stop', analog=True)`) have coefficients between 1 and 1.3e33, printed to 16 significant digits. At the stop-band edges the response is a small difference of large terms. Evaluated at 60 digits the printed arrays give power 0.0099999968 at 2010 rad/s and 0.0100000028 at 2100 rad/s, where the definition gives exactly `10^(-20/10) = 0.01`: errors of 3.2e-9 and 2.8e-9 absolute (3e-7 relative). Other points: 7.5e-11 absolute at 1900 (value near 1), 8.0e-10 at 2030 (value 5.8e-4, relative 1.4e-6). The cause is the coefficient rounding, observed: perturbing every printed coefficient by a random relative 1e-16 changes the edge power by up to 4.1e-9 (a sensitivity of about 4e7; `validation/reference/bandstop-conditioning.py`), and a double-precision `polyval` of the same arrays gives 0.00999999515 at 2010 (error 4.8e-9), no better. The last numerator and denominator coefficients printed (1.339913493808585e33 and 1.339913493808590e33) also differ by 4e-15 relative although the DC gain is exactly 1. The elliptic arrays lose 5.7e-11 at the pass-band edge (201 rad/s) and Chebyshev I 1.7e-12; Butterworth (not a printed array) and Bessel are not affected.

What the implementation does. rftk never evaluates the polynomial. `chebyshevIIBandstopPowerRatio` uses the closed form `eps^2 T_n(x)^2 / (1 + eps^2 T_n(x)^2)` with `T_n(x) = cos(n acos x)` for `x <= 1` and `cosh(n acosh x)` beyond, `x = |f0^2 - f^2| / (B f)`; at the stop-band edge `x = 1` and the value is `eps^2 / (1 + eps^2)`, exactly `10^(-Rs/10)`. The test holds rftk to the exact design (and to the published edge identity) at rel 1e-10, unchanged, at every point including the edges.

What the tests do about it. The printed-coefficient test compares rftk with the printed arrays only to within the recorded `published_abs_diff` of each point (the sensitivity of the arrays themselves), and says so in its name; no tolerance of the standard row is widened. No case failed the standard tolerance against the exact design. A caller who builds the filter from rounded coefficients inherits this error; rftk's closed forms do not.

## dish-main-lobe-edge

Published starting point: ITU-R S.672-4 Annex 1 recommends 1, eq. (1): the main lobe `G(psi) = Gm - 3 (psi / psi_b)^2` dBi with `psi_b` one half of the 3 dB beamwidth, so with the full beamwidth `bw`, `G = Gm - 12 (psi / bw)^2` (the form of `dishMainLobeGainDbi`).

Derived inverse (not printed). Setting `G(psi) = G1` and solving for `psi >= 0` gives `psi = bw sqrt((Gm - G1) / 12)`. It is real only for `Gm >= G1`, 0 when equal; for `Gm < G1` the parabola never reaches the plateau and there is no edge. The result is where the parabolic main lobe meets a sidelobe level `G1`; which `G1` to use (the first sidelobe level, an envelope) and any minimum drop are the caller's choice.

Independent check: `validation/reference/antenna-pointing-erf.py` solves the printed equation (1) for `G = G1` by mpmath `findroot` at 50 digits, not by the closed form. Named tests: `test/antenna-pointing-erf.test.ts`.

Assumptions: the main-lobe parabola is the model; no claim is made about the true pattern beyond it.

## phased-array-scanned-beamwidth

Starting point (the array factor of the in-repo `arrayFactor` row, Staelin 6.013 section 10.4; no equation number is claimed for the scanned-beamwidth result itself): the array factor of N equal-amplitude elements is `sin^2(N psi / 2) / (N^2 sin^2(psi / 2))`, `psi = delta + k a cos(theta)`, steered so the main beam is at `cos(theta0) = -delta / (k a)`. With `theta` measured from the array axis, `u = cos(theta)` is the only variable: the pattern is a fixed function of `u - u0`, so its half-power width `Delta u` is independent of the steering.

Derived (not printed). Broadside is `u0 = 0` (theta0 = 90 deg), and a beam scanned `s` from broadside has `u0 = sin(s)`. Since `d(u) = -sin(theta) d(theta)` and `sin(theta0) = cos(s)`, a fixed `Delta u` corresponds to `Delta theta = Delta u / cos(s)` to first order in `Delta u`. The broadside width is `Delta theta_0 = Delta u`, so `bw(s) = bw_0 / cos(s)`. Second-order terms of order `bw tan(s)` (in radians) are neglected, so the formula is a small-beamwidth approximation. The 1 / cos law is also the usual statement for a planar array (beam broadening with scan); those textbooks (Mailloux, Phased Array Antenna Handbook, scan chapter; Hansen) were not read here, and the evidence does not depend on them.

Independent check: `validation/reference/antenna-pointing-erf.py` sums the N phasors at 50 digits, root-finds both half-power points of the steered array factor and reports the width. For N = 100 (a = 0.5 lambda, broadside 1.0152 deg) the closed form is within 0.01 percent at 20 deg, 0.009 percent at 45 deg and 0.05 percent at 60 deg; for N = 400 within 0.005 percent at 60 deg.

Assumptions: the array factor dominates (no element-pattern narrowing), small beamwidth, scan below 90 deg.

## angular-separation

Definition: two directions given by azimuth and elevation are the unit vectors `a = (cos el cos az, cos el sin az, sin el)`; the angle between them is `angle = atan2(|a x b|, a . b)`, because `|a x b| = sin(angle)` and `a . b = cos(angle)` for unit vectors (Lagrange's identity). With `d = az2 - az1`: `a . b = sin el1 sin el2 + cos el1 cos el2 cos d` and `|a x b|^2 = (cos el2 sin d)^2 + (cos el1 sin el2 - sin el1 cos el2 cos d)^2`. Only the azimuth difference appears, so the azimuth origin, wrap and sense cancel. The atan2 form is exact in both limits where `acos(dot)` loses digits (small angles and near antipodes).

Independent check: `validation/reference/antenna-pointing-erf.py` builds the vectors at 50 digits and evaluates both `acos(a . b)` and `atan2(|a x b|, a . b)`, asserting they agree. Named tests: `test/antenna-pointing-erf.test.ts`.

## erf-normal-cdf

`erf` is DLMF 7.2.1. The standard normal CDF is `Phi(z) = (1 + erf(z / sqrt 2)) / 2` (definition of the normal distribution with the integral substituted `t = x / sqrt 2`), and `erf(-w) = -erf(w)`, `erf = 1 - erfc` (DLMF 7.2.2) give `Phi(z) = erfc(-z / sqrt 2) / 2`, which is used so the lower tail keeps its relative accuracy. Independent check: mpmath `erf` at 50 digits.

## wire-resonance-and-series-rlc

Dipole. A centre-fed wire resonates when its total length is a fraction `k` of the free-space half wavelength: `L = k lambda / 2 = k c / (2 f0)`, so `f0 = k c / (2 L)`. `k` absorbs the end effect and is supplied by the caller: `k = 1` is the free-space half wavelength, which is not resonant for a real wire (Balanis section 4.6 gives about 73 + j42.5 ohm at `L = lambda/2`), and about 0.95 is the thin-wire value of the ARRL rule. The ARRL rule `L(ft) = 468 / f(MHz)` is this with `k = 468 / 491.8`, where `c / 2 = 491.8 ft MHz`; the test case with `k = 0.9517` therefore restates the rule (analytical consistency), it is not an independent measurement of `k`.

Series circuit. `Z = R + j (w L - 1 / (w C))`. With `w0 = 1 / sqrt(L C)` and `Q = w0 L / R`, `L = Q R / w0` and `1 / C = w0^2 L`, so `w L - 1 / (w C) = w0 L (w / w0 - w0 / w) = R Q (f / f0 - f0 / f)`. This is exact for the lumped circuit; the independent check builds `L` and `C` from `R`, `f0` and `Q` and evaluates the complex sum (`validation/reference/gap-small-a.py`). At `f / f0 - f0 / f = +-1 / Q` the reactance is `+-R`, the half-power points.

## line-loss-two-point-split

Conductor loss scales with the surface resistance, `Rs = sqrt(pi f mu0 / sigma)`, so as `sqrt(f)`; dielectric loss `G Z0 / 2` with `G = w C tan(delta)` scales as `f` for a constant loss tangent (see coax-attenuation). With `L(f) = a sqrt(f) + b f`, two points give `L1 / f1 = a / sqrt(f1) + b` and `L2 / f2 = a / sqrt(f2) + b`: a straight line in `1 / sqrt(f)`, so `a = (L1 / f1 - L2 / f2) / (1 / sqrt(f1) - 1 / sqrt(f2))` and `b = L1 / f1 - a / sqrt(f1)`. The function returns `a sqrt(f1)` and `L1 - a sqrt(f1)` at the first frequency, the input form of `scaleLineLossDb`. A negative term means the two points are not consistent with the model and is rejected. The independent check evaluates the full RLGC coax model in mpmath at three frequencies and recovers the split and the third-frequency sum.

## multi-carrier-im3

Row: `im3ProductsDbm`. Published starting point: Keysight Application Note 150 (5952-0292), chapter 6, pp. 89-91: a third-order product falls 3 dB per 1 dB of fundamental level (2:1 in the product's own slope with respect to the two tones that make it), TOI = fundamental level - distortion/2. The text there is for two equal tones.

Derivation (not printed for unequal tones). Take a memoryless cubic `y = x + c3 x^3` and `x = sum_k a_k cos(w_k t)`. The cubic term contains `c3 x^3`, and the product of three cosines `cos(w_i t) cos(w_i t) cos(w_j t)` expands, by `cos A cos B = (cos(A-B) + cos(A+B))/2` applied twice, to a term `(1/4) cos((2 w_i - w_j) t)`. The multiplicity of the ordered triple (i, i, j) in the cube is 3, so the component at `2 w_i - w_j` has amplitude `(3/4) |c3| a_i^2 a_j`. In dB the level is `20 log10(a_i^2 a_j) + const = 2 P_i + P_j + const`. Setting all tones to the reference level `P_eq` with product level `P_eq - C/IM3` fixes the constant: `P_im = (P_eq - C/IM3) + 2 (P_i - P_eq) + (P_j - P_eq)`. The product occupies the convolution of two copies of carrier i with one of carrier j, width `2 B_i + B_j`, centred at `2 f_i - f_j`.

Independent check: `validation/benchmarks/gap-small-closed-forms.py` drives a cubic with three tones of different amplitude on integer FFT bins and reads the product amplitudes from NumPy's FFT; they agree with the law to better than 1e-9 dB (the cubic has no higher order, so the law is exact for it). Named tests: `test/gap-small-closed-forms.test.ts`.

Assumptions: small-signal cubic region (the carrier levels are the drive-referred levels; compression of the output carriers, fifth-order terms and AM/PM are not in the law), the reference condition `P_eq`, `C/IM3` measured or computed for equal tones, narrow carriers (the width rule is the support of the convolution, not a spectral shape). Products 2 f_i - f_j + f_k of three different tones and 2 f_i + f_j - ... fifth-order products are not generated.

## implied-series-cn

Row: `impliedSeriesCarrierToNoiseDb`. Published starting point: the reciprocal sum behind `combineCarrierToNoiseDb`, `1/(C/N)_total = sum 1/(C/N)_k` for independent noise sources in series (Maral and Bousquet, overall C/N0 of an uplink and downlink; this row's own evidence does not rely on that book).

Derivation. With ratios as linear numbers, `1/T = 1/K + 1/N` gives `1/N = 1/T - 1/K`, so `N = 1 / (1/T - 1/K)`, and in dB `N_dB = -10 log10(10^(-T_dB/10) - 10^(-K_dB/10))`. It is positive only when `1/T > 1/K`, that is `T < K`; `T = K` gives `1/N = 0`, `N = +Infinity`; `T > K` has no non-negative solution. Rewriting as `N_dB = T_dB - 10 log10(1 - 10^((T_dB - K_dB)/10))` and evaluating the bracket with `expm1` keeps the result accurate when T and K are close.

Independent check: `validation/benchmarks/gap-small-closed-forms.py` evaluates the first form with 40-digit mpmath. Named tests: `test/gap-small-closed-forms.test.ts`.

Assumptions: independent, additive noise terms on a common reference plane and bandwidth.

## raised-cosine-through-gaussian-rbw

Row: `gaussianRbwRaisedCosineReadingDbm`. A carrier of power `P`, symbol rate `Rs` and roll-off `a` has the power spectral density `S(f) = P RC(f) / Rs`, where `RC` is the unit-peak raised cosine of `raisedCosineSpectrum` (ETSI EN 302 307-1 clause 5.6, squared amplitude response). The Nyquist sum `sum_m RC(f + m Rs) = 1` integrates to `integral RC df = Rs`: the flat top has width `(1 - a) Rs` and each roll-off band `a Rs` has mean `1/2`, so `(1 - a) Rs + a Rs = Rs`. So `integral S df = P`.

A Gaussian RBW filter with power response `G(f) = exp(-4 ln2 f^2 / RBW^2)` (3 dB width RBW, peak 1) at offset `o` reads `P_read = integral S(f) G(f - o) df`. This is the same definition as the flat-rectangle row, where `S = P / B` on `|f| < B/2` gives `P ENBW fraction / B`.

Limits (closed forms used as tests): `a = 0` makes `RC` a rectangle of width `Rs`, equal to the rectangle row with `B = Rs`. For `RBW << Rs` and `|o|` inside the flat top the filter sees the constant density `P / Rs` over its noise bandwidth `ENBW = sqrt(pi / (4 ln2)) RBW`, so `P_read = P ENBW / Rs`; in a roll-off band the density is `P RC(o) / Rs` to first order. For `RBW >> Rs` the carrier is a line and `P_read = P G(o)`, with relative error of order `(Rs / RBW)^2`.

Independent check: `validation/benchmarks/rc-gaussian-rbw.py` integrates `RC(f) G(f - o)` with mpmath adaptive quadrature at 40 digits, with breakpoints at the corner frequencies and the offset, and does not import rftk. For a far tail it scales the Gaussian by its value at the nearest support point and adds the removed exponent back analytically, so the answer stays representable. Named tests: `test/instruments-rc-gaussian-rbw.test.ts`.

Assumptions: ideal Gaussian filter and ideal RC spectrum. The source cited for the RBW definition is AN 150 chapter 2; the convolution itself is derived here, not printed.

Trace form: `gaussianRbwRaisedCosineTraceDbm` and the single-point function share one core. With `sigma = RBW / (2 sqrt(2 ln2))`, the flat top is `sigma sqrt(2 pi) [Phi((inner - o)/sigma) - Phi((-inner - o)/sigma)]` (difference of normal CDFs; for an offset over 20 sigma past the edge the same difference is written with `erfcx(x) = exp(x^2) erfc(x)` so it does not underflow). In a roll-off band `RC(f) = (1 + cos(k (f - inner)))/2 = sin^2(k (outer - f)/2)` with `k = pi / (a Rs)`. When the Gaussian window `|f - o| < 8.94 sigma` (exp(-40) of the peak) lies wholly inside the band, the band integral is the whole-line integral `sigma sqrt(2 pi) (1 + exp(-k^2 sigma^2 / 2) cos(k (o - inner))) / 2`, because the Fourier transform of a Gaussian is a Gaussian. Within the window of a corner frequency it is composite 10-point Gauss-Legendre over panels of at most 2 sigma. Bins whose window misses the band skip it. Independent check: TRACE_CASES in `validation/benchmarks/rc-gaussian-rbw.py`; test `test/instruments-rc-gaussian-rbw-trace.test.ts`.

## geostationary-geometry

Rows: `GEOSTATIONARY_ORBIT_RADIUS_M`, `geostationaryLookAngles`, `geostationaryTopocentricSeparationDeg`, `geostationaryPolarizationSkewDeg`.

Radius: a circular orbit has `omega^2 r^3 = GM`. With GM = 3.986004418e14 m^3/s^2 and omega = 7.292115e-5 rad/s of WGS 84, r = 42,164.17 km.

Look angles: a site at geodetic latitude `phi` and height `h`, with the x axis at its own longitude, is at `((N + h) cos phi, 0, (N (1 - e^2) + h) sin phi)`, `N = a / sqrt(1 - e^2 sin^2 phi)`. The satellite is at `r (cos dL, sin dL, 0)`. Their difference is the path `d`; its parts along east `(0, 1, 0)`, north `(-sin phi, 0, cos phi)` and up `(cos phi, 0, sin phi)` give azimuth, elevation and range.

Separation: the angle between two such paths. Appendix 8, Annex 1 of the Radio Regulations gets it from the three sides of the triangle on a spherical Earth.

Skew: a satellite's vertical polarization is parallel to the axis `z`. A wave has no field along its path, so the site sees the part of `z` across `d`. Its angle to the part of `up` across `d` is `atan2(d . (up x z), up . z - (up . d)(z . d))` with `d` a unit vector; `d . (up x z) = up_x d_y - up_y d_x`. If the satellite is infinitely far away, `d` is `(cos dL, sin dL, 0)`, `z . d` is 0, and on a sphere this is the common `atan(sin dL / tan phi)`.

Independent check: `validation/reference/geostationary.py` finds the site from the normal of the ellipsoid, the azimuth and the skew from the normals of planes, and the separation from the sides of the triangle. Named tests: `test/geostationary.test.ts`.
