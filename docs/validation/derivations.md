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
  the ratios `alphaPhi = aPhi/bA` and `betaPhi = bPhi/bA` (paper: 1.04 and 1.0). The text does not state the unit
  of `Phi`; radians is what Fig. 1 shows (asymptote `0.26/0.25` rad = 59.6 degrees against a 60 degree axis, 42.6
  degrees at +10 dB input).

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

Assumptions: uniform illumination; centred or off-centre blockage (the on-axis field depends on the blocked area only,
not its shape or position); blocked power lost; scalar aperture-field model. Excluded effects: scattering by the
struts and subreflector (the blockage's own scattered field adds to the pattern and raises sidelobes), spillover,
diffraction at the edges, a tapered illumination (the loss is smaller than `(1 - a)^2` for an edge-tapered feed because the
blocked centre carries more of the power, so the formula is conservative for tapers; with a taper `E(r)` the factor is
`(1 - integral_blocked E dA / integral E dA)^2` and has to be integrated for the taper in use). If instead the blocked
power were redirected into the unblocked area the efficiency would be `(1 - a)`; the model chooses the loss case.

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
