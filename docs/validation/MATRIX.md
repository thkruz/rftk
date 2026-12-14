# rftk validation matrix

Generated from `matrix.json` by `pnpm matrix:md`. Do not edit by hand. See [README.md](README.md) for the rules,
the status definitions and how to add a row.

## Summary by status and area

| Area | Verified | Implemented | Unverified | Missing | Policy | Total |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| amplifier | 5 | 18 | 0 | 0 | 0 | 23 |
| antenna | 2 | 10 | 6 | 12 | 0 | 30 |
| core | 6 | 14 | 0 | 2 | 4 | 26 |
| filters | 3 | 4 | 3 | 1 | 0 | 11 |
| instruments | 7 | 4 | 0 | 6 | 0 | 17 |
| link | 7 | 13 | 2 | 16 | 0 | 38 |
| mixers | 0 | 7 | 0 | 2 | 0 | 9 |
| modem | 26 | 9 | 0 | 7 | 0 | 42 |
| oscillator | 0 | 3 | 0 | 1 | 0 | 4 |
| propagation | 19 | 9 | 4 | 13 | 0 | 45 |
| **All** | 75 | 91 | 15 | 60 | 4 | 245 |

185 rows cover exports of `src/index.ts`; 60 are Missing rows (mathematics rftk should have, keyed by a proposed id).

## amplifier

| Export or id | Quantity | Units | Status | Source | Evidence (published / analytical / regression) | Tolerance |
| --- | --- | --- | --- | --- | --- | --- |
| `amplifierFromDatasheet` | Amplifier model from gain, P1dB and (Rapp) Psat |  | Implemented | rftk construction on top of the Saleh/Rapp P1dB gaps (not from a standard). | 0 / 1 / 1 | 1e-9. |
| `carrierToIm3Db` | C/IM3 of the curve for two equal tones | dB | Verified | As twoToneResponse. | 0 / 1 / 0 | 1e-9. |
| `carrierToIm3FromOip3Db` | C/IM3 on the intercept line: 2 (OIP3 - Pout per tone), dB | dB | Implemented | Third-order intercept relation (IM3 grows 3 dB/dB, carriers 1 dB/dB): Pozar, Microwave En… | 0 / 1 / 0 | 1e-12. |
| `compressionDb` | Gain compression (small-signal gain minus actual gain), dB | dB | Implemented | Definition. | 0 / 1 / 0 | 1e-9. |
| `envelopeResponse` | Envelope amplitude and phase for a model with gain and Psat parameterisation |  | Implemented | A. A. M. Saleh, "Frequency-independent and frequency-dependent nonlinear models of TWT am… | 0 / 1 / 0 | 1e-12. |
| `inputBackoffFromLinearInterceptDb` | Input back-off from the linear intercept, dB | dB | Implemented | Back-off definitions: output back-off from saturation (transponder convention) and from P… | 0 / 1 / 0 | 1e-9 dB. |
| `inputBackoffFromLinearInterceptForOutputBackoffDb` | Input back-off (linear-intercept reference) for an output back-off | dB | Implemented | Back-off definitions: output back-off from saturation (transponder convention) and from P… | 0 / 1 / 0 | 1e-9 dB. |
| `inputBackoffFromSaturationDb` | Input back-off from the Saleh saturating input, dB | dB | Implemented | Back-off definitions: output back-off from saturation (transponder convention) and from P… | 0 / 1 / 0 | 1e-9 dB. |
| `inputBackoffFromSaturationForOutputBackoffDb` | Input back-off (Saleh reference) for an output back-off | dB | Implemented | Back-off definitions: output back-off from saturation (transponder convention) and from P… | 0 / 1 / 0 | 1e-9 dB. |
| `inputForOutputBackoffFromSaturationDb` | Input power for a stated output back-off from saturation | dB | Implemented | Back-off definitions: output back-off from saturation (transponder convention) and from P… | 0 / 1 / 0 | 1e-9 dB. |
| `inputForOutputDbm` | Input power for a target output (rising branch), closed form | dBm | Implemented | Inversion of the Saleh and Rapp curves; Saleh u = (1 - sqrt(1 - o^2))/o, Rapp z^(2s) = o^… | 0 / 1 / 0 | round trip 1e-9. |
| `linearInterceptInputDbm` | Input power where the linear gain line reaches Psat: Psat - G | dBm | Implemented | Back-off definitions: output back-off from saturation (transponder convention) and from P… | 0 / 1 / 0 | 1e-9 dB. |
| `outputBackoffFromP1dbDb` | Output back-off from P1dB, dB | dB | Implemented | Back-off definitions: output back-off from saturation (transponder convention) and from P… | 0 / 1 / 0 | 1e-9 dB. |
| `outputBackoffFromSaturationDb` | Output back-off from saturation, dB | dB | Implemented | Back-off definitions: output back-off from saturation (transponder convention) and from P… | 0 / 1 / 0 | 1e-9 dB. |
| `outputPowerDbm` | CW output power for CW input power, dBm | dBm | Implemented | A. A. M. Saleh, "Frequency-independent and frequency-dependent nonlinear models of TWT am… | 0 / 1 / 1 | per benchmark 1e-9 dB class. |
| `p1dbBelowPsatDb` | Output P1dB below saturated output power, dB (Saleh 4.115, Rapp depends on s) | dB | Verified | A. A. M. Saleh, "Frequency-independent and frequency-dependent nonlinear models of TWT am… | 0 / 1 / 0 | 1e-9 dB (root-finder agreement). |
| `p1dbDbm` | Model P1dB, dBm (Psat minus gap) | dBm | Verified | As p1dbBelowPsatDb. | 0 / 1 / 0 | 1e-9. |
| `rappAmplitude` | Rapp AM/AM A(r) = g r/(1+(g r/Asat)^(2s))^(1/(2s)) |  | Implemented | C. Rapp, "Effects of HPA-nonlinearity on a 4-DPSK/OFDM-signal for a digital sound broadca… | 0 / 1 / 1 | 1e-12. |
| `rappSmoothnessForGap` | Rapp smoothness s that gives a stated P1dB-to-Psat gap (bisection) |  | Verified | Inversion of p1dbBelowPsatDb (rftk method). | 0 / 1 / 0 | 1e-9 (100 bisection steps). |
| `salehAmplitude` | Saleh AM/AM A(r) = aA r/(1 + bA r^2) |  | Implemented | A. A. M. Saleh, "Frequency-independent and frequency-dependent nonlinear models of TWT am… | 1 / 1 / 0 | 1e-12 (closed form). |
| `salehPhaseRad` | Saleh AM/PM Phi(r) = aP r^2/(1 + bP r^2), rad |  | Implemented | A. A. M. Saleh, "Frequency-independent and frequency-dependent nonlinear models of TWT am… | 0 / 1 / 0 | 1e-12. |
| `salehSaturationInputDbm` | Saleh saturating input, dBm: Psat - G + 10 log10 4 | dBm | Implemented | Back-off definitions: output back-off from saturation (transponder convention) and from P… | 0 / 1 / 0 | 1e-9 dB. |
| `twoToneResponse` | Two-equal-tone per-tone output, IM3 level and C/IM3 through a memoryless curve (512-point… |  | Verified | Memoryless envelope nonlinearity two-tone analysis (Fourier coefficients at 1/2 and 3/2 b… | 0 / 1 / 0 | 1e-9 dB. |

## antenna

| Export or id | Quantity | Units | Status | Source | Evidence (published / analytical / regression) | Tolerance |
| --- | --- | --- | --- | --- | --- | --- |
| `apertureGainDbi` | Boresight gain of a circular aperture, dBi: 10 log10(eta (pi D/lambda)^2) | dBi | Implemented | Textbook aperture-antenna relations (e.g. Stutzman and Thiele, Antenna Theory and Design;… | 1 / 1 / 0 | 0.1 dB on datasheets (datasheet gain printed to 0.1 dB, eta… |
| `axialRatioDbToLinear` | Axial ratio dB to linear (>= 1) | dB | Implemented | Definition AR(dB) = 20 log10 r (IEEE Std 145 antenna terms; not in the library). | 0 / 1 / 0 | 1e-12. |
| `axialRatioFromOppositeHandLossDb` | Axial ratio (linear) from the opposite-hand loss of a circular antenna | dB | Implemented | Polarization efficiency between two polarization ellipses: A. Stutzman, Polarization in E… | 0 / 1 / 0 | round trip 1e-8 |
| `blockageEfficiency` | Aperture blockage efficiency (1 - a)^2 |  | Unverified | No citation in code. First-order uniform-illumination argument (Stutzman and Thiele, Ante… | 0 / 1 / 0 | none stated. |
| `circularPolarizationEfficiency` | Power efficiency of a circular antenna of axial ratio r receiving an ideal circular wave,… |  | Implemented | Polarization efficiency between two polarization ellipses: A. Stutzman, Polarization in E… | 0 / 1 / 0 | 1e-12 (closed form). |
| `circularPolarizationLossDb` | Loss in dB of circularPolarizationEfficiency | dB | Implemented | Polarization efficiency between two polarization ellipses: A. Stutzman, Polarization in E… | 0 / 1 / 0 | 1e-10. |
| `dishMainLobeGainDbi` | Parabolic main-lobe model peak - 12 (theta/theta3)^2, dBi | dBi | Unverified | No citation in code. 12 (theta/theta3)^2 is the standard parabolic approximation of the m… | 0 / 1 / 0 | none stated for fidelity. |
| `dishPatternGainDbi` | Composite dish pattern gain for off-axis loss, dBi: min(peak, max(main lobe, min(G1, enve… | dBi | Unverified | Engineering composite assembled by rftk from the three pieces above (docstring: "not a st… | 0 / 1 / 1 | none (no physical validation). |
| `dishPointingLossDb` | Pointing loss = peak gain - composite pattern gain at the pointing error, dB | dB | Unverified | Definition on top of dishPatternGainDbi (no external source). | 0 / 1 / 0 | none stated. |
| `firstSidelobeLevelDbi` | First-sidelobe level G1 = 2 + 15 log10(D/lambda), dBi | dBi | Implemented | ITU-R F.699-6 (04/2004) recommends 2.1: G1 = 2 + 15 log(D/lambda), "gain of the first sid… | 0 / 1 / 0 | 1e-10 on arithmetic. |
| `halfPowerBeamwidthDeg` | Half-power beamwidth k lambda/D, deg (k chosen by caller) | deg | Unverified | Rule of thumb k = 58 to 75 depending on taper (Stutzman and Thiele; TP 8347 Section 3 giv… | 0 / 1 / 0 | none stated for physical accuracy. |
| `linearOnCircularLossDb` | Linear antenna on circular wave (or reverse): 10 log10 2 = 3.0103 dB | dB | Implemented | Polarization efficiency between two polarization ellipses: A. Stutzman, Polarization in E… | 0 / 1 / 0 | 1e-10. |
| `linearPolarizationLossDb` | Linear-to-linear polarization mismatch loss -20 log10\|cos(skew)\| | dB | Implemented | Polarization efficiency between two polarization ellipses: A. Stutzman, Polarization in E… | 0 / 1 / 0 | 1e-10. |
| `linearPolarizationLossWithXpdDb` | Linear mismatch loss with finite cross-polar isolation (incoherent power sum) | dB | Unverified | No source. The docstring states the two coupling paths add in power with no phase relatio… | 0 / 1 / 0 | none stated. |
| `ruzeEfficiency` | Ruze surface-error efficiency exp(-(4 pi sigma/lambda)^2) |  | Implemented | J. Ruze, "Antenna tolerance theory - a review", Proc. IEEE 54(4), 1966 (paper not in HQ l… | 0 / 1 / 0 | closed form, 1e-10. |
| `ruzeLossDb` | Ruze loss in dB (positive) | dB | Implemented | As ruzeEfficiency. | 0 / 1 / 0 | 1e-10. |
| `s465EnvelopeDbi` | ITU-R S.465-6 earth-station reference pattern, dBi | dBi | Verified | ITU-R S.465-6 (01/2010) recommends 2: G = 32 - 25 log(phi) for phi_min <= phi < 48 deg, -… | 1 / 1 / 0 | 0.05 dB as for S.580. |
| `s580EnvelopeDbi` | ITU-R S.580-6 co-polar sidelobe design-objective envelope, dBi | dBi | Verified | ITU-R S.580-6 (2003), recommends 1: G = 29 - 25 log(phi) for phi from max(1 deg, 100 lamb… | 1 / 0 / 0 | 0.05 dB: printed-value rounding (0.1 dB) plus breakpoint ro… |
| ANT-ARRAY-01 (SignalRange request) | Array factor, grating lobes, mutual coupling |  | Missing | Balanis ch. 6; Hansen |  | n/a |
| ANT-DEPOL-01 | Linear mismatch with coherent cross-polar coupling (best and worst case) |  | Missing | Replaces the incoherent linearPolarizationLossWithXpdDb; Stutzman ch. 4. |  | n/a |
| ANT-FEED-01 (SignalRange request) | Frequency dependent feed/cable loss |  | Missing | Pozar, Microwave Engineering 4th ed. sec 2.7 (conductor loss ~ sqrt f, dielectric ~ f) |  | n/a |
| ANT-GAIN-02 | Gain from beamwidth, G ~ 41253 eta/(theta_az theta_el) and efficiency chain |  | Missing | Standard antenna relation; no export found. |  | n/a |
| ANT-MISMATCH-01 (SignalRange request) | Gamma from complex impedance, VSWR, mismatch loss |  | Missing | Pozar sec 2.3, 2.5 (Gamma = (Z - Z0)/(Z + Z0); VSWR = (1+\|G\|)/(1-\|G\|); ML = -10 log(1… |  | n/a |
| ANT-PAT-02 (SignalRange request) | Satellite antenna patterns |  | Missing | ITU-R S.672-4, S.1528 (non-GSO), S.1855 |  | n/a |
| ANT-PAT-03 (SignalRange request) | Dipole and Yagi patterns |  | Missing | Balanis, Antenna Theory, 4th ed., ch. 4 (dipole), ch. 10 (Yagi); Kraus |  | n/a |
| ANT-PAT-04 (SignalRange request) | Phased-array scan loss G(theta) = G0 + 10 n log10(cos theta) |  | Missing | Hansen, Phased Array Antennas, 2nd ed.; Mailloux, Phased Array Antenna Handbook (element-… |  | n/a |
| ANT-PAT-S672 | Satellite antenna patterns ITU-R S.672, S.1528 and earth-station non-GSO S.1428 patterns;… |  | Missing | Inventory ANT-PAT-02; I read F.699-6 and S.465/S.580. |  | n/a |
| ANT-POL-02 (SignalRange request) | Polarization mismatch |  | Missing | IEEE Std 145-2013 (polarization efficiency); Balanis ch. 2; Maral & Bousquet |  | n/a |
| ANT-POL-02-GEN | General polarization efficiency between two ellipses (wave AR, antenna AR, tilt, hand) |  | Missing | Stutzman ch. 4 / Ludwig 1973; inventory ANT-POL-02. rftk handles only an ideal circular w… |  | n/a |
| ANT-TEMP-01 | Antenna noise temperature at aperture (sky, spillover, ground) and transfer through feed … |  | Missing | Inventory ANT-TEMP-01 / NOISE-SYS-01; only skyNoiseTemperatureK and passiveLossNoiseTempe… |  | n/a |

## core

| Export or id | Quantity | Units | Status | Source | Evidence (published / analytical / regression) | Tolerance |
| --- | --- | --- | --- | --- | --- | --- |
| `BOLTZMANN_J_PER_K` | k = 1.380649e-23 J/K | K | Verified | SI 2019 definition (exact) | 0 / 1 / 0 | exact |
| `dbmToDbw` | dBm to dBW (-30) | dBW | Implemented | Definition: 10 log10 (power), 20 log10 (field). ITU-R V.574 is cited in docs/inventory (F… | 0 / 1 / 0 | toBeCloseTo 15 digits on 1.99526... |
| `dbmToWatts` | dBm to W |  | Implemented | Definition: 10 log10 (power), 20 log10 (field). ITU-R V.574 is cited in docs/inventory (F… | 0 / 1 / 0 | toBeCloseTo 15 digits on 1.99526... |
| `dbToFieldRatio` | dB to field ratio |  | Implemented | Definition: 10 log10 (power), 20 log10 (field). ITU-R V.574 is cited in docs/inventory (F… | 0 / 1 / 0 | toBeCloseTo 15 digits on 1.99526... |
| `dbToPowerRatio` | dB to power ratio |  | Implemented | Definition: 10 log10 (power), 20 log10 (field). ITU-R V.574 is cited in docs/inventory (F… | 0 / 1 / 0 | toBeCloseTo 15 digits on 1.99526... |
| `dbwToDbm` | dBW to dBm (+30) | dBm | Implemented | Definition: 10 log10 (power), 20 log10 (field). ITU-R V.574 is cited in docs/inventory (F… | 0 / 1 / 0 | toBeCloseTo 15 digits on 1.99526... |
| `dbwToWatts` | dBW to W |  | Implemented | Definition: 10 log10 (power), 20 log10 (field). ITU-R V.574 is cited in docs/inventory (F… | 0 / 1 / 0 | toBeCloseTo 15 digits on 1.99526... |
| `DEG_TO_RAD` | pi/180 |  | Verified | Math | 0 / 1 / 0 | exact |
| `dopplerShiftHz` | One-way non-relativistic Doppler shift, Hz (positive range rate = negative shift) | Hz | Implemented | NAWCWD TP 8347 (EW and Radar Systems Engineering Handbook, 4th ed. 2013), HQ sources/nawc… | 1 / 1 / 0 | none stated for a numeric value. |
| `fieldRatioToDb` | Field (voltage) ratio magnitude to dB, 20 log10\|r\| | dB | Implemented | Definition: 10 log10 (power), 20 log10 (field). ITU-R V.574 is cited in docs/inventory (F… | 0 / 1 / 0 | toBeCloseTo 15 digits on 1.99526... |
| `freeSpacePathLossDb` | Free-space path loss between isotropic antennas, dB | dB | Verified | ITU-R P.525-4 (2019) free-space basic transmission loss, 20 log10(4 pi d / lambda); equat… | 0 / 1 / 0 | abs 1e-10 dB, rel 1e-12: closed form against 40-digit refer… |
| `mismatchForResistiveLoad` | \|Gamma\| = \|ZL - Z0\|/(ZL + Z0) for a real load, with the derived mismatch set |  | Verified | Reflection/VSWR/return/mismatch relations: VSWR = (1+\|G\|)/(1-\|G\|), RL = -20 log\|G\|,… | 1 / 0 / 0 | abs 1e-10 / rel 1e-12 (exact rational values). |
| `mismatchFromReflection` | VSWR, return loss, mismatch loss, reflected fraction from \|Gamma\| |  | Implemented | Reflection/VSWR/return/mismatch relations: VSWR = (1+\|G\|)/(1-\|G\|), RL = -20 log\|G\|,… | 1 / 1 / 0 | 1e-10 on gamma/fraction/vswr |
| `powerRatioToDb` | Power ratio to dB | dB | Implemented | Definition: 10 log10 (power), 20 log10 (field). ITU-R V.574 is cited in docs/inventory (F… | 0 / 1 / 0 | toBeCloseTo 15 digits on 1.99526... |
| `REFERENCE_TEMPERATURE_K` | T0 = 290 K | K | Implemented | Comment cites 'IEEE Std 1983 definition of T0'; inventory cites P.372 | 0 / 1 / 0 | exact by convention |
| `reflectionFromVswr` | \|Gamma\| from VSWR |  | Verified | Reflection/VSWR/return/mismatch relations: VSWR = (1+\|G\|)/(1-\|G\|), RL = -20 log\|G\|,… | 1 / 1 / 0 | 15 digits |
| `requireFinite` | Domain guard helpers (throw RangeError subclass, never clamp) |  | Policy | Project policy |  | n/a |
| `requireNonNegative` | Domain guard helpers (throw RangeError subclass, never clamp) |  | Policy | Project policy |  | n/a |
| `requirePositive` | Domain guard helpers (throw RangeError subclass, never clamp) |  | Policy | Project policy |  | n/a |
| `requireRange` | Domain guard helpers (throw RangeError subclass, never clamp) |  | Policy | Project policy |  | n/a |
| `SPEED_OF_LIGHT_M_PER_S` | c = 299792458 m/s |  | Verified | SI definition (exact) | 0 / 1 / 0 | exact |
| `wattsToDbm` | W to dBm (+30 dB offset) | dBm | Implemented | Definition: 10 log10 (power), 20 log10 (field). ITU-R V.574 is cited in docs/inventory (F… | 0 / 1 / 0 | toBeCloseTo 15 digits on 1.99526... |
| `wattsToDbw` | W to dBW | dBW | Implemented | Definition: 10 log10 (power), 20 log10 (field). ITU-R V.574 is cited in docs/inventory (F… | 0 / 1 / 0 | toBeCloseTo 15 digits on 1.99526... |
| `wavelengthM` | Free-space wavelength c/f, m | m | Implemented | lambda = c/f with c = 299 792 458 m/s exact (SI definition, 2019 SI brochure). Same relat… | 0 / 1 / 0 | closed form |
| FUND-CONST-01 (SignalRange request) | T_CMB, mean radiating temperature, duplicate c |  | Missing | T_CMB: Fixsen 2009 (2.72548 K); T_mr: ITU-R P.618 sky-noise section and P.372 (clause to … |  | n/a |
| FUND-DB-02 (SignalRange request) | Power sum of dBm terms (incoherent, mW domain) |  | Missing | Inventory FUND-DB-02 not-started; only combinePhaseNoiseDbcHz and combineCarrierToNoiseDb… |  | n/a |

## filters

| Export or id | Quantity | Units | Status | Source | Evidence (published / analytical / regression) | Tolerance |
| --- | --- | --- | --- | --- | --- | --- |
| `bandpassTransmissionDb` | Net transmission = -insertion loss - Butterworth attenuation, dB | dB | Implemented | Definition; insertion loss is a caller-supplied datasheet value. | 0 / 1 / 0 | 1e-12 |
| `butterworthBandpassAttenuationDb` | Attenuation relative to centre 10 log10(1 + x^2n), dB | dB | Implemented | Butterworth, "On the Theory of Filter Amplifiers", Wireless Engineer 7, 1930; \|H\|^2 = 1… | 0 / 1 / 0 | 1e-12 |
| `butterworthBandpassPowerRatio` | Narrow-band Butterworth band-pass power transmission \|H\|^2 = 1/(1 + x^2n), x = (f - f0)… |  | Implemented | Butterworth, "On the Theory of Filter Amplifiers", Wireless Engineer 7, 1930; \|H\|^2 = 1… | 0 / 1 / 0 | 1e-12 relative (few ulp) |
| `butterworthEquivalentNoiseBandwidthHz` | Equivalent noise bandwidth of n-pole Butterworth band-pass W (pi/2n)/sin(pi/2n) | Hz | Verified | Closed form of the integral of 1/(1 + x^2n) over the real line = (pi/n)/sin(pi/2n) (stand… | 0 / 1 / 0 | 1e-12 |
| `butterworthFilteredNoisePowerW` | White thermal noise power k T ENBW G at the output of the filter |  | Verified | Nyquist/Johnson thermal noise N = k T B; filtered by ENBW (standard noise bandwidth defin… | 0 / 1 / 0 | 1e-12 |
| `butterworthRolloffDbPerDecade` | Asymptotic stop-band slope 20n dB/decade | dB | Verified | Butterworth: \|H\|^2 ~ x^-2n, i.e. 20 n dB per decade of amplitude, 6 n dB per octave. | 0 / 1 / 0 | 1e-3 dB (remainder 1e-4 relative at n=1) |
| `notchAttenuationDb` | Notch attenuation dB = -10 log10 notchPowerRatio | dB | Unverified | As notchPowerRatio | 0 / 1 / 0 | 1e-10 |
| `notchPowerRatio` | Notch power transmission 1 - (1 - 10^(-D/10)) B(f) |  | Unverified | No authoritative source: a "complement of the Butterworth shape" construction (code comme… | 0 / 1 / 0 | 1e-12 on the defined formula |
| `prepareButterworthBandpass` | Closure form of butterworthBandpassPowerRatio for sweeps/integrals |  | Implemented | Same as butterworthBandpassPowerRatio | 0 / 1 / 0 | exact (bit-identical) |
| `prepareNotch` | Closure form of notchPowerRatio |  | Unverified | As notchPowerRatio | 0 / 0 / 1 | exact |
| FILT-BUTTER-01-MISSING-6 | Exact band-pass response for wide fractional bandwidth; group delay |  | Missing | Pozar Microwave Engineering sec. 8.3 and 8.4; Zverev, Handbook of Filter Synthesis |  | n/a |

## instruments

| Export or id | Quantity | Units | Status | Source | Evidence (published / analytical / regression) | Tolerance |
| --- | --- | --- | --- | --- | --- | --- |
| `analyzerNoiseFloorDbm` | Analyzer noise power k T0 B + NF at its input in the noise bandwidth, dBm (true mean, bef… | dBm | Verified | Keysight AN 150 Spectrum Analysis Basics (5952-0292, Feb 2026 print) ch. 5, eq. DANL = kT… | 0 / 1 / 0 | 1e-5 dB (toBeCloseTo literal) |
| `channelPowerDbm` | Integrated channel power: 10 log10(sum(P_i) binSpacing / ENBW) | dBm | Verified | Keysight AN 150 Spectrum Analysis Basics (5952-0292, Feb 2026 print) section on channel p… | 0 / 1 / 0 | 1e-9 (Riemann sum) |
| `detectorNoiseBiasDb` | Mean reading bias of a detector on noise (sample/log-average -2.507 dB, power-average 0, … | dB | Implemented | Keysight AN 150 Spectrum Analysis Basics (5952-0292, Feb 2026 print) section "Noise as a … | 0 / 1 / 0 | 1e-9 dB (quadrature) |
| `displayedAverageNoiseLevelDbm` | Displayed average noise level = k T0 B + NF + detector bias, dBm | dBm | Verified | Keysight AN 150 Spectrum Analysis Basics (5952-0292, Feb 2026 print) ch. 5 (DANL, 2.5 dB … | 0 / 1 / 0 | 1e-12 |
| `GAUSSIAN_RBW_ENBW_FACTOR` | ENBW/RBW of a Gaussian RBW filter with -3 dB width RBW: sqrt(pi/(4 ln 2)) = 1.0645 |  | Verified | Keysight AN 150 Spectrum Analysis Basics (5952-0292, Feb 2026 print) ch. 5 "Sensitivity a… | 0 / 1 / 0 | exact to double precision |
| `gaussianRbwNoiseBandwidthHz` | ENBW of a Gaussian RBW filter = 1.0645 RBW, Hz | Hz | Implemented | Keysight AN 150 Spectrum Analysis Basics (5952-0292, Feb 2026 print) ch. 5; derivation ab… | 0 / 1 / 0 | 1e-12 |
| `gaussianRbwSignalReadingDbm` | Reading of a CW line or flat rectangular signal through a Gaussian RBW at an offset | dBm | Implemented | Keysight AN 150 Spectrum Analysis Basics (5952-0292, Feb 2026 print) ch. 2 (resolution, n… | 0 / 1 / 0 | 1e-9 |
| `LOG_DETECTED_NOISE_BIAS_DB` | Mean of 10 log10 of an exponentially distributed power relative to its mean: -10 log10(e)… |  | Verified | Keysight AN 150 Spectrum Analysis Basics (5952-0292, Feb 2026 print) section "Noise as a … | 1 / 1 / 1 | 1e-12 |
| `LOG_DETECTED_NOISE_STD_DB` | Std of 10 log10 of an Exp(1) power: 10 log10(e) pi/sqrt(6) = 5.570 dB |  | Verified | var(ln X) = pi^2/6 for X ~ Exp(1) (polygamma psi1(1) = pi^2/6); statistics of a log-detec… | 0 / 1 / 0 | 1e-6 |
| `logDetectedNoiseStdDb` | Std of the average of N independent log-detected noise samples = 5.570/sqrt(N) dB | dB | Implemented | Sum of N iid variables; AN150 section on video averaging notes averaging reduces display … | 0 / 1 / 0 | 1e-12 |
| `noiseDensityFromReadingDbmPerHz` | Noise PSD in dBm/Hz from a displayed noise reading: reading - bias - 10 log10(ENBW) | Hz | Verified | Keysight AN 150 Spectrum Analysis Basics (5952-0292, Feb 2026 print) (noise marker: corre… | 0 / 1 / 0 | 1e-12 |
| SA-CHPWR-01-MISSING-8 | OBW, ACPR, signal-plus-noise reading corrections |  | Missing | Keysight AN 150 Spectrum Analysis Basics (5952-0292, Feb 2026 print) ch. 5; ITU-R SM.328 … |  | n/a |
| SA-RBW-01-MISSING-7 | RBW filter shape alpha = 2.12, sweep time ST = k Span / RBW^2, VBW/RBW video averaging, p… |  | Missing | Keysight AN 150 Spectrum Analysis Basics (5952-0292, Feb 2026 print) ch. 2 (selectivity, … |  | n/a |
| SR-FEC-RS-01 (SignalRange request) | Reed-Solomon block failure probability from symbol error rate |  | Missing | Lin & Costello, Error Control Coding, ch. 7; CCSDS 131.0-B (RS(255,223)) |  | n/a |
| SR-SA-GAUSS-01 (SignalRange request) | Gaussian RBW response of a CW line and of a band-limited modulated carrier |  | Missing | Keysight Application Note 150 (RBW shape, ENBW = 1.0645 RBW is in rftk); Gaussian filter … |  | n/a |
| SR-SA-PN-01 (SignalRange request) | SSB phase noise skirt: flat to 10 kHz, -20 dB/decade, read in RBW ENBW |  | Missing | IEEE Std 1139-2008; Leeson 1966 |  | n/a |
| SR-SA-SWEEP-01 (SignalRange request) | Analyzer acquisition or sweep time |  | Missing | Keysight AN 150 (T_sweep ~ k span / RBW^2, k about 2 to 3 for Gaussian filters) |  | n/a |

## link

| Export or id | Quantity | Units | Status | Source | Evidence (published / analytical / regression) | Tolerance |
| --- | --- | --- | --- | --- | --- | --- |
| `BOLTZMANN_DBW_PER_K_HZ` | 10 log10(k), dBW/(K Hz) |  | Verified | k = 1.380649e-23 J/K exact (2019 SI); T0 = 290 K (IEEE standard noise-figure reference; a… | 0 / 1 / 0 | abs 1e-10, rel 1e-12. |
| `carrierToNoiseDb` | C/N = C/N0 - 10 log10(B) | dB | Implemented | Definition. | 0 / 1 / 0 | 1e-12. |
| `carrierToNoiseDensityDbHz` | C/N0 = C - 10 log10(k Tsys), dB-Hz | dB | Implemented | Standard link-budget definition; k exact. | 0 / 1 / 0 | n/a. |
| `carrierToNoisePlusInterference` | C/(N + sum I), linear |  | Implemented | Independent noise and interference powers add (standard). | 0 / 1 / 0 | 1e-12. |
| `carrierToNoisePlusInterferenceDb` | C/(N+I) in dB | dB | Implemented | As above. | 0 / 1 / 0 | 1e-12. |
| `cascadeNoise` | Friis noise-temperature cascade, total gain and Te |  | Verified | H. T. Friis, "Noise figures of radio receivers", Proc. IRE 32(7), 1944, Te = T1 + T2/G1 +… | 0 / 1 / 0 | abs 1e-10 / rel 1e-12. |
| `combineCarrierToNoiseDb` | Combine C/N, C/I, C/N0 in series: -10 log10(sum 10^(-x/10)) | dB | Verified | Standard reciprocal-sum (powers of independent noise add). Textbook link budgets. | 0 / 1 / 0 | abs 1e-10 / rel 1e-12. |
| `ebN0Db` | Eb/N0 = C/N0 - 10 log10(Rb) | dB | Implemented | Definition. | 0 / 0 / 2 | n/a. |
| `eirpDbw` | EIRP = P_tx - losses + G, dBW | dBW | Implemented | ITU Radio Regulations No. 1.161 (EIRP definition); TP 8347 uses Pt Gt in the signal-recei… | 0 / 1 / 0 | 1e-9 dB (hand calc). |
| `gOverTDbPerK` | G/T, dB/K | dB | Implemented | Definition G - 10 log10(Tsys), standard link-budget practice (Maral and Bousquet; Pratt). | 0 / 1 / 0 | n/a. |
| `interferencePowerInBandW` | Interferer power falling in a receiver passband, flat PSD, ideal brick-wall filter |  | Unverified | No citation. Modelling assumptions (flat PSD, brick-wall receiver) are stated in the docs… | 0 / 1 / 0 | exact arithmetic. |
| `intermodCarrierToNoiseDensityDbHz` | C/N0 of intermodulation noise: carrier EIRP - IM EIRP + 10 log10(B) | dB | Unverified | No citation. Treats IM products as flat noise over the transponder bandwidth (documented … | 0 / 1 / 0 | 1e-9 dB. |
| `linkCarrierToNoiseDensityDbHz` | One-hop C/N0 = EIRP - L_path - L_other + G/T - 10 log10(k) | dB | Implemented | Standard satellite link equation (Maral and Bousquet; Pratt et al.; ITU-R S.1432 style li… | 0 / 1 / 0 | 1e-9 dB. |
| `noiseDensityDbwPerHz` | Noise spectral density kT, dBW/Hz | Hz | Implemented | k = 1.380649e-23 J/K exact (2019 SI); T0 = 290 K (IEEE standard noise-figure reference; a… | 0 / 1 / 0 | n/a. |
| `noiseFigureDbToTemperatureK` | Noise figure to equivalent input noise temperature, Te = T0 (F - 1) | dB | Verified | IRE/IEEE noise figure definition with T0 = 290 K (standard; Friis, Proc. IRE 32(7), 1944)… | 0 / 1 / 0 | abs 1e-10 / rel 1e-12. |
| `noiseTemperatureKToNoiseFigureDb` | Noise temperature to noise figure, 10 log10(1 + Te/T0) | dB | Implemented | As above. | 0 / 0 / 1 | n/a. |
| `passiveLossNoiseTemperatureK` | Input-referred noise temperature of a matched passive loss, (L - 1) Tp |  | Verified | Standard attenuator noise model (Pozar, Microwave Engineering, noise section; ITU-R P.372… | 0 / 1 / 0 | abs 1e-10 / rel 1e-12. |
| `skyNoiseTemperatureK` | Antenna sky noise temperature through an absorbing medium, T = Tb 10^(-A/10) + Tm (1 - 10… |  | Verified | ITU-R P.618-14 section 3.2 (also numbered 2.5 in some editions; found in HQ itu-r-p618-14… | 0 / 1 / 0 | abs 1e-10 / rel 1e-12. |
| `spectralOverlapHz` | Overlap width of two bands, Hz | Hz | Implemented | Interval intersection (geometry). No RF standard required. | 0 / 1 / 0 | exact arithmetic. |
| `systemNoiseTemperatureK` | System noise temperature, antenna plus receiver at one plane |  | Implemented | Definition (Tsys = Ta + Te at the same reference plane; ITU-R P.372 / textbook link budge… | 0 / 1 / 0 | n/a. |
| `thermalNoisePowerW` | Thermal noise power kTB, W |  | Verified | k = 1.380649e-23 J/K exact (2019 SI); T0 = 290 K (IEEE standard noise-figure reference; a… | 0 / 1 / 0 | abs 1e-10 dB, rel 1e-12. |
| `transparentTransponderCn0DbHz` | End-to-end C/N0 of a bent-pipe link: reciprocal sum of uplink, IM and downlink | dB | Implemented | Standard series combination of noise densities (Maral and Bousquet; Pratt). Same operatio… | 0 / 1 / 0 | 1e-9 dB. |
| DOP-REL-01 | Relativistic and two-way Doppler, rate of change |  | Missing | TP 8347 Section 2-6 two-way forms (fD = 2 V f/c); relativistic exact form. |  | n/a |
| INTF-CNST-01 (SignalRange request) | Aggregate interference as noise temperature rise |  | Missing | ITU-R S.1432 / RR App. 8 (Delta T / T); dT = PSD / k |  | n/a |
| INTF-JS-02 (SignalRange request) | J/S from independent link budgets |  | Missing | Adamy, EW 101; Schleher, Electronic Warfare in the Information Age |  | n/a |
| LINE-COAX-01 (SignalRange request) | Coax loss vs frequency, reflection phasor sum |  | Missing | Pozar sec 2.3 (lossy line: Gamma(l) = Gamma_L exp(-2 alpha l) exp(-j 2 beta l)); catalogu… |  | n/a |
| LINE-PWR-01 (SignalRange request) | Power delivered through a lossy line to a mismatched load |  | Missing | Pozar sec 2.7: P_L = P_fwd 10^(-L/10) (1 - \|Gamma_L\|^2) for a matched source |  | n/a |
| LINK-AVAIL-01 (SignalRange request) | Availability and outage from rain statistics |  | Missing | ITU-R P.618-14 sec 2.2.1 (attenuation exceeded for p percent); inverse solves p for a giv… |  | n/a |
| NOISE-GAL-01 (SignalRange request) | Galactic noise temperature |  | Missing | ITU-R P.372-16 (galactic noise; clause cited by SR is sec 5 Fig 2, not checked here) |  | n/a |
| NOISE-MANMADE-02 (SignalRange request) | Man-made noise by environment |  | Missing | ITU-R P.372-16 man-made noise |  | n/a |
| NOISE-NF-CASCADE | Noise figure and IP3 cascades (NF, IIP3, OIP3 of cascaded stages) and OIP3 <-> P1dB |  | Missing | Cascade exists only in noise temperature; no cascaded intercept (Pozar, Cripps). |  | n/a |
| NOISE-RISE-01 (SignalRange request) | Noise rise dB <-> temperature |  | Missing | T_rise = T_sys (10^(r/10) - 1); r = 10 log(T_new/T_base) |  | n/a |
| NOISE-SKY-03 (SignalRange request) | Mean radiating temperature from surface temperature |  | Missing | ITU-R P.618-14 sec 3 / P.372 (T_mr as a function of surface temperature; confirm clause) |  | n/a |
| NOISE-SUN-01 (SignalRange request) | Sun and moon noise temperature |  | Missing | Kraus, Radio Astronomy; ITU-R P.372 (solar noise); T = S lambda^2 eta / (8 pi k) form |  | n/a |
| RF-ATTEN-01 (SignalRange request) | Passive components: attenuator, coupler, splitter, hybrid |  | Missing | Pozar ch. 7 (ideal coupler S-parameters, power division) |  | n/a |
| XPDR-FLUX-01 (SignalRange request) | Flux density <-> isotropic received power (SFD) |  | Missing | Maral & Bousquet: P_iso = Phi lambda^2/(4 pi); Elbert, Satellite Communications Handbook |  | n/a |
| XPDR-NOISE-01 | Uplink noise density referred to the isotropic plane, N0 = k/(G/T); saturation flux densi… |  | Missing | Inventory XPDR-NOISE-01, XPDR-EXT-01. |  | n/a |
| XPDR-OP-01 (SignalRange request) | Multi-carrier operating point: power sharing, IBO/OBO, C/IM, C/N0 combine |  | Missing | Maral & Bousquet transponder chapter; Saleh 1981 (rftk amplifier) |  | n/a |

## mixers

| Export or id | Quantity | Units | Status | Source | Evidence (published / analytical / regression) | Tolerance |
| --- | --- | --- | --- | --- | --- | --- |
| `downconvertIfFrequencyHz` | IF = \|RF - LO\| | Hz | Implemented | Ideal multiplier mixing, products at \|RF +- LO\| (and image 2 LO - RF): NAWCWD TP 8347 (… | 1 / 1 / 0 | exact for double arithmetic on integer Hz values. |
| `downconvertInvertsSpectrum` | Spectral inversion on down-conversion (LO above RF) |  | Implemented | Ideal multiplier mixing, products at \|RF +- LO\| (and image 2 LO - RF): NAWCWD TP 8347 (… | 1 / 1 / 0 | exact for double arithmetic on integer Hz values. |
| `effectiveLoFrequencyHz` | Effective LO = LO (1 + y) | Hz | Implemented | Ideal multiplier mixing, products at \|RF +- LO\| (and image 2 LO - RF): NAWCWD TP 8347 (… | 1 / 1 / 0 | exact for double arithmetic on integer Hz values. |
| `imageFrequencyHz` | Image frequency 2 LO - RF | Hz | Implemented | Ideal multiplier mixing, products at \|RF +- LO\| (and image 2 LO - RF): NAWCWD TP 8347 (… | 1 / 1 / 0 | exact for double arithmetic on integer Hz values. |
| `loFrequencyErrorHz` | Absolute LO error = fractional error x LO | Hz | Implemented | Ideal multiplier mixing, products at \|RF +- LO\| (and image 2 LO - RF): NAWCWD TP 8347 (… | 1 / 1 / 0 | exact for double arithmetic on integer Hz values. |
| `mixerSidebandFrequencyHz` | RF from IF and LO: LO + IF (upper) or LO - IF (lower) | Hz | Implemented | Ideal multiplier mixing, products at \|RF +- LO\| (and image 2 LO - RF): NAWCWD TP 8347 (… | 1 / 1 / 0 | exact for double arithmetic on integer Hz values. |
| `upconvertInvertsSpectrum` | Spectral inversion on up-conversion (lower sideband inverts) |  | Implemented | Ideal multiplier mixing, products at \|RF +- LO\| (and image 2 LO - RF): NAWCWD TP 8347 (… | 1 / 1 / 0 | exact for double arithmetic on integer Hz values. |
| MIX-IMAGE-01 (SignalRange request) | Mixer spurious products and image rejection |  | Missing | Pozar sec 7 (mixer spurs m LO +/- n RF); Maas, Microwave Mixers |  | n/a |
| MIX-SPUR-01 | Mixer spur table m LO +- n RF, image rejection and conversion loss |  | Missing | Inventory MIX-IMAGE-01; TP 8347 Table 1 gives rule-of-thumb spur suppression. |  | n/a |

## modem

| Export or id | Quantity | Units | Status | Source | Evidence (published / analytical / regression) | Tolerance |
| --- | --- | --- | --- | --- | --- | --- |
| `adcClippingSdrLinear` | Signal-to-distortion ratio (linear) of a zero-mean Gaussian composite hard-clipped at ful… |  | Verified | Bussgang theorem (Bussgang 1952; Price 1958 for Gaussian inputs); clipped-Gaussian moment… | 0 / 1 / 1 | 1e-6 relative to quadrature (Simpson error < 1e-9, extra ma… |
| `adcFullScaleSineSqnrDb` | Ideal SQNR of an N-bit converter for a full-scale sine: 6.0206 N + 1.7609 dB | dB | Verified | Widrow quantisation theory; IEEE Std 1241-2010 ideal-ADC reference; Kester, ADI MT-001 "T… | 1 / 1 / 0 | 0.0057 dB vs the rounded rule |
| `adcQuantizationSnrInBandDb` | Carrier-to-quantisation-noise ratio inside the symbol-rate bandwidth: level + SQNR + 10 l… | dB | Implemented | Widrow white-noise quantisation model; noise PSD uniform over fs/2 (Nyquist band); same r… | 0 / 1 / 0 | 1e-12 (float) |
| `bpskBitErrorRate` | Uncoded coherent BPSK BER Pb = Q(sqrt(2 Eb/N0)) |  | Verified | Proakis and Salehi, Digital Communications, 5th ed. (cited by code at chapter/section lev… | 0 / 1 / 0 | 1e-9 / 1e-12 |
| `cnDbFromEsN0Db` | C/N (dB) from Es/N0 (inverse) | dB | Verified | Definition. | 0 / 1 / 0 | 1e-12 |
| `codeRateValue` | Numeric code rate from "k/n" label |  | Verified | Definition (k/n). | 0 / 1 / 0 | exact |
| `combineSnrDb` | Combined SNR of independent noise/distortion terms: 1/SNR = sum 1/SNR_i (dB in/out) | dB | Verified | Definition (powers of independent uncorrelated impairments add). | 0 / 1 / 0 | 1e-12 |
| `demodFilterDistortion` | Decision-point SNR, signal, noise and ISI of an RRC carrier through arbitrary filter(s), … | s | Implemented | Nyquist-zone folding model; MMSE linear equaliser per Proakis and Salehi 5th ed. sec. 9.4… | 0 / 1 / 1 | 1e-9 to 1e-12 on analytical rows (test files) |
| `DVB_S2_BITS_PER_SYMBOL` | Bits per symbol of QPSK/8PSK/16APSK/32APSK (2,3,4,5) |  | Implemented | ETSI EN 302 307-1 V1.4.1 (2014-11) section 5.4 (constellation mapping): QPSK, 8PSK, 16APS… | 0 / 1 / 0 | exact integers |
| `DVB_S2_QEF_ES_N0_DB` | DVB-S2 ideal QEF Es/N0 (dB), PER 1e-7, AWGN, normal FECFRAME, 28 MODCODs | dB | Verified | ETSI EN 302 307-1 V1.4.1 (2014-11) section 6, Table 13, column "Ideal Es/No (dB) for FECF… | 1 / 1 / 0 | exact (0): Table 13 prints two decimals, values are exact d… |
| `dvbS2QefEsN0Db` | Table 13 Es/N0 lookup for a MODCOD | dB | Verified | ETSI EN 302 307-1 V1.4.1 (2014-11) Table 13 | 1 / 0 / 0 | exact |
| `ebN0DbFromEsN0Db` | Eb/N0 = Es/N0 - 10 log10(bits/symbol x code rate) | dB | Implemented | Definition for information bit energy; ETSI EN 302 307-1 V1.4.1 (2014-11) Table 13 note u… | 0 / 1 / 0 | 1e-12 |
| `erfc` | Complementary error function |  | Verified | Abramowitz and Stegun ch. 7 (7.1.5 series, 7.1.14 continued fraction); DLMF sec. 7.2, 7.9… | 3 / 3 / 0 | 1e-12 relative in test |
| `esN0DbFromCarrierPower` | Es/N0 = C/(N0 Rs) from carrier power and noise density in dBW and dBW/Hz | dB | Verified | Definition. | 0 / 1 / 0 | 1e-12 |
| `esN0DbFromCnDb` | Es/N0 (dB) = C/N + 10 log10(B_noise/Rs) | dB | Verified | Definition (C/N = C/(N0 B), Es/N0 = C/(N0 Rs)). | 0 / 1 / 0 | 1e-4 dB (rounded literal) |
| `esN0DbFromEbN0Db` | Es/N0 from Eb/N0 (inverse) | dB | Implemented | As ebN0DbFromEsN0Db | 0 / 1 / 0 | 1e-12 |
| `esN0PenaltyDb` | Es/N0 degradation (dB) from independent ADC distortion terms | dB | Verified | Definition: Es/N0 - combine(Es/N0, terms). | 0 / 1 / 1 | 1e-12 |
| `informationRateBps` | Information bit rate = Rs x bits/symbol x code rate |  | Implemented | Definition; ETSI EN 302 307-1 V1.4.1 (2014-11) spectral efficiency eta_tot includes frame… | 0 / 1 / 0 | exact |
| `matchedFilterNoiseBandwidthHz` | Equivalent noise bandwidth of the matched RRC filter = Rs for every roll-off | Hz | Verified | Parseval: integral of RC(f) df = Rs; Nyquist criterion (Proakis sec. 9.2). | 0 / 1 / 0 | 1e-9 |
| `mpskBitErrorRateApprox` | M-PSK Gray bit error rate ~ SER / log2 M |  | Implemented | Proakis and Salehi, Digital Communications, 5th ed. (cited by code at chapter/section lev… | 0 / 1 / 0 | n/a |
| `mpskSymbolErrorRateApprox` | M-PSK symbol error rate, nearest-neighbour approximation 2 Q(sqrt(2 Es/N0) sin(pi/M)) |  | Implemented | Proakis and Salehi, Digital Communications, 5th ed. (cited by code at chapter/section lev… | 0 / 1 / 0 | tests pin the formula, not its accuracy to the exact SER. O… |
| `occupiedBandwidthHz` | Occupied (null-to-null) bandwidth Rs(1 + a) | Hz | Verified | Proakis and Salehi, Digital Communications, 5th ed. (cited by code at chapter/section lev… | 0 / 2 / 0 | 1e-14 |
| `qFunction` | Gaussian tail Q(x) |  | Verified | Q(x) = erfc(x/sqrt 2)/2 (definition; Proakis ch. 4 / Sklar App. B). | 1 / 1 / 0 | 1e-9 relative (quantile precision) |
| `qpskBitErrorRate` | Uncoded Gray QPSK BER = Q(sqrt(Es/N0)) |  | Verified | Proakis and Salehi, Digital Communications, 5th ed. (cited by code at chapter/section lev… | 0 / 1 / 0 | 1e-12 |
| `qpskSymbolErrorRate` | Uncoded QPSK SER = 1 - (1 - Q(sqrt(Es/N0)))^2 |  | Verified | Proakis and Salehi, Digital Communications, 5th ed. (cited by code at chapter/section lev… | 0 / 1 / 0 | 1e-12 |
| `raisedCosineImpulse` | RC impulse response p(t) = sinc(x) cos(pi a x) / (1 - (2 a x)^2), x = t Rs |  | Verified | Proakis and Salehi, Digital Communications, 5th ed. (cited by code at chapter/section lev… | 0 / 1 / 0 | 1e-12 around the singularity guard |
| `raisedCosinePowerIntegralHz` | Integral of RC(f) between two offsets (closed form by skirt segment) | Hz | Verified | Analytical integral of the RC definition. | 0 / 1 / 0 | 1e-12 |
| `raisedCosineSpectrum` | Raised-cosine spectrum RC(f), unit peak |  | Verified | Proakis and Salehi, Digital Communications, 5th ed. (cited by code at chapter/section lev… | 0 / 1 / 0 | 1e-14 |
| `requiredCnDb` | Required C/N (dB) in a stated noise bandwidth from required Es/N0: C/N = Es/N0 - 10 log10… | dB | Verified | Definition: Es/N0 = (C/Rs)/(N/B) = C/N x B/Rs. Cross-check: EN 302 307-1 Table 13 note de… | 0 / 1 / 0 | 1e-5 dB (toBeCloseTo 5 digits): float + rounding of the quo… |
| `rootRaisedCosineImpulse` | Unit-energy RRC impulse response h(t) in 1/sqrt(s) | s | Verified | Proakis and Salehi, Digital Communications, 5th ed. (cited by code at chapter/section lev… | 0 / 1 / 0 | 1e-12 |
| `rootRaisedCosineSpectrum` | RRC amplitude response sqrt(RC(f)) |  | Verified | Proakis and Salehi, Digital Communications, 5th ed. (cited by code at chapter/section lev… | 0 / 1 / 0 | 1e-14 |
| `rootRaisedCosineUnitEnergySpectrum` | Unit-energy RRC amplitude spectrum sqrt(RC/Rs), 1/sqrt(Hz) | Hz | Verified | Parseval: integral of RC = Rs (see matchedFilterNoiseBandwidthHz). | 0 / 1 / 0 | 1e-6 (numerical integral) |
| `squareQamBitErrorRateApprox` | Square QAM Gray BER ~ SER / log2 M |  | Implemented | Proakis and Salehi, Digital Communications, 5th ed. (cited by code at chapter/section lev… | 0 / 1 / 0 | n/a |
| `squareQamSymbolErrorRate` | Square M-QAM SER: 1 - (1 - Pc)^2, Pc = 2(1 - 1/sqrt M) Q(sqrt(3 Es / ((M-1) N0))) |  | Verified | Proakis and Salehi, Digital Communications, 5th ed. (cited by code at chapter/section lev… | 0 / 1 / 0 | 1e-12 |
| `symbolRateFromOccupiedBandwidthHz` | Rs = B/(1 + a) | Hz | Verified | Inverse of occupiedBandwidthHz | 0 / 1 / 0 | 1e-14 |
| MODEM-FM-01 (SignalRange request) | Analog FM threshold, improvement, SSB/AM demodulation |  | Missing | Taub & Schilling; Couch (FM threshold, Carson bandwidth, improvement 3 beta^2 (beta + 1)) |  | n/a |
| MODEM-IQ-01 (SignalRange request) | Constellation noise sigma = 1/sqrt(2 Es/N0) |  | Missing | Proakis Digital Communications ch. 4 |  | n/a |
| RFTK-MODEM-BER-01-MISSING-3 | Uncoded SER of APSK rings (DVB-S2 16APSK, 32APSK) |  | Missing | DVB-S2 constellations in ETSI EN 302 307-1 V1.4.1 (2014-11) sec. 5.4.3 and 5.4.4 (ring ra… |  | n/a |
| RFTK-MODEM-MODCOD-01-MISSING-1 | Spectral efficiency per symbol rate for each MODCOD (normal FECFRAME, no pilots) and the … |  | Missing | ETSI EN 302 307-1 V1.4.1 (2014-11) Table 13 column "Spectral efficiency" and section 5.5 … |  | n/a |
| RFTK-MODEM-MODCOD-01-MISSING-2 | QEF thresholds for short frames, S2X MODCODs |  | Missing | ETSI EN 302 307-1 V1.4.1 (2014-11) section 6 (short frame +0.2 to 0.3 dB, no per-MODCOD f… |  | n/a |
| RFTK-MODEM-PER-01-MISSING-4 | Packet/frame error rate as function of Es/N0 near the threshold |  | Missing | None authoritative: EN 302 307-1 only gives the one point PER = 1e-7. TR 102 376 (guideli… |  | n/a |
| RFTK-MODEM-PULSE-01-MISSING-5 | Practical FIR RRC with finite span, DVB-S2 roll-off set |  | Missing | ETSI EN 302 307-1 V1.4.1 (2014-11) sec. 5.7 (0.35, 0.25, 0.20) |  | n/a |

## oscillator

| Export or id | Quantity | Units | Status | Source | Evidence (published / analytical / regression) | Tolerance |
| --- | --- | --- | --- | --- | --- | --- |
| `combinePhaseNoiseDbcHz` | Power sum of independent phase-noise levels, dBc/Hz | Hz | Implemented | Independent noise powers add (standard). | 0 / 0 / 1 | 1e-12. |
| `phaseNoiseResidualJitterRad2` | Integrated residual phase variance 2 int L(f) df over [f1, f2], rad^2, plateau plus 1/f^2… |  | Implemented | SSB phase-noise profile L(f) integrated as double-sideband phase variance sigma^2 = 2 int… | 0 / 1 / 0 | 1e-12 relative (float allowance for a few multiplications a… |
| `phaseNoiseSnrLimitDb` | SNR ceiling from residual phase jitter, -10 log10(sigma^2) | dB | Implemented | SSB phase-noise profile L(f) integrated as double-sideband phase variance sigma^2 = 2 int… | 0 / 1 / 0 | 1e-12. |
| LO-PN-03 | Multi-segment/measured phase-noise profile integration; phase noise to EVM/SNR beyond sma… |  | Missing | Only the plateau + 1/f^2 profile exists. |  | n/a |

## propagation

| Export or id | Quantity | Units | Status | Source | Evidence (published / analytical / regression) | Tolerance |
| --- | --- | --- | --- | --- | --- | --- |
| `P618_RAIN_EFFECTIVE_EARTH_RADIUS_KM` | Effective Earth radius used in the P.618-14 step 2 low-elevation slant path | km | Unverified | ITU-R P.618-14 section 2.2.1.1 step 2 (8500 km) | 0 / 0 / 0 | exact |
| `P618_RAIN_FREQUENCY_RANGE_GHZ` | Accepted frequency range [1, 55] GHz for the P.618-14 rain attenuation function | GHz | Unverified | ITU-R P.618-14 section 2.2.1.1 (domain stated in the code comment: up to 55 GHz) | 0 / 0 / 0 | exact |
| `P618_RAIN_PERCENT_RANGE` | Accepted exceedance-probability range [0.001, 5] percent for the P.618-14 rain attenuatio… | % | Unverified | ITU-R P.618-14 section 2.2.1.1 step 8 (0.001 to 5 percent) | 0 / 0 / 0 | exact |
| `P676_ANNEX2_ELEVATION_RANGE_DEG` | Approximate slant-path gas attenuation from surface conditions via equivalent heights h0,… | deg | Implemented | P.676-13 Annex 2 section 1 eq 28-38, Table 4 | 0 / 0 / 1 | abs/rel 1e-9 |
| `P676_ANNEX2_FREQUENCY_RANGE_GHZ` | Approximate slant-path gas attenuation from surface conditions via equivalent heights h0,… | GHz | Implemented | P.676-13 Annex 2 section 1 eq 28-38, Table 4 | 0 / 0 / 1 | abs/rel 1e-9 |
| `P676_FREQUENCY_RANGE_GHZ` | Accepted frequency range [1, 1000] GHz for the P.676-13 Annex 1 gas attenuation functions | GHz | Unverified | ITU-R P.676-13 Annex 1 (domain of the line-by-line method, 1-1000 GHz) | 0 / 0 / 0 | exact |
| `P835_GEOPOTENTIAL_TOP_GEOMETRIC_KM` | T, P, water-vapour density, vapour pressure, 0-100 km geometric height | km | Verified | P.835-6 section 1 eq 1-8 (as called by P.676-13) | 1 / 0 / 0 | abs 1e-14, rel 1e-10 |
| `P838_FREQUENCY_RANGE_GHZ` | k_H, k_V, alpha_H, alpha_V vs frequency, 1-1000 GHz | GHz | Verified | P.838-3 eq 2, 3, Tables 1-4 | 1 / 0 / 0 | workbook rows: abs 1e-14/1e-12, rel 1e-10. Table 5: rel 2e-… |
| `prepareSlantPathP676Annex1` | Slant-path gas attenuation A_gas through 922-layer ('fixed') or scaled (eq 16a-d) atmosph… |  | Verified | P.676-13 Annex 1 section 2.2.1 eq 13-19, 16a-d, 17, 18b, 19a | 1 / 1 / 0 | abs/rel 1e-9 slant |
| `radioRefractiveIndexP453` | n = 1 + N*1e-6, N = 77.6 Pd/T + 72 e/T + 3.75e5 e/T^2 |  | Verified | P.453-14 eq 2 (Ndry eq 3, Nwet eq 4) | 2 / 0 / 0 | abs 1e-14, rel 1e-10 |
| `rainAttenuationP618` | Rain attenuation exceeded for p% of an average year, steps 1-10 |  | Verified | P.618-14 section 2.2.1.1 eq 1-7 | 1 / 0 / 0 | rel 1e-10 |
| `rainCoefficientsP838` | k_H, k_V, alpha_H, alpha_V vs frequency, 1-1000 GHz |  | Verified | P.838-3 eq 2, 3, Tables 1-4 | 1 / 1 / 0 | workbook rows: abs 1e-14/1e-12, rel 1e-10. Table 5: rel 2e-… |
| `rainPolarizationCoefficientsP838` | k, alpha for elevation theta and tilt tau |  | Implemented | P.838-3 eq 4-5 | 1 / 1 / 0 | rel 1e-10 |
| `rainSlantPathLengthKmP618` | Slant path length Ls below rain height |  | Verified | P.618-14 section 2.2.1.1 step 2 (flat for >=5 deg, curved eq 2 below) | 1 / 1 / 0 | rel 1e-10 published |
| `referenceAtmosphereP835` | T, P, water-vapour density, vapour pressure, 0-100 km geometric height |  | Verified | P.835-6 section 1 eq 1-8 (as called by P.676-13) | 2 / 0 / 0 | abs 1e-14, rel 1e-10 |
| `SCINTILLATION_TURBULENCE_HEIGHT_M` | Tropospheric scintillation fade depth A(p), dB | m | Implemented | P.618-14 section 2.4.1 eq 43-49 | 0 / 0 / 1 | rel 1e-10 on the 48 rows |
| `scintillationFadeP618` | Tropospheric scintillation fade depth A(p), dB |  | Implemented | P.618-14 section 2.4.1 eq 43-49 | 1 / 1 / 0 | rel 1e-10 on the 48 rows |
| `scintillationPercentFactor` | a(p) time-percentage factor |  | Verified | P.618-14 eq 48 | 1 / 1 / 0 | rel 1e-10 |
| `slantPathGasAttenuationP676Annex1` | Slant-path gas attenuation A_gas through 922-layer ('fixed') or scaled (eq 16a-d) atmosph… |  | Verified | P.676-13 Annex 1 section 2.2.1 eq 13-19, 16a-d, 17, 18b, 19a | 3 / 3 / 0 | abs/rel 1e-9 slant |
| `slantPathGasAttenuationP676Annex2` | Approximate slant-path gas attenuation from surface conditions via equivalent heights h0,… |  | Implemented | P.676-13 Annex 2 section 1 eq 28-38, Table 4 | 1 / 1 / 0 | abs/rel 1e-9 |
| `SMOOTH_EARTH_DEFAULT_RADIUS_KM` | Effective and geometric earth radii | km | Implemented | P.526-16 (ae = 8500 km for k=4/3 median; 6371 km); P.834 for k | 0 / 0 / 1 | exact |
| `SMOOTH_EARTH_GEOMETRIC_RADIUS_KM` | Effective and geometric earth radii | km | Implemented | P.526-16 (ae = 8500 km for k=4/3 median; 6371 km); P.834 for k | 0 / 0 / 1 | exact |
| `smoothEarthBeta` | beta (1 for horizontal; from K for vertical) |  | Verified | P.526-16 eq 16 | 1 / 0 / 0 | 1e-4 dB downstream |
| `smoothEarthDiffractionLossDb` | Smooth-spherical-Earth diffraction loss, 10 MHz upward | dB | Verified | P.526-16 section 3.2 eq 21-25 (with 3.1.1 eq 13-19) | 1 / 1 / 0 | trans-horizon 1e-4 dB, LoS 1e-3 dB (cross-edition effects o… |
| `smoothEarthDistanceTermDb` | F(X) distance term | dB | Verified | P.526-16 eq 17a/17b | 0 / 1 / 0 | 1e-10 analytical |
| `smoothEarthFirstTermLossDb` | First-term loss | dB | Verified | P.526-16 eq 13 | 0 / 1 / 0 | 1e-4 dB |
| `smoothEarthFirstTermMinDistanceKm` | Minimum distance d_min for first-term method | km | Verified | P.526-16 eq 19a-e | 1 / 0 / 0 | 1e-3 dB |
| `smoothEarthHeightGainDb` | G(Y) height gain with floor 2+20log10K | dB | Verified | P.526-16 eq 18-18b | 0 / 1 / 0 | 1e-4 dB downstream |
| `smoothEarthSurfaceAdmittance` | Normalised surface admittance K |  | Implemented | P.526-16 eq 11a/12a | 1 / 0 / 0 | see PROP-DIFF-01 |
| `specificGasAttenuationP676` | Oxygen + water-vapour specific attenuation gamma_o, gamma_w (dB/km), 1-1000 GHz | dB/km | Verified | P.676-13 Annex 1 eq 1-9, Tables 1-2 (44 O2 + 35 H2O lines) | 2 / 2 / 0 | abs 1e-14/1e-12, rel 1e-10 (reproduce a closed form in doub… |
| `specificRainAttenuationP838` | gamma_R = k R^alpha (dB/km) | dB/km | Verified | P.838-3 eq 1 | 1 / 0 / 0 | rel 1e-10 |
| `vapourPressureHPa` | e = rho*T/216.7 |  | Verified | P.676-13 eq 4; P.453-14 eq 8 form | 2 / 0 / 0 | rel 1e-10 (double reproduction of closed form) |
| PROP-CLOUD-01 (SignalRange request) | Cloud attenuation |  | Missing | P.840-9 |  | n/a |
| PROP-DEPOL-01 (SignalRange request) | Rain and ice depolarisation XPD |  | Missing | ITU-R P.618-14 sec 4.1 |  | n/a |
| PROP-DOPPLER-02 (SignalRange request) | TDOA / FDOA forward model for two-satellite geolocation |  | Missing | Ho & Chan, IEEE Trans. Signal Processing 1993 (TDOA/FDOA); Torrieri, IEEE Trans. AES 1984… |  | n/a |
| PROP-GAS-MISS-01 | Gas attenuation for negative apparent elevation |  | Missing | P.676-13 Annex 1 2.2.2 |  | n/a |
| PROP-GAS-MISS-02 | Statistical gas attenuation for % time |  | Missing | P.676-13 Annex 2 section 2; P.2145 maps |  | n/a |
| PROP-HF-02 (SignalRange request) | HF sky-wave basic transmission loss, MUF, D-layer absorption; ground-wave loss |  | Missing | ITU-R P.533-14 (HF sky-wave), P.368-10 (ground-wave), P.1239 (ionosphere reference), P.37… |  | n/a |
| PROP-MISS-DIFF | Terrain diffraction |  | Missing | P.526-16 sections 4-5; P.1812, P.452 |  | n/a |
| PROP-RAIN-03 (SignalRange request) | Instantaneous rain-cell path factor: 1/(1 + L_G/(35 exp(-0.015 R))) |  | Missing | The 35 exp(-0.015 R0.01) form is the terrestrial reduction factor of ITU-R P.530 (sec 2.4… |  | n/a |
| PROP-RAIN-04 (SignalRange request) | R0.01 map, rain height, station terrain |  | Missing | ITU-R P.837-7 (R0.01 digital maps), P.839-4 (rain height), P.1511 (topography), P.453 (re… |  | n/a |
| PROP-RAIN-MISS-01 | Map-driven inputs and extensions |  | Missing | P.839-4, P.837-8, P.618-14 2.2.2-2.2.4, 2.4-ish |  | n/a |
| PROP-SCINT-MISS-01 | Multipath/shallow fading, total attenuation 2.5, cross-polarisation |  | Missing | P.618-14 2.4.2, 2.5, 4.1 |  | n/a |
| PROP-TERR-01 (SignalRange request) | Terrestrial link: FSPL + radio horizon + beyond-horizon loss |  | Missing | Radio horizon d = sqrt(2 k a h) (k = 4/3 gives 4.12 km per sqrt(m)); diffraction ITU-R P.… |  | n/a |
| PROP-TOTAL-01 (SignalRange request) | Total tropospheric attenuation |  | Missing | ITU-R P.618-14 sec 2.5 (A_T = A_G + sqrt((A_R + A_C)^2 + A_S^2) with a common exceedance … |  | n/a |

