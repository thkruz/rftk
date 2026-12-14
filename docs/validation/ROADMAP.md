# rftk validation roadmap

Goal: an audit-ready library in which every Verified function can be defended to an independent RF engineer.
Verified counts are only useful when every entry is checkable, so phases 0 to 3 raise the number of defensible
functions before phase 4 adds new ones. A function moves to Verified in `docs/validation/matrix.json` only with
the evidence the gate checks (see README.md). Agreement with a consumer's output is never evidence.

## Phase 0: validation integrity (this change)

- Structured source on every Verified row (publication, revision, section, equation or a stated exception).
- Verified evidence names an existing runnable test (AST-checked) or carries a printed reference; no
  substring matching, no generic markers, no skipped, commented-out or focused tests.
- `mathematicalDomain` and `testedDomain` are separate fields and separate columns in MATRIX.md.
- Every discrepancy note is classified as a `defects` entry or a `limitations` entry; rows with an open in-domain
  defect are not Verified.
- Result: 21 Verified (was 75), 145 Implemented, 15 Unverified, 60 Missing, 4 Policy.

## Phase 1: resolve every known discrepancy

Each item starts with a reference test that fails against the current code, taken from the source or an
independent computation, then the fix. Matrix ids are export names.

In-domain defects:

- DONE: `p1dbBelowPsatDb`, `p1dbDbm`: Rapp model overflow, `p1dbBelowPsatDb('rapp', 5000)` was -Infinity.
  Fixed: log1p/expm1 closed form checked against mpmath; large-s limit 0 dB. Rows stay Implemented until the Rapp 1991 equation is located.
- DONE: `scintillationFadeP618` (and the range constant `SCINTILLATION_TURBULENCE_HEIGHT_M` documentation): frequency
  limited to 4-20 GHz where P.618-14 section 2.4.1 gives 4-55 GHz; x >= 7 must return zero fade, not throw.
  Fixed: 4-55 GHz accepted, x >= 7 returns zero; row now Verified.
- DONE: `ebN0DbFromEsN0Db`, `esN0DbFromEbN0Db`, `informationRateBps`: DVB-S2 ignores eta_tot (QPSK 1/2 is 1.0 against 0.988858).
  Fixed: these stay coding-only by documented contract; new `dvbS2SpectralEfficiency` and `*AtEfficiency` functions reproduce all 28 EN 302 307-1 Table 13 eta_tot values (normal FECFRAME; short FECFRAME open).
- DONE: `dishPatternGainDbi`: the S.580 rule used D/lambda > 50; S.580-6 Note 3 gives >= 50. Open: enforcing the S.465/S.580 minimum off-axis angle needs an API decision.
- OPEN: `squareQamSymbolErrorRate`, `squareQamBitErrorRateApprox` (finding F7): `1 - (1 - Pc)^2` cancels, so the relative error is about 1e-16 / SER.
  Measured against 60-digit mpmath (Craig-style PAM enumeration, `validation/reference/modem-error-rate-p2.py`): relative error
  4e-14 at SER 1e-3, 1e-10 at 1e-6, 1.5e-8 to 2.5e-8 at 1e-9 and 8.9e-5 at 1e-12, where rftk returns 1.000088900582341e-12 for all four M.
  Failing reference values (SER, Es/N0 rounded to 1e-6 dB): M = 4, 17.062408 dB: 1.0000001570092677e-12; M = 16, 24.119569 dB: 1.000000163849959e-12;
  M = 64, 30.377442 dB: 9.99998479004515e-13; M = 256, 36.46075 dB: 1.000001344765092e-12. The strict test is `it.fails` in
  `test/p2modem-error-rate.test.ts`. Suspected fix, not tried: `2 Pc - Pc^2` as for QPSK. Both rows stay Implemented.
- OPEN: `raisedCosineImpulse`, `rootRaisedCosineImpulse`: cancellation near the removable singularities t = 1/(2 a Rs) and t = 1/(4 a Rs).
  The absolute error grows as about 1e-16 / d within d symbol periods of the point: up to 1.4e-8 (RRC, roll-off 0.2, d = 1e-8) and 3.6e-9 (RC, roll-off 0.2, d = 1e-8),
  against 60-digit mpmath inverse transforms in `validation/reference/modem-pulse-shaping-p2.py` (reference points in the JSON under `nearT`, `nearRc`, `nearRrc`; e.g. roll-off 0.2, t/Ts = 1.2499999: RRC (divided by sqrt(Rs)) reference -0.19999997599998645). The exact singular points and points beyond 1e-6 symbol periods are within 1e-10. The strict test is `it.fails` in `test/p2modem-pulse-shaping.test.ts`. Both rows stay Implemented.
- ~~`butterworthBandpassPowerRatio`, `butterworthBandpassAttenuationDb`, `prepareButterworthBandpass`,
  `bandpassTransmissionDb`: linear narrow-band mapping against the exact low-pass to band-pass substitution~~ Done
  (branch `fix/filters-exact-bandpass`, breaking change): exact transform, validated against SciPy (about 1900 points,
  1 to 500 percent fractional bandwidth including B > 2 f0, orders 1 to 8); the first three promoted to Verified; ENBW
  formula checked against the exact response and unchanged. `centreHz` is the geometric centre (peak) and
  `bandwidthHz` the edge separation; new `bandpassEdges` and `bandpassFromEdges` convert to and from the edges; the
  `bandwidthHz < 2 centreHz` restriction is removed. See `docs/validation/filters-notes.md`.
- ~~`notchPowerRatio`, `notchAttenuationDb`, `prepareNotch`: no source; find one or replace with a sourced band-stop~~
  Done (branch `fix/filters-notch`, breaking change): ideal second-order notch (RBJ Audio EQ Cookbook prototype) and
  a separately named finite-depth notch (`finiteDepthNotch*`, derived -3 dB parametrisation), both validated against
  SciPy `freqs` and promoted to Verified; `order` and the old `depthDb` semantics removed. See
  `docs/validation/filters-notes.md`.

Defects outside the valid input domain (documentation, citation, test, internal helper):

- Done (2026-12-14): `circularPolarizationEfficiency`, `circularPolarizationLossDb`: 3 dB axial-ratio test retitled 0.9716 (0.1252 dB) and now asserts Jones-vector values computed in Python.
- Done (2026-12-14): `firstSidelobeLevelDbi`: cited as ITU-R F.699-6 recommends 2.1/2.2 (math matches; later revisions not read).
- Done (2026-12-14): `gaussianRbwSignalReadingDbm`: `src/instruments/special.ts` `erfc` now wraps the modem `erfc` (NaN throws, infinite limits), `normalIntervalProbability` enforces lo <= hi.
- Done (2026-12-14): `dopplerShiftHz`: docstring now gives the first-order error as v/(2c), 1.7e-5 at 10 km/s.
- Open: `vapourPressureHPa`: no input validation (negative density or non-positive temperature returns a number); add checks or restate the domain. Found in Phase 2 batch 1; row now Verified because the formula is correct on its domain.
- DONE: `freeSpacePathLossDb`: no near-field guard; negative loss below lambda/(4 pi). Decision (Ted, Phase 2 batch 2): keep the P.525-4 equation (3) for all positive inputs, no clamp and no throw; the far-field assumption is documented in the docstring and the matrix row, the recorded defect is removed and the row is Verified. Follow-up is the near-field boundary item in Phase 4.

## Phase 2: verify every Implemented function

Order by dependency (constants and noise, then link algebra, then modem, then propagation).

- Make named-test evidence possible where titles are built from template expressions: the DVB-S2 per-MODCOD
  tests, the `erfc` published values, ADC clipping, the demodulator filter cases, low-elevation gas attenuation.
  Give each a literal title, or name the table-driven title.
- Locate the exact source section and equation (Proakis, Sklar, Pozar, IEEE 1241, Abramowitz and Stegun,
  P.525, P.372, Saleh and Rapp) for each downgraded row, and add a published or independent check with
  expected values produced outside rftk.
- Extend tested domains: gas above 350 GHz, rain below 20 degrees elevation and below 14 GHz, below-5-degree
  slant paths, sea and other grounds for smooth-earth diffraction, the S.465 and S.580 branches below D/lambda 50.
- Use the unused ValEx 8.3.1 sheets (A1a/A1b layers, A2_INST), P.452 rows with omega > 0, P.838-3 Table 5,
  exact-form M-PSK/QAM BER tests, mismatch and return-loss vectors, Doppler magnitude and AN 150 anchors.

Progress, propagation batch 1 (`src/propagation/*` and `src/core/constants.ts`, 2026-12-14): 20 of 21 rows promoted to Verified. Gas: `vapourPressureHPa`, the three range constants, `P835_GEOPOTENTIAL_TOP_GEOMETRIC_KM`, `prepareSlantPathP676Annex1` (published A1a/A1b through the prepared API), `slantPathGasAttenuationP676Annex2` (ten published rows, tested domain narrow). Rain: all four constants, P.838-3 Table 5 (116 rows), eq 4-5 at oblique tilt, Ls below 5 degrees against an independent geometric derivation. Scintillation: `SCINTILLATION_TURBULENCE_HEIGHT_M`. Smooth earth: five functions and two radii against `validation/benchmarks/smooth-earth-p526.py`. `REFERENCE_TEMPERATURE_K` stays Implemented: no readable source for T0 = 290 K in the reference library.

Progress, link and core batch (`src/core/fundamentals.ts`, `src/link/*`, `src/mixers/frequency-plan.ts`, `src/oscillator/phase-noise.ts`, 2026-12-14): 35 of 47 rows promoted to Verified, 12 stay open. Verified: 15 of 16 fundamentals rows (decibel and dBW/dBm conversions against TP 8347 section 2-4 tables, `wavelengthM`, `dopplerShiftHz`, `reflectionFromVswr`, `mismatchFromReflection`, `mismatchForResistiveLoad` against the TP 8347 VSWR table; the printed VSWR 1.9 row is a misprint and is not used); `REFERENCE_TEMPERATURE_K` (T0 = 290 K read in P.372-16 section 1.2.1 and TP 8347 p. 5-2.4); noise: `thermalNoisePowerW`, `noiseDensityDbwPerHz`, `noiseFigureDbToTemperatureK`, `noiseTemperatureKToNoiseFigureDb`, `passiveLossNoiseTemperatureK`, `cascadeNoise`, `systemNoiseTemperatureK` against P.372-16 eqs (1) to (9), plus `gOverTDbPerK`, `carrierToNoiseDensityDbHz`, `carrierToNoiseDb` as definitions with a source exception; the existing `skyNoiseTemperatureK` and `BOLTZMANN_DBW_PER_K_HZ` rows gained A = 0 and large-A tests; mixers: all seven (TP 8347 p. 5-7.3, NEETS 12 and 17; the two inversion rows by derivation); `eirpDbw` (TP 8347 p. 4-2.2); `spectralOverlapHz` (interval geometry). Open: `freeSpacePathLossDb` (near-field defect above), `ebN0Db`, `combineCarrierToNoiseDb`, `carrierToNoisePlusInterference`, `carrierToNoisePlusInterferenceDb`, `linkCarrierToNoiseDensityDbHz`, `transparentTransponderCn0DbHz` and the three phase-noise rows (no readable source: the ITU WRS-16/18 documents and DSN 810-005 module 101 were located but not opened), `interferencePowerInBandW` and `intermodCarrierToNoiseDensityDbHz` (modelling judgement, see the matrix gaps). Independent reference: `validation/benchmarks/link-core-p2.py`.

Progress, hardware batch (`src/amplifier/*`, `src/antenna/*`, `src/instruments/spectrum-analyzer.ts`, `src/filters/butterworth.ts`, 2026-12-14): 22 rows promoted to Verified, 28 stay open, no new defects. Verified: `carrierToIm3FromOip3Db` (AN 150 chapter 6 TOI example, slope 2); `apertureGainDbi` and `halfPowerBeamwidthDeg` (TP 8347 p. 3-1.1 rules 1 and 7, k = 70 only); `dishMainLobeGainDbi` (ITU-R S.672-4 Annex 1 eq. (1); F.1245-3 differs by 2 percent and is not the source); six polarization rows (TP 8347 Table 1 end points plus an independent Jones-vector reference in `validation/benchmarks/p2hw.py`); eight spectrum-analyzer rows (AN 150 chapter 5 examples, mpmath quadrature for the Gaussian ENBW, the peak-detector bias, the rectangle-through-Gaussian reading, and the polygamma form of the 5.570 dB log-noise deviation, DLMF 5.15.1 and 25.6.1); four Butterworth rows (ENBW from DLMF 5.12.3 and 5.5.3 and an mpmath band-pass integral, filtered noise power, roll-off and net transmission against SciPy 1.15.1). Open: 20 Saleh and Rapp rows (the 1981 and 1991 papers and IEEE Std 1139 could not be read; Rapp stays Implemented by rule), `twoToneResponse` and `carrierToIm3Db` (envelope method, no readable source), `ruzeEfficiency` and `ruzeLossDb` (Ruze 1966 unread), `blockageEfficiency`, `dishPatternGainDbi` and `dishPointingLossDb` (composites, Phase 3), `linearPolarizationLossWithXpdDb` (incoherent approximation, no source). Tests: `test/p2hw-antenna-polarization.test.ts` and `test/p2hw-instruments-filters.test.ts`. The Stutzman, Ludwig, Pozar, Cripps, Ruze, Saleh, Rapp, Gradshteyn and Ryzhik and Butterworth 1930 citations were not readable and are marked unconfirmed in the rows.

Progress, batch 2 decisions (2026-12-14, `verify/batch2-decisions`): `freeSpacePathLossDb` documented as far-field-only and Verified (no clamp, no throw); `interferencePowerInBandW` derived from ITU-R SM.337-6 eq. (2) and verified by numerical integration, Verified; `intermodCarrierToNoiseDensityDbHz` Verified under the uniform IM spectral-density assumption (ITU Handbook on Satellite Communications 3rd ed. 2.1.5.2, 2.3.4.2, relation 35; no table numbered 12 holds C/IM0), with the reciprocal combination tested separately; `source.sourceClass` added to the schema and gate for Verified rows that use a `sourceException` (backfill list `source-class-pending.json`: 27 rows). Proposal, not applied: rename the `bandwidthHz` parameter of `intermodCarrierToNoiseDensityDbHz` to `intermodBandwidthHz` at the next major version. Still open from batch 2: `combineCarrierToNoiseDb`, `transparentTransponderCn0DbHz` now have Handbook relations (34) and (35) as a source and are candidates for promotion.
Progress, modem batch (`src/modem/*`, 2026-12-14): 29 of 33 non-Verified rows promoted to Verified (36 of 40 modem rows are now Verified; 7 were before), 4 stay Implemented with in-domain defects (above). Error rates (`validation/reference/modem-error-rate-p2.py`, mpmath 60 digits, 1e-1 to 1e-12): `qFunction`, BPSK, QPSK BER and SER, M-PSK approximations; `squareQamSymbolErrorRate` and `squareQamBitErrorRateApprox` stay open (F7). Pulse shaping (`modem-pulse-shaping-p2.py`): the ETSI EN 302 307-1 clause 5.6 printed H(f), spectra, impulses (exact singular points), occupied bandwidth, noise bandwidth, partial power and the Es/N0, C/N, Eb/N0 and rate relations; both impulse rows stay open. DVB-S2: all 28 Table 13 values, bits per symbol, code-rate ratios, required C/N. ADC: SQNR against Lundberg Figure 5 (MIT, 2002) and the derivation, in-band share, clipped-Gaussian SDR by quadrature to -25 dBFS, SNR combination and penalty. `demodFilterDistortion` against a time-domain brute force (sampled pulse and a 201-tap Wiener-Hopf equaliser, `modem-demod-filter-p2.py`), agreement within 2e-9. Every derived row cites `docs/validation/modem-notes.md`; Proakis and Salehi, Sklar, Widrow, IEEE Std 1241, ADI MT-001 and Bussgang were not readable and are marked unconfirmed. Tests: `test/p2modem-*.test.ts`.

Progress, refs batch (2026-12-14, `verify/phase2-refs`, stacked on batch 2 decisions): 26 rows promoted to Verified, one new row (Verified), no new defects. Amplifier (20 rows): the Saleh and Rapp curves checked against the printed equations (11), (12), (14), (15), (16) of Rapp 1991 with the parameter conversion (gain and Psat to aA, bA, A0, aPhi, bPhi) derived and tested; back-off, P1dB, compression, inputs for a target output and the smoothness for a gap are derived (`derivations.md#amplifier-curves`) and checked by root-finding on the curve in mpmath (`validation/benchmarks/amplifier-refs.py`). `amplifierFromDatasheet`, `twoToneResponse` and `carrierToIm3Db` stay Implemented (no source in hand covers them). Phase noise (3 rows): `phaseNoiseResidualJitterRad2`, `phaseNoiseSnrLimitDb`, `combinePhaseNoiseDbcHz` against the NIST SP 250-90 and NIST 1840 definitions and the TI SLYT379 jitter-SNR relation, with its limits derived (`#phase-noise`; the relation is not in `src/modem/adc.ts`). Ruze (2 rows): `ruzeEfficiency` is the exponential factor of GBT Memo 302 eq. (8); with eta_0 = 0.71 it gives 0.3464 at 86 GHz and 235 um against the printed 0.347 +/- 0.032. Blockage (1 row): (1 - a)^2 derived from the uniform aperture field under fixed feed power and checked by numerical aperture integration (`#antenna-ruze-blockage`); strut scattering, spillover and taper effects excluded. New `f1245AveragePatternDbi` (ITU-R F.1245-3 recommends 2.1 and 2.2, D/lambda formulation, both frequency ranges). The unsourced "k = 58 to 75" text is removed from `halfPowerBeamwidthDeg`. `docs/validation/BIBLIOGRAPHY.md` is new. Open question: the unit of the Saleh AM/PM Phi in Rapp 1991 is not stated (radians read from Fig. 1).

## Phase 3: source or replace every Unverified function

The 15 Unverified rows (two have since moved to Verified; blockage is now Verified as a derivation, and the beamwidth k range text is removed): the dish pattern family (composite patterns and XPD approximations stay here), notch, band-pass mapping,
XPD polarization (interference-in-band and IM C/N0 moved to Verified in the batch 2 decisions). Each gets a sourced form, or its scope is stated and the
function is removed from the public surface.

## Phase 4: expand coverage by dependency

Build from validated inputs upward.

- Noise: P.372-16 (galactic, man-made, solar and lunar), mean radiating temperature from surface temperature, CMB.
- Propagation: P.840-9 clouds, P.618 section 2.5 total attenuation and section 4.1 XPD, the P.836, P.837,
  P.839 and P.453 maps, P.618 frequency scaling, site diversity, P.676 Annex 2.
- Link and interference algebra: dBm power sum, remove-one-term C/N, SFD, J/S, PSD to delta-T/T, multi-carrier operating point.
- Near-field and far-field boundaries (each with its own independent reference): Fraunhofer distance 2 D^2/lambda, reactive near-field limit 0.62 sqrt(D^3/lambda), and a regime classifier built on them; `freeSpacePathLossDb` stays a pure far-field equation and does not call them. Sources to locate before coding: IEEE Std 145 (definitions of the field regions) and an antenna textbook (for example Balanis, Antenna Theory, field-region section).
- Generalised spectral integration: interference power for arbitrary PSD shapes (root-raised-cosine, measured spectra) and arbitrary receiver responses H(f), integrating SM.337-6 eq. (2) and (7) directly; `interferencePowerInBandW` stays the flat-PSD, brick-wall special case and its derivation note is the starting point.
- Terrestrial: P.368 ground wave, radio horizon, P.530 terms, P.533 if HF sky-wave stays in scope.
- Antenna and passive: S.465, S.580, S.1428, S.672, S.1528 patterns, dipole and Yagi, array factor and scan loss,
  general polarization efficiency, lossy lines, complex reflection, couplers and hybrids.
- Modem and instruments: exact Butterworth band-pass and a sourced band-stop; DVB-S2 short frames, pilots, S2X;
  RS(255,223); FM, AM, SSB demodulation; RBW of a modulated band, sweep time, OBW and ACPR, mixer spur chart, TDOA and FDOA.

## Phase 5: migrate consumers (outside the library)

Only after the matching rows are Verified do consuming applications replace their own copies (duplicated
free-space loss, inline dB arithmetic, link-budget C/N code, inline Friis, polarization coupling, dipole),
retune equipment and replay their scenarios. `consumer-duplicates.json` is the starting list. Nothing in
phases 0 to 4 depends on this phase.

DSP additions (SciPy audit, window functions, filters, spectral estimators, IQ experiments): [ROADMAP-DSP.md](ROADMAP-DSP.md).
