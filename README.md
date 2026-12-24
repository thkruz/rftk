# rftk

RF engineering mathematics in strict TypeScript: rain and gas propagation (ITU-R P.838-3, P.618-14, P.676-13),
decibel and power conversions, free-space path loss, mismatch, thermal noise, cascades and link-budget ratios.

Accuracy comes first. Every function has an explicit domain and throws `RftkDomainError` outside it. There are no hidden
defaults or silent clamps. Parameters are named objects with unit-suffixed names (`frequencyGHz`, `distanceM`).

- What each model covers and how far it is validated: `docs/models/registry.json`, `docs/reports/accuracy-report.md`.
- Reference coverage and source dispositions: `docs/coverage/`.
- Inventory of SignalRange RF math and the downlink trace: `docs/inventory/`.
- Validation matrix (one row per export, enforced by CI): `docs/validation/` (what counts as independent evidence: `docs/validation/README.md`; sources: `docs/validation/BIBLIOGRAPHY.md`).
- How to add or change a model: `CONTRIBUTING.md`.

Scripts: `pnpm test` (all validation), `pnpm report` (regenerate the accuracy report), `pnpm verify:pack`
(pack, install in a scratch project, check ESM and CJS).

Licensed AGPL-3.0-or-later (see LICENSE and NOTICE). Install with `npm install @thkruz/rftk`. For local work use `pnpm link`, and never commit a tarball or path dependency.
