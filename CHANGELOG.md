# Changelog

## Unreleased

### Fixed
- `squareQamSymbolErrorRate`, `squareQamBitErrorRateApprox`: the symbol error rate is now computed as `Pc (2 - Pc)` instead of `1 - (1 - Pc)^2`. The mathematics is identical; the old form lost precision at low error rates (relative error 8.9e-5 at SER 1e-12, 1e-8 at 1e-9). Output changes at low error rates only; the API is unchanged.
- `raisedCosineImpulse`, `rootRaisedCosineImpulse`: exact cancellation-free rewrites near the removable singularities t = 1/(2 a Rs) and t = 1/(4 a Rs) (previously an absolute error of about 1e-16 / d at d symbol periods away). Output changes near those points; the API is unchanged. Derivation in `docs/validation/modem-notes.md` section 6.
