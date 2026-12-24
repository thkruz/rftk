# Changelog

## Unreleased

### Added: `@rftk/fec` (Experimental), error correction and checksums

New private package `packages/fec`. Pure functions, no I/O. The published npm package does not change.

- `Crc`: any CRC of 1 to 32 bits in the CRC RevEng parameter model, over bytes or single bits, with 21 named algorithms.
- `ReedSolomon`: systematic codes over GF(4) to GF(256) with any first root and root spacing, shortened words, and decoding of errors and erasures. `CCSDS_RS_255_223` and the CCSDS dual basis conversions.
- `convolutionalEncode`, `ViterbiDecoder`, `viterbiDecode`: rate 1/n codes of constraint length 2 to 9 with soft decisions, for streams and blocks. `CCSDS_K7_RATE_HALF`.
- `pnpm test:dsp` runs its tests.

## 0.2.1 (2026-12-22)

No change to the library code or its API. This is the first release published from GitHub Actions through npm trusted publishing, so the package carries npm provenance.

## 0.2.0 (2026-12-22)

The npm package is `@thkruz/rftk`. npm does not accept the unscoped name `rftk` because it is too similar to existing packages.

### Fixed: HackRF One WebUSB driver meets a receive-only requirement (guard, attach order, antenna power)

- Added exports `assertHackrfReceiveOnlyWrite`, `assertHackrfReceiveOnlyRead`, `HACKRF_ONE_BOARD_IDS`, and types `HackrfSafetyStatus`, `HackrfModeObserved`, `HackrfModeOutcome`, `HackrfReceiveOutcome`, `HackrfCommandOutcome`, `HackrfExitOutcome`, `HackrfExitConfirm`. Added `HackrfWebusbSource.safety` and `.serial`, options `requiredSerial`, `modePollMs`, `modeTimeoutMs`, `controlTimeoutMs`, optional `UsbDeviceLike.deviceVersionMajor/Minor/Subminor`, and `info.hardware` fields `modeObserved`, `antennaPowerOff`, `antennaPowerVerified`, `ampOff`, `ampVerified`. `info.hardware.ampEnabled` stays and only says the driver never enables the amp.
- Antenna power: on USB API 1.08 or later the firmware's per-direction bias tee option (request 48) is cleared for OFF, RX and TX (value 0x1B6) before the first OFF write. The antenna-off write follows each confirmed mode, so it is the last word.

**Behaviour change** (a consumer can see each of these):

- `start()` now refuses, before sending anything: a device that does not report its USB API version, a USB API below 1.06, and a board id other than 2 or 4. A refused board gets only the interface release.
- `start()` now fails when the radio's mode cannot be read back, and when the antenna power option cannot be cleared on USB API 1.08 or later (failure or timeout). A brief powered interval on mode entry cannot be excluded in that case, which is why it refuses.
- `retune`, `setSampleRate` and `setGain` throw `UnsupportedOperation` while `start()` is in progress. `running` is true only after OFF and receive are confirmed. A setter whose transfer fails restores the previous value.
- Every control transfer and the interface release has a timeout (`controlTimeoutMs`, default 5000 ms). A timeout is a failed step reported as `'timed-out'`.
- The first write after claiming is the option-clear on 1.08 or later, otherwise mode OFF; antenna power is commanded off after each confirmed mode and at stop. A read-loop error, a failed start and stop all run the same exit: option-clear, OFF, read back, antenna off, release.
- New safety fields: `antennaOption` (values 'not-sent', 'commanded', 'unsupported', 'failed', 'timed-out'; the all-direction clear), `lastExitOption`, `lastExitOffConfirmed`; `lastExitAntennaOff` has a value `'sent-order-unconfirmed'` for an antenna-off that the firmware may have undone.

What is reported is what was commanded and what the firmware's mode read-back showed, not the voltage on the connector. Fake device only; no real HackRF was used. Mutation record: `packages/iq-sources/MUTATIONS-hackrf.md`.

### Breaking: RTL-SDR WebUSB driver is receive-only at the register level (Phase 54c)

- `RtlsdrWebusbSource.setGpio(pin, on)` is removed. Nothing in rftk called it. The only GPIO operation left is `forceBiasTeeOff()`, which clears GPO bit 0 and reads it back; there is no way to turn the bias tee on. `forceBiasTeeOff()` while stopped now throws `UnsupportedOperation` instead of doing nothing.
- Every control write goes through `assertReceiveOnlyWrite` (exported). It refuses: a wValue or wIndex that is not an integer in 0..0xffff, or a data byte that is not an integer in 0..0xff; any write to GPO (0x3001) that sets bit 0, or a bit not observed high; a GPOE (0x3003) or GPD (0x3004) write that changes a pin to an output while its GPO bit is or may be high; any system-block write other than DEMOD_CTL (0x3000), DEMOD_CTL_1 (0x300b) and those three (so GP_CFG0/GP_CFG1 0x3007 and 0x3008 and the rest are refused); and any I2C write to 0xa0 to 0xaf (the EEPROM that holds the "force bias tee" flag). All with `UnsupportedOperation`. The tracked GPIO knowledge is forgotten at start, on a failed start and at stop.
- At start the driver reads GPO as early as the init order allows (after the first dummy write, again after baseband init, and again in the failure path of any failed start, a tuner probe failure included) and reports `biasTeeObserved` (`'off' | 'on' | 'unknown'`) and `biasTeeForcedOff` in `info.hardware`; `biasTee: boolean` (software memory) is removed. `biasTeeForcedOff` is `'not-checked' | 'not-needed' | 'verified' | 'unverified' | 'still-on'` (it was a boolean in an earlier draft) and is reset at every start. If bit 0 reads high, only bit 0 is cleared (`gpo & ~1`) and read back; the start fails if the read-back is unavailable (`unverified`) or still shows bit 0 high (`still-on`). If GPO cannot be read at all, no write is made (nothing is known about the other pins) and the start fails: unplug the radio to clear the bias tee. A failed start's error message ends with the observed state and the outcome.
- What is reported is the GPO register latch, not the voltage on the connector. Some dongles have an always-on or hard-wired bias tee that no register controls; this driver cannot see or switch those off.
- Known limitation: GPIO control is removed, so the KerberosSDR noise source (GPIO 0) and GPIO-switched features on other dongles are not available through this driver.

### Changed: validation tooling no longer contains a live generator path (repo-internal)

Repo-internal change to `validation/hw`. Nothing published changes: the npm package ships `dist`, `LICENSE`, `NOTICE` and `README.md` only, and `validation/` is in neither `files` nor `exports`.

- Removed `validation/hw/tinysa-port.ts` (`openFilePort`); from `tinysa.ts`: `TinySa`, `SerialLink`, `PROMPT`, `cmd`; from `round2.ts`: `runPlan`, `RunOptions`, `Capture`. Last present in commit f7dd0b3.
- `checkSafety` now refuses a setting with any required property missing, undefined, null, non-finite or not a number. It validates a declared plan and is not evidence of wiring.
- `pnpm hw:round2` only prints the plan and the safety verdict per point. `--port`, `--rtl-sdr`, `--out`, `--settle-ms` are refused and `RTL_SDR_BIN` is no longer read. Added `pointMeta` and `printPlan`.
- A test fails if a file under `validation/hw` imports child_process (outside a named allow-list), a socket, serial or USB module, or names a serial device path. Mutation record: `validation/hw/MUTATIONS.md`.

### Added: `@rftk/network` (Experimental), offline network-analyzer data

New private package `packages/network`. Pure data and arithmetic, no device, serial, file-system or network access (an import-graph test enforces it).

- `NetworkTrace` and `createNetworkTrace`: strictly increasing frequencies, real positive reference impedance, one or two ports, per-channel complex arrays that are present or absent (never zero-filled), a present-channel set, per-point validity with a reason, explicit port orientation, and `channelsDeclared`. At most 20000 points.
- Touchstone version 1 reader and writer (`.s1p`, `.s2p`; Hz to GHz, RI, MA, DB, R). Errors name the line. Rejects Y/Z/H/G, version 2 keywords, noise blocks, a second or late option line, non-finite and non-numeric tokens, wrong counts, non-increasing frequencies and oversize input (8 MiB, 20000 points, checked before allocation). The writer refuses a two-port file unless all four channels are present. `measuredChannels` drops the columns an instrument did not measure and marks them absent; `channelsAllZero` warns about undeclared all-zero columns.
- Native JSON `rftk.network-trace/1` for partial traces; rejects unknown schema versions and unknown fields.
- Exact-sample `sampleAt` (no interpolation, extrapolation or nearest sample), insertion loss, return loss, SWR and input impedance with explicit null, matched, infinite, open and non-passive results, matched small-signal tone application, a two-tone helper that returns the change in wanted-to-interferer ratio, and a bridge to the four-term `two-port-sparam` that never infers S12 from S21 or S22 from S11.
- Review fixes: the two-port bridge refuses a trace whose channels are not declared measured and returns the reference impedance; `channelsDeclared` defaults to false (constructor and JSON); traces are registered so only `createNetworkTrace` and the parsers make one; the number-token pattern is linear and number tokens are capped at 64 characters; value counts are bounded per line; errors echo at most 40 characters of input; angles above 1e6 degrees and DB outside +-2000 are refused naming the line; the passivity decision uses one |S11| definition.
- Evidence: `validation/reference/network-touchstone.py` (NumPy only) writes the expected values and golden fixtures; 20 hand-seeded mutations and a scoped Stryker run are recorded in `packages/network/MUTATIONS.md`. Added to `test:dsp`. Bibliography entry `ibis-touchstone-2-0`.

### Changed: rx-frontend (Experimental) takes the bench measurement of 2026-12-18

Numbers come from a bench measurement, 2026-12-18, one RTL-SDR Blog V3 unit, signal generator through a 30 dB attenuator, about +/-2 dB absolute, and a terminated-input run on the same unit. Still Experimental, still modelled.

- Gain labels now mean the measured gain of each step (`measuredGainDb`, new `stepGainDb(profile, i)`); labels 43.9/44.5 and 48.0/49.6 are equal. Before, the label was used as dB.
- Full scale: a tone of P dBm at 100 MHz, label 19.7 now reads P + 42.9 dBFS (about +/-2 dB). The anchor moved from -40.6 dBm (assumed) to -19.50 dBm at the lowest step at 100 MHz. Levels shift accordingly.
- Full scale includes a frequency response (30 to 340 MHz measured, end values held; `fullScale().responseExtrapolated` marks held values). The table includes the generator's own flatness.
- Noise: the own-noise floor is a table over frequency and measured gain (`ownNoise`), not one 435 MHz line. `frontEndFloorDbfsHz` and `receiverFloorDbfsHz` take an optional `centreHz` (default 435 MHz). The profile's `receiverFloorDbfsHz` and `adcFloorDbfsHz` (-108.0) changed.
- The 216.2 kHz spur near 50 MHz is removed (no line there in the terminated run).
- Clip: the default `adcClipLevel` is 1.17 (single tone, bench sweep) instead of 0.9. The earlier fit (one FM station plus assumed-white content, antenna) stays selectable with `clip: 'broadband'` (`adcClipLevelBroadband` = 0.9).
- The earlier profile is kept as `RTLSDR_BLOG_V3_ANTENNA_2026_12_17`.

### Added: rx-frontend internal spurs

- Four fixed internal lines (446.400, 445.503, 1419.51, 1699.2 MHz) with measured height over the floor per gain, present only inside the passband, seeded phase; direct-sampling lines at +/- one eighth of the sample rate. New profile fields `fixedSpurs`, `directSpurs`, `frequencyResponse`, `ownNoise`, `measuredGainDb`; exports `ownNoiseTotalDbfsHz`, `ownNoiseExcessDbfsHz`, `spurHeightDb`, `spurPowerDbfs`, `responseDbAt`.

### Fixed: elliptic accuracy near unit modulus, elliptic stop-band overflow, extreme-scale filter inputs

- `ellipticLowpassPowerRatio`, `ellipticLowpassPhaseRad`, `ellipticLowpassGroupDelayS`, `ellipticLowpassStopbandGeometry`, `ellipticBandstopPowerRatio`: the degree-equation modulus was taken from a nome series truncated at 7 terms, which does not converge when the modulus is near 1 (order 13, Rp 1 dB, Rs 3 dB gave m = 0.9999999994 instead of 0.99999999999985 and an edge power of 0.7203 instead of 0.7943). The modulus now comes from the complementary nome, 1 - m is kept exactly, and zero and pole distances to the pass-band edge are carried in a cancellation-free form. Checked against a 60-digit mpmath solution on orders 1 to 30 and 61 ripple and rejection pairs (edge, nearby frequencies, phase, delay): at most 5e-11 relative error. Designs whose transition band is below the binary64 unit roundoff (1 - m not above 2^-52, for example order 30, Rp 2 dB, Rs 3 dB) now throw `RftkDomainError`. Values at ordinary orders 1 to 10 change by up to the old error (largest 0.15 relative at the edge, for narrow transition bands).
- `ellipticLowpassPowerRatio` no longer returns NaN far into the stop band (order 30, Rp 1 dB, Rs 60 dB at 1 MHz now gives 9.9999999996739e-7); above a normalised frequency of 2 the reciprocal form is used.
- Band-stop, band-pass edge, notch and band-pass group delay formulas are evaluated on frequencies divided by a common power of two, so they hold at every representable scale (`bandpassEdges`, `notchPowerRatio`, `finiteDepthNotchPowerRatio`, the band-stop power ratios, `butterworthBandpassGroupDelayS`, `chebyshevBandpassGroupDelayS`). Results at ordinary scales are unchanged.
- The ladder prototype, Butterworth band-stop LC, Butterworth and Chebyshev band-pass delay and Chebyshev II orders are limited to 1 000 000 and must be safe integers; larger orders throw `RftkDomainError` instead of stalling.

### Fixed: log-domain sums and formulas no longer overflow

- `combinePhaseNoiseDbcHz`, `combineSnrDb`, `combineCarrierToNoiseDb`, `signalPlusNoiseReadingDbm` and `signalPowerFromReadingDbm` reference their sums to the largest level (new internal `core/log-sum`), so a single level of -4000 dBc/Hz or 4000 dB returns itself (it returned -Infinity or Infinity) and two -4000 dBm powers sum to -3996.9897 dBm. `freeSpacePathLossDb` sums logarithms (1e155 m at 1e155 Hz gives 6052.4478 dB, was Infinity) and `ruzeLossDb` uses 10 x^2 log10(e) directly (100 GHz, 0.01 m rms gives 7630.6693 dB, was Infinity).

### Fixed: small dB differences keep their precision

- `teeAttenuatorPad`, `piAttenuatorPad` (hyperbolic forms tanh, sinh), `couplerThroughLossDb`, `noiseFigureDbToTemperatureK`, `noiseTemperatureKToNoiseFigureDb`, `passiveLossNoiseTemperatureK`, `noiseRiseDb`, `addedNoiseTemperatureForRiseK`, `imageRejectionRatioDb`, `signalPowerFromReadingDbm` and `mismatchFromReflection` use expm1 and log1p. At 1e-16 dB the pads were 0 and Infinity ohm, the noise temperature 0 K, the image rejection Infinity (now 344.797 dB at zero phase error), the recovered signal -Infinity (now -166.378 dBm) and the mismatch loss at |Gamma| = 1e-9 was 0 (now 4.34e-18 dB).

### Fixed: narrow-interval phase-noise integration

- `phaseNoiseResidualJitterRad2`, `phaseNoiseProfileResidualJitterRad2` and `phaseNoiseProfileSsbPowerDbc` keep their precision over an interval that is tiny against its offset: the 1/f^2 term uses the endpoint difference (upper - lower)/(lower upper), and the profile integral uses `log1p` of the endpoint difference and `expm1(t)/t` for every nonzero exponent. A 1e-9 Hz band at 1e6 Hz, -80 dBc/Hz, was 1.05% (1/f^2) and 6.0% (flat profile) off the 60-digit value and now agrees within 1e-13.

### Fixed: Bessel numerics and Chebyshev II at extreme ratios

- `besselLowpassPowerRatio`, `besselLowpassPhaseRad`, `besselLowpassGroupDelayS`: the poles are now polished with Newton steps in double-double arithmetic. The reverse Bessel roots are ill-conditioned and plain double Aberth iteration left relative root errors up to 1.6e-7, so DC power was off by 3e-11 at order 13, 2e-9 at order 15 and 2e-7 at order 20 (up to 6e-6 in power with the magnitude normalisation). Every order 1 to 20 and normalisation is now within 3e-14 of a 60-digit reference.
- `besselBandstopPowerRatio` accepts orders 1 to 20 (the cap of 12 is lifted; orders above 20 are still refused).
- `chebyshevIILowpassPowerRatio` no longer returns NaN for a frequency ratio below about 1e-155 (order 1), 1e-77 (order 2) or 1e-31 (order 5); it returns the limit 1.

### Added: band-stop magnitude responses (FILT-BUTTER-01-MISSING-9)

- `butterworthBandstopPowerRatio(params)`, `butterworthBandstopAttenuationDb(params)`, `chebyshevBandstopPowerRatio(params)`,
  `chebyshevIIBandstopPowerRatio(params)`, `besselBandstopPowerRatio(params)` (orders 1 to 12) and
  `ellipticBandstopPowerRatio(params)`; types `ButterworthBandstopParams`, `ChebyshevBandstopParams`,
  `ChebyshevIIBandstopParams`, `BesselBandstopParams`, `EllipticBandstopParams`. The prototype magnitude at
  `Omega = B f / |f0^2 - f^2|` (Chatterjee section 8.4.1 low-pass to band-stop mapping), same parameters as the band-pass
  functions. Verified against 60-digit mpmath designs, the SciPy 1.15.3 published band-stop examples (Chebyshev I, II,
  elliptic), the gsignal Bessel example and the Example 8.6 ladder. The printed Chebyshev II coefficients are limited by their
  own 16-digit rounding (3e-9 at the edges); see `docs/validation/derivations.md#bandstop-response-conditioning`.

### Added: finite-Q LC ladders (FILT-BUTTER-01-MISSING-7)

- `lowpassLcLadder(params)`, `butterworthLowpassLc(params)`, `inductorSeriesResistanceOhm(params)`,
  `capacitorShuntConductanceS(params)`, `lossyLcPowerTransmission(params)`; type `FiniteQLcBranch`. A fixed series resistance
  R = w0 L / Q per inductor and a fixed parallel conductance G = w0 C / Q per capacitor, from the unloaded Q at a
  caller-given reference frequency (Steer section 5.2.2; Robertson, Simple Discrete-Time Modeling of Lossy LC Filters).
  Works on low-pass ladders and on `BandstopLcBranch` ladders. Verified against the Robertson fifth-order Butterworth
  example and a 40-digit mpmath script. The middle capacitor printed there (31.8 pF) is a suspected publication error; the
  exact value is 318.3 pF. Frequency-dependent loss and predistortion stay FILT-BUTTER-01-MISSING-8.

### Added: band-stop LC ladder (FILT-BUTTER-01-MISSING-6)

- `lowpassToBandstopLc(params)`, `butterworthBandstopLc(params)`, `butterworthPrototypeElements(order)`,
  `bandstopLcPowerTransmission(params)`; types `BandstopLcBranch`, `BandstopLcParams`, `LcFirstElement`. Low-pass to band-stop
  element transformation of a doubly terminated LC ladder (Chatterjee section 8.4.1) with its ABCD response. Verified against
  Example 8.6 (eight printed values, all equal to the exact values rounded to the printed digits) and a 40-digit mpmath script.

### Breaking: ITU runtime coefficient tables are caller-supplied (owner decision 2026-12-16)

The P.372-18 `Tmr_approx.txt` coefficients (399 rows) and the P.676-13 Part 2 K_V coefficients (699 rows) are no longer in the
source or the package. The mathematics is unchanged; the tables become an explicit argument (see `docs/data-providers.md`).
There is no default table: a missing table throws `RftkDomainError` naming it, and a frequency outside the table's range
throws instead of extrapolating. Obtain the files from the Recommendations and pass them in.

- `meanRadiatingTemperatureP372(input)`: `input` is now a union on `weather`. For `weather: 'clear'` the new field
  `table: P372TmrTable` is required; for `'rain'` it is optional and unused (275 K).
- `waterVapourStatisticalAttenuationP676Annex2(input)`: `WaterVapourStatisticalAnnex2Input` gains the required field
  `kvTable: P676Part2KvTable`.
- `slantPathGasAttenuationStatisticalP676Annex2(input)`: `GasStatisticalAnnex2Input` gains the required field
  `kvTable: P676Part2KvTable`. `oxygenStatisticalAttenuationP676Annex2` is unchanged (it uses the Part 1 `h0` table, which stays).
- Removed from the source: `P372_TMR_COEFFICIENTS` (`src/link/p372-18-tmr-table.ts`, was internal, not exported from the package
  entry) and `WATER_VAPOUR_KV_COEFFICIENTS` (`src/propagation/p676-13-tables.ts`, internal).
- New exports: `P372TmrTable`, `P372_TMR_TABLE_SPEC`, `parseP372TmrTable`, `validateP372TmrTable`, `P676Part2KvTable`,
  `P676_PART2_KV_TABLE_SPEC`, `parseP676Part2KvTable`, `validateP676Part2KvTable`, `FrequencyCoefficientTable`,
  `FrequencyTableSpec`, `parseFrequencyTable`, `validateFrequencyTable`, `interpolateFrequencyTable`; new Node-only subpath
  `rftk/itu-tables-node` with `readP372TmrTable(path)` and `readP676Part2KvTable(path)`.
- The git history, tags and published packages before this change still contain the tables; this change does not rewrite them.

### Breaking: P.676-13 line tables and h0 coefficients are caller-supplied (owner decision 2026-12-16)

The 779 rows of `src/propagation/p676-13-tables.ts` (44 oxygen lines, 35 water vapour lines, 700 h0 coefficient rows, transcribed
from ITU-Rpy) are no longer in the source or the package; the file is deleted. The mathematics is unchanged. Two kinds of
data, kept apart: the Annex 1 spectral line tables (`lines: P676LineTables`, own schema and parsers) and the Annex 2 h0
coefficient table (`h0Table: P676H0Table`, a frequency-keyed coefficient table like the K_V table). A missing table
throws `RftkDomainError` naming it; an h0 frequency outside the supplied table throws instead of extrapolating. Obtain the
data (Recommendation tables, or ITU-Rpy's `v13_lines_*.txt` and `v13_h0_coefficients.txt`, which `parseP676OxygenLines`,
`parseP676WaterVapourLines` and `parseP676H0Table` read as published) and pass it in. See `docs/data-providers.md`.

Breaking signatures (every function that reaches the tables):

- `specificGasAttenuationP676(input)`: `SpecificGasInput` gains the required field `lines: P676LineTables`.
- `slantPathGasAttenuationP676Annex1(input)` and `prepareSlantPathP676Annex1(input)`: `SlantPathAnnex1Input` (and so
  `SlantPathAnnex1ProfileInput`) gain the required field `lines: P676LineTables`.
- `slantPathGasAttenuationP676Annex1NegativeElevation(input)`: `NegativeElevationGasInput` gains the required field
  `lines: P676LineTables`. `grazingHeightP676` is unchanged.
- `slantPathGasAttenuationP676Annex2(input)`: `SlantPathAnnex2Input` gains the required fields `lines: P676LineTables` (gamma_o
  and gamma_w, eq. 30 and 36 call Annex 1) and `h0Table: P676H0Table` (eq. 31).
- `oxygenStatisticalAttenuationP676Annex2(input)`: `OxygenStatisticalAnnex2Input` gains the required fields `lines` and
  `h0Table` (this function was unchanged by the K_V change above; it now changes).
- `slantPathGasAttenuationStatisticalP676Annex2(input)`: `GasStatisticalAnnex2Input` gains the required fields `lines` and
  `h0Table` next to `kvTable`.
- `waterVapourStatisticalAttenuationP676Annex2` is unchanged by this entry (it needs only `kvTable`).
- Removed from the source: `OXYGEN_LINES`, `WATER_VAPOUR_LINES`, `OXYGEN_H0_COEFFICIENTS` (`src/propagation/p676-13-tables.ts`,
  internal, not exported from the package entry).
- New exports: `P676LineTables`, `P676LineRows`, `parseP676LineTables`, `validateP676LineTables`, `parseP676OxygenLines`,
  `parseP676WaterVapourLines`, `P676H0Table`, `P676_H0_TABLE_SPEC`, `parseP676H0Table`, `validateP676H0Table`; new loaders in
  `rftk/itu-tables-node`: `readP676LineTables(path)`, `readP676LineTableFiles(oxygenPath, waterVapourPath)`, `readP676H0Table(path)`.
  `parseFrequencyTable` now also accepts comma separators and one leading header line that starts with a letter.
- `NOTICE`: the ITU-Rpy entry now describes only the equation lineage of `gas.ts` and carries the full MIT licence text of ITU-Rpy.
- The git history, tags and published packages before this change still contain the tables; this change does not rewrite them.

### Changed (breaking for inconsistent input)

- `amplifierFromDatasheet` with `kind: 'saleh'` now throws `RftkDomainError` when `psatDbm` is given and differs from the
  only value a Saleh curve can realise, `p1dbDbm + p1dbBelowPsatDb('saleh')` (about P1dB + 4.115 dB), by more than
  `32 eps max(1, |P1dB|, |Psat|)` (float64 evaluation error of the constant and the sum). Previously `psatDbm` was silently
  ignored. Callers who passed an inconsistent `psatDbm` must remove it or use `kind: 'rapp'`; omitting `psatDbm` and
  passing the exact value behave as before. Derivation: `docs/validation/derivations.md#amplifier-from-datasheet`.

### Fixed

- `slantPathDiffractionLoss` (P.526-16 eq 70) now throws `RangeError` when the plane-Earth loss Le exceeds 96 dB, where the printed kb = max((Le-26)/70, 0) exceeds 1 and the blend turns negative. Previously it returned that value. kb is unchanged for Le up to 96 dB; no clamp or correction. The missing upper bound is a suspected publication issue; ITU-R reports reasonable accuracy only up to 50 dB of excess loss over irregular terrain (section 4.6.3).
- `cascadedCylinderCorrectionFactor` and `cascadedCylinderDiffractionLoss` (P.526-16 eqs 46 to 48) evaluate C_N as a sum of logarithms (scaled by the largest span, compensated sum). Long chains of large spans no longer overflow the products to NaN: 80 identical cylinders with spans of 10000 m returned NaN and now return 9/2^40 like spans of 10 km. Results for ordinary inputs are unchanged to about 1e-15 relative.

### Added (additive; no existing behaviour changes)
- ITU-R P.676-13 Annex 2 section 2.4 Weibull water vapour attenuation and ITU-R P.2145-0 Weibull maps (`src/propagation/gas-statistical.ts`, `src/propagation/itu-maps-p2145.ts`, matrix row PROP-GAS-MISS-03 closed): `waterVapourWeibullAttenuationP676Annex2` (eq. 42-43) and `surfaceWeibullWaterVapourP2145` (P.2145-0 2.2 steps b to f: lambda_V scaled with vsch before the bilinear interpolation, k_V unscaled, no frequency conversion; owner decision 2026-12-16). The map grids and the Part 2 K_V file are caller inputs; no map values ship. Validated against SG3 ValEx rev 8.3.1 (A_Gas_A2_Weib, 11 rows, 4e-16; P.2145 case 2, 79 locations, 3e-15, private data) and 40-digit synthetic references.
- ITU-R P.526-16 section 4.4 stretched string and obstruction grouping (`src/propagation/diffraction-string.ts`, matrix row PROP-MISS-DIFF-b closed): `stretchedStringPointsP526` (eq. 44 as an upper convex hull of the curvature-corrected profile, collinear contacts kept; equivalence in `docs/validation/derivations.md`), `stringObstructionsP526` (250 m consecutive-sample grouping, w/x/y/z/p/q indices for `cylinderParameters`) and `P526_STRING_GROUP_SPACING_M`. Exact ties select the nearest maximum (implementation policy, recorded in the matrix). Validated against a literal exact-arithmetic evaluation of eq. 44 on 55 profiles.
- Complex two-port conversion, cascade and terminated response (`src/link/two-port-sparam.ts`, matrix row RF-PASSIVE-SPARAM-01-MISSING-2 narrowed): `sToAbcd`, `abcdToS`, `cascadeAbcd`, `cascadeS`, `seriesImpedanceAbcd`, `shuntAdmittanceAbcd`, `terminatedTwoPortResponse`, `twoPortSToMatrix`, S-matrix checks `sMatrixProperties` and `maxSingularValue` (reciprocity residual, spectral norm for passivity, unitarity residual) and the Stiles EECS 622 p. 17 non-ideal four-port coupler `nonIdealDirectionalCouplerSMatrix` (S11, S21, S41, c, coupled-port phase and port order are parameters) with `couplerFigures` (C, D, I, ML). Equal real reference impedances, Qucs Technical Papers 15.1.3 current and chain convention; conversion throws near zero transmission instead of clamping. Types `TwoPortS`, `TwoPortAbcd`, `SMatrix`, `CouplerPortOrder`, `TerminatedTwoPortResponse`, `SMatrixProperties`, `CouplerFigures`.
- DVB-S2 short-frame allowance as a caller input: `dvbS2QefEsN0Db` takes an optional `shortFrameAllowanceDb` (dB, validated to the printed 0.2 to 0.3 dB range of EN 302 307-1 V1.4.1 clause 6) that is added to the printed Table 13 value. Omitted, results are unchanged; rftk holds no default.
- DVB-S2X QEF thresholds (`src/modem/dvbs2x-modcod.ts`, matrix row RFTK-MODEM-MODCOD-01-MISSING-2 closed): `DVB_S2X_QEF_ES_N0_DB`, `dvbS2xQefEsN0Db`, `dvbS2xFecFrameBits`, `DVB_S2X_QEF_CRITERION`, the printed Tables 20a to 20c of ETSI EN 302 307-2 V1.4.1 (FER 1e-5; the DVB-S2 table uses PER 1e-7, a separate criterion).
- Exact uncoded APSK error rates (`src/modem/apsk-exact-error-rate.ts`, matrix row RFTK-MODEM-BER-01-MISSING-3 closed): `constellationExactErrorRates` (exact SER and Hamming-weighted BER of any labelled constellation, Loyka, Kostina and Gagnon arXiv:1304.8102 eqs. (6) to (9), by integrating the noise over each decision cell), `dvbs2ApskLabels` (labels printed in ETSI EN 302 307-1 figures 11 and 12, not Gray) and `dvbs2ApskExactErrorRates`; ring ratios are caller inputs. The exact SER is below `constellationUnionBoundSymbolErrorRate`.
- Matrix row FILT-BUTTER-01-MISSING-6 split (documentation only, no code): band-stop (-6, blocked on Example 5.7 of Microwave Transmission Line Circuits, Artech House 2012, not in the source library), finite-Q LC with fixed R = w0 L/Q and G = w0 C/Q (-7, blocked on the Robertson fifth-order Butterworth example), and predistortion plus frequency-dependent loss models (-8).
- Analog low-pass families (matrix row FILT-BUTTER-01-MISSING-6 narrowed to band-stop and finite-Q LC): Chebyshev type II (`chebyshevIILowpassPowerRatio`, `chebyshevIILowpassPhaseRad`, `chebyshevIILowpassGroupDelayS`, `chebyshevIIZeroFrequencyRatios`), Bessel with delay, phase or magnitude normalisation (`besselLowpassPowerRatio`, `besselLowpassPhaseRad`, `besselLowpassGroupDelayS`, type `BesselNormalization`) and elliptic (`ellipticLowpassPowerRatio`, `ellipticLowpassPhaseRad`, `ellipticLowpassGroupDelayS`, `ellipticLowpassStopbandGeometry`), in the style of the Chebyshev I functions. Checked against SciPy zpk responses, closed forms and an mpmath degree equation.
- P.533-14 further HF pieces (`src/propagation/hf-skywave-higher.ts`, matrix row PROP-HF-02-b narrowed): `f2MirrorHeightHopKmP533` (equations 14 to 16), `higherOrderF2BasicMufP533` (equations 7 and 8, Implemented), `absorptionLossDbP533`, `diurnalAbsorptionFactorP533`, `longitudinalGyrofrequencyMHzP533` (equations 20, 21, 23), constants `P533_BASIC_MUF_DMAX_CAP_KM` and `P533_F2_MIRROR_HEIGHT_CAP_KM`; `f2BasicMufP533` gains the optional `dMaxLimitKm` parameter (default behaviour unchanged).
- P.533-14 higher-order F2 MUF over control points: `higherOrderF2BasicMufControlPointsP533` (equations 7 and 8, min(B1,B2) * min(R1,R2), owner-preferred interpretation 2026-12-16); `higherOrderF2BasicMufP533` promoted to Verified.
- P.533-14 above-the-MUF and ground-reflection losses (`src/propagation/hf-skywave-higher.ts`, matrix row PROP-HF-02-b closed): `aboveMufLossDbP533` (equations 24 to 26), `groundReflectionLossDbP533` (equation 27), constants `P533_E_MODE_ABOVE_MUF_LOSS_CAP_DB` and `P533_F2_MODE_ABOVE_MUF_LOSS_CAP_DB`.
- P.533-14 field-strength assembly and L_h lookup (`src/propagation/hf-skywave-field-strength.ts`, matrix row PROP-HF-02-b closed: Table 2 data is caller-supplied by design): `virtualSlantRangeKmP533` (19), `basicTransmissionLossDbP533` (18), `modeFieldStrengthDbuvmP533` (17), `combineModeFieldStrengthsP533` (28, per-mode `screened` flag), `P533_EXCESS_LOSS_DB` (8.72 dB, calibrated to the P.533-14 method, not a universal HF constant), the L_h lookup `auroralLossDbP533`, `auroralLossPointDbP533` (season from the geographic latitude of each control point via `auroralLossHemisphereP533`, loss band from absolute geomagnetic latitude, one mid-path local time, points below 42.5 deg stay in the mean as 0 dB, as in the ITU SG3 reference implementation), `auroralLossSeasonP533`, `auroralLossLatitudeBinP533`, `auroralLossTimeBinP533`, `auroralLossControlPointsP533` (Table 1d), `geomagneticLatitudeDegP533`, the wrapper `standardModeFieldStrengthP533` and the Table 2 constants and types. The Table 2 values are not shipped: the caller supplies an `AuroralLossTableP533` (documented shape, latitude rows ascending, local-time columns from 01-04).
- P.618-14 section 8 non-GSO statistics from a caller-supplied elevation record (`src/propagation/nongso-statistics.ts`): `nonGsoVisibilityStatisticsP618` (steps a to c, highest-elevation satellite path diversity), `nonGsoExceedancePercentP618` and `nonGsoRainExceedancePercentP618` (steps d to f, reusing `rainExceedanceP618` and `nonGeostationaryExceedancePercentP618`). Matrix row PROP-RAIN-MISS-01-b closed.
- P.526-16 obstacle models (`src/propagation/diffraction-shapes.ts`, matrix row PROP-MISS-DIFF-b narrowed): `roundedObstacleDiffractionLoss`, `obstacleRadiusOfCurvature` (4.2), `doubleKnifeEdgeSimilarLoss`, `doubleKnifeEdgeDominantLoss` (4.3), `cascadedCylinderCorrectionFactor`, `cascadedCylinderDiffractionLoss`, `cylinderParameters`, `subPathDiffractionLoss` (4.4, Attachments 1 and 2) and `slantPathEffectivePlaneEarthLossDb`, `slantPathEffectivePlaneEarthLossApproxDb`, `slantPathDiffractionLoss` (4.6). Geometry is caller input; the equation 44 string selection is not implemented.
- ITU-R P.676-13 Annex 2 statistical gaseous attenuation and ITU-R P.2145-0 map interpolation with height scaling (`src/propagation/gas-statistical.ts`, `src/propagation/itu-maps-p2145.ts`, matrix row PROP-GAS-MISS-02 closed, residue PROP-GAS-MISS-03 for the Weibull method): `oxygenStatisticalAttenuationP676Annex2` (eq. 32-34), `waterVapourStatisticalAttenuationP676Annex2` (eq. 40-41), `slantPathGasAttenuationStatisticalP676Annex2`, `surfaceStatisticP2145` (P.2145-0 2.1), `surfaceMeanP2145` (2.2), `scaleToHeightP2145` (step f) and `gridCellP1144` (the four points and weights behind `gridValueBilinearP1144`). The surface statistics and the site height are caller inputs; no map data is shipped (the node loader `rftk/itu-maps-node` reads the supplement files). Validated against SG3 ValEx A_Gas_A2_STAT (annual to 1.5e-14, monthly h_o-dependent outputs to the workbook's own 1.7e-10 inconsistency) and P.2145 CLIMATIC_MAPS_GAS_ATT (annual, 5e-15).
- ITU-R P.618-14 shallow fading and P.834-9 apparent elevation (`src/propagation/scintillation-shallow.ts`, `src/propagation/refraction-p834.ts`, matrix row PROP-SCINT-MISS-01 closed): `scintillationShallowFadeP618` (section 2.4.3, eqs 57 to 64, average year and worst month), `apparentElevationP834` (section 4.3, eqs 13 and 14, with the eq 9 to 11 visibility check), `refractionCorrectionP834`, `minimumVisibleElevationP834` and the constants `P618_SHALLOW_UPPER_ELEVATION_DEG`, `P834_ALTITUDE_RANGE_KM`, `P834_MAX_ELEVATION_DEG`, `P834_EARTH_RADIUS_KM`. p_L, C0, N_wet, the antenna and the station altitude are caller inputs.
- Ideal four-port S matrices (`src/link/passive-sparam.ts`, matrix row RF-PASSIVE-SPARAM-01): `directionalCouplerSMatrix`, `quadratureHybridSMatrix`, `hybrid180SMatrix`, as printed in the University of Kansas EECS 622 lecture notes section 3G (pp. 13, 23, 25); complex `{ re, im }` entries, port order and phase convention as printed.
- Mixer spur level versus RF drive (`src/mixers/spur-drive-scaling.ts`, matrix row MIX-SPUR-01: universal spur levels Excluded, conditional scaling Verified): `mixerSpurLevelDbcAtRfDrive` (spur level = reference level + (n - 1) x RF drive change; Marki MM1A-0622HPSM-2 data sheet p. 8; the reference level is a caller input).
- AM, DSB-SC and SSB demodulator output S/N (`src/modem/analog-am.ts`, matrix row MODEM-FM-01 closed): `analogBasebandSnr`, `dsbScOutputSnr`, `ssbOutputSnr`, `amOutputSnr`, `amToneOutputSnr` and `...Db` variants. Baseband reference convention gamma = received power / (N0 W) with W the message bandwidth; DSB-SC and SSB give gamma, AM gives eta gamma (Mesiya chapter 7 slides 7, 11, 14; Couch 7-37). Above threshold only; envelope-detector threshold not modelled.
- AM and DSB-SC powers (`src/modem/analog-am.ts`, matrix row MODEM-FM-01 narrowed to the demodulator output S/N): `amAveragePowerW`, `amPowerEfficiency`, `amToneEfficiency`, `amToneSidebandLevelDbc`, `amPeakEnvelopePowerW`, `dsbScAveragePowerW` and `dsbScPeakEnvelopePowerW` (Couch 8th ed. solutions 5-1 and 5-10; Stanford EE 179 lecture 6).
- x dB bandwidth (`src/instruments/channel-measurements.ts`, matrix row SA-CHPWR-01-MISSING-8 closed): `xDbBandwidthHz` (ITU-R SM.328-12 1.8), outermost-to-outermost band on a trace with a caller-chosen reference level.
- Analyzer averaging statistics and preamplifier displayed noise (`src/instruments/analyzer-averaging.ts`, matrix row SA-RBW-01-MISSING-7 closed): `LOG_TO_POWER_AVERAGING_VARIANCE_RATIO` (pi^2 / 6), `powerAveragedNoiseStdDb`, `traceAverageUpdate` and `preampDisplayedNoiseLevelDbm` (Keysight 5966-4008E p. 20; AN 150 chapters 2 and 5). Reuses `cascadeNoiseFigureDb` and `displayedAverageNoiseLevelDbm`.
- APSK symbol error bound (`src/modem/apsk-union-bound.ts`, matrix row RFTK-MODEM-BER-01-MISSING-3 narrowed to the exact SER and BER): `constellationUnionBoundSymbolErrorRate` (Gallager 6.450 sec. 8.4.1 union bound for any constellation; an upper bound, not the exact SER) and `dvbs2ApskPoints` (ETSI EN 302 307-1 sec. 5.4.3 and 5.4.4, ring ratios from the caller).
- Single-tone FM (`src/modem/analog-fm.ts`, matrix row MODEM-FM-01 narrowed to AM and SSB): `fmSingleToneImprovementDb` (3 beta^2 (beta + 1)) and `fmSingleToneSnrDb`, from ITU Handbook on Satellite Communications (FSS) 4.1.1.1 eq. (1) and eq. (4).
- Chebyshev type I filters (`src/filters/chebyshev.ts`, matrix row FILT-BUTTER-01-MISSING-6 narrowed): `chebyshevLowpassPowerRatio`, `chebyshevLowpassPhaseRad`, `chebyshevLowpassGroupDelayS`, `chebyshevBandpassPowerRatio`, `chebyshevBandpassPhaseRad`, `chebyshevBandpassGroupDelayS` and `chebyshevDownFrequencyRatio` (Steer, Microwave and RF Design IV, sec. 2.5, eqs. 2.5.1 to 2.5.10, Table 2.5.1). Lossless prototype, caller supplies order, ripple and corner or band edges.
- Arrays of arbitrary elements (`src/antenna/array-general.ts`, matrix rows ANT-ARRAY-01 and ANT-PAT-03): `arrayFactor` (complex array factor of elements at arbitrary positions and currents, Staelin 6.013 eq. 10.4.5), `rectangularArrayPowerPattern` (uniform planar array) and `dipoleArrayPowerPattern` (identical z-oriented dipoles by pattern multiplication, caller-supplied currents: the Yagi-Uda pattern without a current solve).
- TDOA / FDOA forward model (`src/propagation/tdoa-fdoa.ts`, matrix row PROP-DOPPLER-02): `emitterRangeM`, `rangeDifferenceM`, `tdoaS`, `emitterRangeRateMPerS`, `rangeRateDifferenceMPerS`, `fdoaHz` and the types `Vector3`, `KinematicState`. Straight-line geometry, analytic range rate, receiver 1 minus receiver 2; estimator, grading and confidence scaling are not included.
- ITU-R P.533-14 closed-form HF pieces (`src/propagation/hf-skywave.ts`, matrix row PROP-HF-02): `hopElevationAngleDegP533` (eq. 13), `incidenceAngleDegP533` (eq. 12), `eLayerBasicMufMHzP533` (eq. 1), `eLayerScreeningFrequencyMHzP533` (eq. 11), `verticalEquivalentFrequencyMHzP533` (eq. 22), `f2MirrorHeightKmP533` (eq. 2), `f2BasicMufP533` (eqs 3 to 6), `ionosphericSupportProbabilityP533` (eqs 9, 10) and the constants `P533_EARTH_RADIUS_KM`, `P533_E_MODE_MIRROR_HEIGHT_KM`. foE, foF2, M(3000)F2, the gyrofrequency and the decile ratios are caller inputs; the full P.533 method stays excluded.
- ITU-R P.618-14 rain scaling, site diversity and non-GSO sum (`src/propagation/rain-scaling-diversity.ts`, matrix row PROP-RAIN-MISS-01): `rainFrequencyScalingP618` (eqs 24-26, `P618_RAIN_SCALING_FREQUENCY_RANGE_GHZ`), `fitLogNormalRainP618`, `conditionalRainDistributionP618`, `conditionalRainExceedanceP618`, `conditionalRainAttenuationP618` (eqs 19-23), `siteDiversityGainP618` (eqs 37-41, `P618_DIVERSITY_GAIN_MAX_SEPARATION_KM`), `siteDiversityJointProbabilityP618` (eqs 27-33), `nonGeostationaryExceedancePercentP618` (section 8 steps e-f), and the helpers `inverseQFunction` and `bivariateNormalUpperTail`. Log-normal parameters and rain probabilities are caller inputs; nothing is defaulted.
- Smooth-Earth link loss (`src/propagation/smooth-earth-link.ts`, matrix row PROP-TERR-01): `smoothEarthBasicTransmissionLoss`, free-space loss plus the P.526-16 section 3.2 diffraction loss (the ITU-R P.452-18 equation 43 composition), with the effective Earth radius factor `k` required.
- ITU-R P.526-16 section 4 (`src/propagation/diffraction-obstacles.ts`, matrix row PROP-MISS-DIFF): `fresnelIntegralsCS` (eq. 7), `knifeEdgeNu` (eq. 26), `knifeEdgeLossExactDb` (eq. 30), `knifeEdgeLossDb` (eq. 31), `KNIFE_EDGE_NU_LIMIT`, `bullingtonDiffractionLoss` (4.5.1, eqs. 49 to 57) and `deltaBullingtonDiffractionLoss` (4.5.2, eqs. 58 to 66, spherical-Earth term from the unchanged `smoothEarthDiffractionLossDb`). The effective Earth radius is a required input; rounded obstacles, double edges, multiple cylinders and the slant-path method stay open as PROP-MISS-DIFF-b.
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
