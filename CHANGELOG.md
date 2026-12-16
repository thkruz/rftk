# Changelog

## Unreleased

### Changed (breaking for inconsistent input)

- `amplifierFromDatasheet` with `kind: 'saleh'` now throws `RftkDomainError` when `psatDbm` is given and differs from the
  only value a Saleh curve can realise, `p1dbDbm + p1dbBelowPsatDb('saleh')` (about P1dB + 4.115 dB), by more than
  `32 eps max(1, |P1dB|, |Psat|)` (float64 evaluation error of the constant and the sum). Previously `psatDbm` was silently
  ignored. Callers who passed an inconsistent `psatDbm` must remove it or use `kind: 'rapp'`; omitting `psatDbm` and
  passing the exact value behave as before. Derivation: `docs/validation/derivations.md#amplifier-from-datasheet`.

### Added (additive; no existing behaviour changes)

- ITU-R P.618-14 combination, depolarisation and deep-fade functions, each Verified against the SG3 validation workbook rev 8.3.0 and an independent Python transcription: `totalAttenuationP618` (section 2.5, eq 65-66, with `P618_TOTAL_PERCENT_RANGE` and `P618_TOTAL_RAIN_MAX_PERCENT`); `crossPolarizationDiscriminationP618` and `cantingAngleSigmaDegP618` (section 4.1, eq 71-78, with `P618_XPD_FREQUENCY_RANGE_GHZ`, `P618_XPD_ELEVATION_RANGE_DEG`, `P618_XPD_PERCENT_RANGE`); `scintillationDeepFadeP618` and `deepFadeC0P618` (section 2.4.2, eq 50-56, with `P618_DEEP_FADE_FREQUENCY_RANGE_GHZ`, `P618_DEEP_FADE_ELEVATION_RANGE_MRAD`, `P618_DEEP_FADE_PERCENT_RANGE`, `P618_DEEP_FADE_MIN_DB`); `rainExceedanceP618` (numerical inverse of eq 8: outage and availability for a rain-fade margin; throws where eq 8 is not monotone).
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
