# Changelog

## Unreleased

### Changed (breaking for inconsistent input)

- `amplifierFromDatasheet` with `kind: 'saleh'` now throws `RftkDomainError` when `psatDbm` is given and differs from the
  only value a Saleh curve can realise, `p1dbDbm + p1dbBelowPsatDb('saleh')` (about P1dB + 4.115 dB), by more than
  `32 eps max(1, |P1dB|, |Psat|)` (float64 evaluation error of the constant and the sum). Previously `psatDbm` was silently
  ignored. Callers who passed an inconsistent `psatDbm` must remove it or use `kind: 'rapp'`; omitting `psatDbm` and
  passing the exact value behave as before. Derivation: `docs/validation/derivations.md#amplifier-from-datasheet`.

### Added (additive; no existing behaviour changes)
- AM, DSB-SC and SSB demodulator output S/N (`src/modem/analog-am.ts`, matrix row MODEM-FM-01 closed): `analogBasebandSnr`, `dsbScOutputSnr`, `ssbOutputSnr`, `amOutputSnr`, `amToneOutputSnr` and `...Db` variants. Baseband reference convention gamma = received power / (N0 W) with W the message bandwidth; DSB-SC and SSB give gamma, AM gives eta gamma (Mesiya chapter 7 slides 7, 11, 14; Couch 7-37). Above threshold only; envelope-detector threshold not modelled.
- AM and DSB-SC powers (`src/modem/analog-am.ts`, matrix row MODEM-FM-01 narrowed to the demodulator output S/N): `amAveragePowerW`, `amPowerEfficiency`, `amToneEfficiency`, `amToneSidebandLevelDbc`, `amPeakEnvelopePowerW`, `dsbScAveragePowerW` and `dsbScPeakEnvelopePowerW` (Couch 8th ed. solutions 5-1 and 5-10; Stanford EE 179 lecture 6).
- x dB bandwidth (`src/instruments/channel-measurements.ts`, matrix row SA-CHPWR-01-MISSING-8 closed): `xDbBandwidthHz` (ITU-R SM.328-12 1.8), outermost-to-outermost band on a trace with a caller-chosen reference level.
- Analyzer averaging statistics and preamplifier displayed noise (`src/instruments/analyzer-averaging.ts`, matrix row SA-RBW-01-MISSING-7 closed): `LOG_TO_POWER_AVERAGING_VARIANCE_RATIO` (pi^2 / 6), `powerAveragedNoiseStdDb`, `traceAverageUpdate` and `preampDisplayedNoiseLevelDbm` (Keysight 5966-4008E p. 20; AN 150 chapters 2 and 5). Reuses `cascadeNoiseFigureDb` and `displayedAverageNoiseLevelDbm`.
- APSK symbol error bound (`src/modem/apsk-union-bound.ts`, matrix row RFTK-MODEM-BER-01-MISSING-3 narrowed to the exact SER and BER): `constellationUnionBoundSymbolErrorRate` (Gallager 6.450 sec. 8.4.1 union bound for any constellation; an upper bound, not the exact SER) and `dvbs2ApskPoints` (ETSI EN 302 307-1 sec. 5.4.3 and 5.4.4, ring ratios from the caller).
- Single-tone FM (`src/modem/analog-fm.ts`, matrix row MODEM-FM-01 narrowed to AM and SSB): `fmSingleToneImprovementDb` (3 beta^2 (beta + 1)) and `fmSingleToneSnrDb`, from ITU Handbook on Satellite Communications (FSS) 4.1.1.1 eq. (1) and eq. (4).
- Chebyshev type I filters (`src/filters/chebyshev.ts`, matrix row FILT-BUTTER-01-MISSING-6 narrowed): `chebyshevLowpassPowerRatio`, `chebyshevLowpassPhaseRad`, `chebyshevLowpassGroupDelayS`, `chebyshevBandpassPowerRatio`, `chebyshevBandpassPhaseRad`, `chebyshevBandpassGroupDelayS` and `chebyshevDownFrequencyRatio` (Steer, Microwave and RF Design IV, sec. 2.5, eqs. 2.5.1 to 2.5.10, Table 2.5.1). Lossless prototype, caller supplies order, ripple and corner or band edges.
- Arrays of arbitrary elements (`src/antenna/array-general.ts`, matrix rows ANT-ARRAY-01 and ANT-PAT-03): `arrayFactor` (complex array factor of elements at arbitrary positions and currents, Staelin 6.013 eq. 10.4.5), `rectangularArrayPowerPattern` (uniform planar array) and `dipoleArrayPowerPattern` (identical z-oriented dipoles by pattern multiplication, caller-supplied currents: the Yagi-Uda pattern without a current solve).
- ITU-R P.372-18 mean radiating temperature (`src/link/mean-radiating-temperature.ts`, matrix row FUND-TMR-01): `meanRadiatingTemperatureP372` (equations 11 and 13, frequency-interpolated coefficients from the Recommendation's data file Tmr_approx.txt, embedded as `src/link/p372-18-tmr-table.ts`, 399 rows) and `P372_TMR_RAIN_K` (275 K).
- ITU-R P.530 terrestrial rain attenuation (`src/propagation/rain-terrestrial.ts`, matrix row PROP-RAIN-03): `terrestrialRainDistanceFactorP530` (equation 32), `terrestrialRainTimeScalingP530` (equations 34 to 36) and `terrestrialRainAttenuationP530` (steps 1 to 5). The `revision` parameter (`'P.530-17'` or `'P.530-19'`) selects the limits: P.530-17 caps r at 2.5, P.530-19 limits f, d and R_0.01 inside equation 32 and has no cap. R_0.01 is a caller input.
- ITU-R S.672-4 (`src/antenna/s672-patterns.ts`, matrix row ANT-PAT-S672): `s672MultiFeedPatternDbi` (recommends 2.1 class A by scan ratio delta, 2.2 class A by S, 2.3 class B) and `s672EdgeFactorA` (Table 1). `s672SingleFeedPatternDbi` gains the optional `axisRatioZ` (default 1, behaviour unchanged); S.672-4 recommends 2.4 is under study and is not implemented.
- ITU-R F.699-9 fixed wireless reference pattern (`src/antenna/f699-pattern.ts`, matrix row ANT-PAT-S672): `f699ReferencePatternDbi` (recommends 2.1.1 to 2.4, 100 MHz to 174.8 GHz). Peak gain is a caller input; exactly 70 GHz uses the 1 to 70 GHz clause.
- ITU-R S.1855-0 earth-station reference pattern (`src/antenna/s1855-pattern.ts`, matrix row ANT-PAT-S672): `s1855MinimumAngleDeg`, `s1855EarthStationPatternDbi` (recommends 2.1 and 2.2, D/lambda 15 and above), `s1855EquivalentDiameterM` and `s1855ApertureDimensionM` (Annex 1 equations 1 and 2). Peak gain, efficiency and the rotation angle are caller inputs.
- ITU-R P.676-13 Annex 1 section 2.2.2 (`src/propagation/gas-negative-elevation.ts`, matrix row PROP-GAS-MISS-01): `grazingHeightP676` (eq. 20) and `slantPathGasAttenuationP676Annex1NegativeElevation` (Path 1 + Path 2 about the grazing height). Mean annual global P.835-6 profile.
- `monthlyRainfallMapValueP837` and `rainRate001MapValueP837` (matrix row PROP-RAIN-04, P.837-8 MT and R0.01 maps): bilinear lookups on caller-supplied grids; `P837_MT_MAP_SPEC` and `P837_R001_MAP_SPEC` in `rftk/itu-maps-node`.
- `surfaceTemperatureMapValueP1510` (matrix row PROP-RAIN-04, P.1510-1 annual and monthly mean surface temperature maps): bilinear lookup on a caller-supplied `T_Annual.TXT` or `T_MonthNN.TXT` grid; `P1510_T_MAP_SPEC` in `rftk/itu-maps-node`.
- `isothermHeightKmP839` (matrix row PROP-RAIN-04, P.839-4 h_0 map): bilinear lookup on a caller-supplied `h0.txt` grid; `P839_MAP_SPEC` and `readItuMapFile` in `rftk/itu-maps-node`.
- ITU map lookups (`src/propagation/itu-maps.ts`, matrix rows PROP-CLOUD-01): `gridValueBilinearP1144`, `ccdfMapValueP840` (bilinear plus linear-in-log10-p interpolation of P.840-9 L(p) maps) and `parseItuMapText`, over a caller-supplied `ItuMapGrid`. rftk ships no ITU map data. New node-only subpath `rftk/itu-maps-node` (`readItuMapFile`, map layout constants) so `node:fs` stays out of the main bundle.
- Radio horizon (`src/propagation/radio-horizon.ts`, matrix row PROP-TERR-01): `effectiveEarthRadiusM`, `radioHorizonDistanceM` (d = sqrt(2 k a h), ITU-R P.2001-6 eq. A.2) and `maxLineOfSightDistanceM`. The effective Earth radius factor `k` is a required input with no default; the geometric Earth radius is an optional parameter (6371 km).
- Cascaded third-order intercept (`src/link/intercept-cascade.ts`, matrix row NOISE-IP3-CASCADE): `cascadeThirdOrderInterceptCoherent` (linear reciprocal sum, worst case) and `cascadeThirdOrderInterceptIncoherent` (reciprocal root-sum-square), both from Agilent, VanDyke 2007, page 2, and the `InterceptStage` and `CascadeIntercept` types. Stage gain and input IP3 in; total gain, IIP3 and OIP3 out.
- ITU-R P.840-9 cloud attenuation (`src/propagation/cloud.ts`): `cloudWaterPermittivityP840`, `cloudMassAbsorptionKLP840`, `cloudAttenuationP840`, `cloudAttenuationLogNormalP840`. L_red and the log-normal parameters are caller inputs; the digital map lookup is not implemented. Verified against the SG3 validation workbook (rev 8.3.1).
- ITU-R P.837-8 Annex 1 rainfall rate from monthly rainfall and temperature (`src/propagation/rain-rate.ts`): `rainRateMonthlyModelP837`, `rainRateExceededP837`. Monthly maps are caller inputs.
- ITU-R P.839-4 rain height (`src/propagation/rain-height.ts`): `rainHeightKmP839(h0)`. The h_0 map lookup is not implemented.

- `src/link/radio-noise.ts`, new exports for external radio noise (matrix rows NOISE-GAL-01, NOISE-MANMADE-02, NOISE-SKY-03,
  NOISE-SUN-01, ANT-TEMP-01): `externalNoiseFigureDbToTemperatureK`, `externalNoiseTemperatureKToFigureDb` (P.372 eq. 9),
  `galacticNoiseFigureDb` (eq. 13, up to 100 MHz), `galacticBrightnessTemperatureK` (eq. 14, background temperature is a
  parameter), `manMadeNoiseFigureDb` and the `ManMadeNoiseEnvironment` type (eq. 15, Table 1), `meanRadiatingTemperatureK`
  (P.618-14 eq. 70), `brightnessTemperatureToFluxDensityJy` and `sourceAntennaTemperatureK` (Sun, Moon and radio
  sources from flux density and gain), `antennaTemperatureFromRegionsK` and the `AntennaNoiseRegion` type (Handbook eq. 22),
  `antennaTemperatureAtReceiverInputK` (Handbook eq. 23).
- Instruments: `rbwSkirtAttenuationDb`, `rbwSelectivityRatio`, `sweepTimeS`, `rbwForSweepTimeHz` (near-Gaussian RBW shape and sweep time; alpha and k are parameters), `traceOccupiedBandwidthHz`, `adjacentChannelPowerRatioDb`, `signalPlusNoiseReadingDbm`, `signalPowerFromReadingDbm`.
- Oscillator: `phaseNoiseProfileLevelDbcHz`, `phaseNoiseProfileSsbPowerDbc`, `phaseNoiseProfileResidualJitterRad2` (tabulated multi-segment profile, exact integral), `phaseNoiseCarrierRetentionFraction`, `phaseNoiseEvmRms`, `phaseNoiseSnrExactDb` (Gaussian phase beyond small angle).
- Filters: `butterworthBandpassPhaseRad`, `butterworthBandpassGroupDelayS`.
- Mixers: `mixerProductFrequenciesHz`, `mixerSpurTable`, `imageRejectionRatioDb`.
- Modem: `FM_CONVENTIONAL_THRESHOLD_CN_DB`, `fmAboveThreshold`, `carsonBandwidthHz`, `fdmFmLoadingFactor`, `fdmFmPeakDeviationHz`, `fdmFmSnrDb`.
- Link: `isotropicApertureAreaDbM2`, `equivalentNoiseFluxDensityDbwM2Hz`, `uplinkCarrierToNoiseDensityFromPfdDbHz`, `transponderEqualCarrierLevelDb`, `transponderCarrierLevelDb`, `relativisticDopplerShiftHz`, `twoWayDopplerShiftHz`, `dopplerRateHzPerS`.
- ITU-R P.618-14 combination, depolarisation and deep-fade functions, each Verified against the SG3 validation workbook rev 8.3.0 and an independent Python transcription: `totalAttenuationP618` (section 2.5, eq 65-66, with `P618_TOTAL_PERCENT_RANGE` and `P618_TOTAL_RAIN_MAX_PERCENT`); `crossPolarizationDiscriminationP618` and `cantingAngleSigmaDegP618` (section 4.1, eq 71-78, with `P618_XPD_FREQUENCY_RANGE_GHZ`, `P618_XPD_ELEVATION_RANGE_DEG`, `P618_XPD_PERCENT_RANGE`); `scintillationDeepFadeP618` and `deepFadeC0P618` (section 2.4.2, eq 50-56, with `P618_DEEP_FADE_FREQUENCY_RANGE_GHZ`, `P618_DEEP_FADE_ELEVATION_RANGE_MRAD`, `P618_DEEP_FADE_PERCENT_RANGE`, `P618_DEEP_FADE_MIN_DB`); `rainExceedanceP618` (numerical inverse of eq 8: outage and availability for a rain-fade margin; throws where eq 8 is not monotone).
- Satellite and earth-station reference patterns (`src/antenna/satellite-patterns.ts`): `s672SingleFeedPatternDbi` (ITU-R S.672-4 Annex 1 recommends 1, circular beams, LN -20 and -25 dB), `s1528ReferencePatternDbi` (S.1528-1 recommends 1.2, Table 1 with axis ratio), `s1528MaskPatternDbi` (recommends 1.3, MEO and LEO), `s1528TaylorCoefficients`, `s1528TaylorPatternDb` and `s1528TaylorArgument` (recommends 1.4, Taylor circular illumination) and `s1428PatternDbi` (S.1428-1 earth-station pattern). S.672-4 recommends 2 (multiple-feed shaped beams) is not implemented.
- `dipoleFieldPattern` (`src/antenna/wire.ts`): normalised field pattern of a centre-fed dipole of any length with a sinusoidal current.
- Uniform linear array (`src/antenna/array.ts`): `uniformLinearArrayPowerPattern`, `uniformLinearArraySteeringPhaseRad`, `uniformLinearArrayLobeAnglesDeg`, `gratingLobeFreeSpacingLimitWavelengths`, and `phasedArrayScanLossDb` (scan loss -10 n log10 cos, with the exponent n a caller parameter).
- General polarization (`src/antenna/polarization-general.ts`): `polarizationEfficiency` and `polarizationLossDb` between two polarization ellipses (axial ratio, tilt, hand), with the `PolarizationEllipse` type; `linearPolarizationCoherentXpdLossDb` and `linearPolarizationXpdLossBoundsDb` for the coherent cross-polar case (the existing `linearPolarizationLossWithXpdDb` is unchanged).
- Feed line (`src/antenna/feed-line.ts`): `coaxialLineAttenuation` (RLGC model from geometry and materials; the loss tangent and conductivity are caller inputs) and `scaleLineLossDb` (datasheet loss scaled with the square root of frequency for the conductor and linearly for the dielectric).
- Closed-form batch A (29 new exports, all Verified in the validation matrix; no existing export changes):
  - `src/link/noise.ts`: `cascadeNoiseFigureDb`, `noiseRiseDb`, `addedNoiseTemperatureForRiseK`, with the `NoiseFigureStage` type.
  - `src/link/interference.ts`: `interferenceNoiseTemperatureK`, `deltaTOverT`.
  - `src/link/flux-density.ts` (new): `isotropicApertureDbM2`, `fluxDensityToIsotropicPowerDbw`, `isotropicPowerToFluxDensityDbwPerM2`.
  - `src/link/jamming.ts` (new): `selfScreeningJammerToSignalDb`, `selfScreeningBurnThroughRangeM` (NAWCWD TP 8347 section 4-7, 4-8).
  - `src/link/passive.ts` (new): `teeAttenuatorPad`, `piAttenuatorPad`, `couplerThroughLossDb`, `equalSplitLossDb`.
  - `src/core/transmission-line.ts` (new): `Complex`, `ComplexMismatchResult`, `LossyLine`, `LinePowerResult`,
    `reflectionCoefficientFromImpedance`, `impedanceFromReflectionCoefficient`, `mismatchForComplexLoad`,
    `lossyLineInputReflection`, `lossyLineInputImpedance`, `lossyLinePowerFlow`.
  - `src/core/fundamentals.ts`: `sumPowersDb`. `src/core/constants.ts`: `CMB_TEMPERATURE_K` (2.72548 K).
  - `src/modem/constellation.ts` (new): `constellationNoiseSigmaPerAxis`, `constellationNoiseSigmaPerAxisFromDb`.
  - `src/modem/reed-solomon.ts` (new): `reedSolomonCorrectableSymbols`, `reedSolomonBlockFailureProbability`,
    `reedSolomonSymbolErrorForBlockFailure`.
  - `src/amplifier/intermodulation.ts`: `cubicIp3AboveCompressionInputDb`, `cubicIp3AboveCompressionOutputDb` (pure cubic model).
  - Deferred, still Missing: ANT-GAIN-02 (gain from beamwidth, ambiguous relations), NOISE-IP3-CASCADE, RF-PASSIVE-SPARAM-01, FUND-TMR-01.
- Validation matrix schema, additive and still `schemaVersion` 2: an optional per-row `modelValidity` object
  (`value`: `validated-against-measurement`, `unvalidated` or `not-applicable`; `basis`: short text). It records whether the
  physical model, as opposed to the implementation, has been checked against measurements. Rows without it are unchanged.
  `dishPatternGainDbi` and `dishPointingLossDb` are set to `unvalidated` (agreement is with mpmath, not measured patterns);
  both stay Verified, with no change to any status, tolerance or evidence. `MATRIX.md` and the accuracy report gain a
  "Physical model validity" section that says Verified means implementation correctness, not agreement with hardware.
- `f1245Applicability(dOverLambda, gMaxDbi)` (`src/antenna/f1245.ts`): diagnostic that reports whether the printed F.1245-3
  pattern can exceed Gmax near boresight, step upward at phi_m or hold a G1 plateau past the half-power angle, with the
  threshold angles and step. `f1245AveragePatternDbi` is unchanged (F.1245-3 is preserved as published).
- `dvbS2LdpcRate`, `dvbS2FecRate` and `dvbS2TotalSpectralEfficiency` (`src/modem/dvbs2-modcod.ts`), with the `Dvbs2Frame`
  type (`'normal' | 'short'`). They cover the normal (n_ldpc 64 800) and short (16 200) FECFRAME from ETSI EN 302 307-1
  V1.4.1 Tables 5a and 5b and clause 5.5. Short-frame 9/10 and any pair not in Tables 12/13 throw a `RangeError`.
- `codeRateValue` is unchanged. Its documentation now says it returns the value of the nominal label, not the actual LDPC
  rate; they differ for short 1/4, 1/2, 3/4, 4/5 and 5/6.

### Fixed
- `squareQamSymbolErrorRate`, `squareQamBitErrorRateApprox`: the symbol error rate is now computed as `Pc (2 - Pc)` instead of `1 - (1 - Pc)^2`. The mathematics is identical; the old form lost precision at low error rates (relative error 8.9e-5 at SER 1e-12, 1e-8 at 1e-9). Output changes at low error rates only; the API is unchanged.
- `raisedCosineImpulse`, `rootRaisedCosineImpulse`: exact cancellation-free rewrites near the removable singularities t = 1/(2 a Rs) and t = 1/(4 a Rs) (previously an absolute error of about 1e-16 / d at d symbol periods away). Output changes near those points; the API is unchanged. Derivation in `docs/validation/modem-notes.md` section 6.
