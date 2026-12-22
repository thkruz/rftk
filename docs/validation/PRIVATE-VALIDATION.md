# Private validation data

rftk keeps the mathematics, loaders, schemas, synthetic and independently derived tests, citations, hashes and aggregate
results in this repository. Validation data that is derived from ITU material is kept outside it, in a private data set.
Tolerances and evidence requirements are the same as before the move.

## What is private

- The extracted SG3 ValEx workbook fixtures (rev 8.3.0 and 8.3.1) and the P.452-18 validation extract that were under
  `validation/fixtures/`.
- The map excerpts and expected values for P.837, P.839, P.840, P.1510 and P.2145 (`validation/fixtures/itu-maps/`), including the P.2145 Weibull map cells (`p2145-0-weibull-tiles.json`, ValEx 8.3.1 case 2).
- Reference files that embed ITU table or coefficient values: the P.372 Tmr reference, the P.676 Annex 2 statistical
  reference, the P.618 shallow-scintillation site inputs, and the P.838-3 Table 5 as printed.
- The set mirrors the old relative paths. `validation/private-data.sha256.json` records the sha256 of every file; the
  helper `validation/lib/private-data.ts` fails on a missing file or a hash that differs.

Tests that need these files carry `"data": "private"` on their evidence entry in `docs/validation/matrix.json`. The
validation gate still requires every such test to exist and to be gated on the data, and a `private` mark on an ungated
test is an error. The accuracy report lists aggregate statistics only; rows built from private data are marked `private`
and are carried over from the tracked report when the data is absent. It holds no reference values.

## Running

- Public run, no private data: `pnpm test`. Private tests are reported as skipped, with a note that the reference data is
  not available. Every public test still runs.
- Release candidate run: `RFTK_PRIVATE_DATA=<path to the data set> RFTK_REQUIRE_PRIVATE=1 pnpm test`, or
  `RFTK_PRIVATE_DATA=<path> pnpm test:private`, which sets `RFTK_REQUIRE_PRIVATE=1` for you. With that variable an unset
  `RFTK_PRIVATE_DATA` is an error, and no private test skips.
- Regenerating the report after a private run: `RFTK_PRIVATE_DATA=<path> pnpm report`. A public `pnpm report --check`
  must then match, which `check:generated` verifies.

## Release rule

Every release must pass the private run with no private test skipped. A green public run alone is not release evidence.
The private data set is owned by the maintainers; the regeneration scripts under `validation/reference/` write to
`$RFTK_PRIVATE_DATA`.
