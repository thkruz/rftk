# Contributing a model

1. **Register it** in `docs/models/registry.json`: method and edition, domain, approximations, unsupported cases and
   every branch. A branch with an empty `coveredBy` is reported as uncovered.
2. **Evidence before code.** Expected values must come from a source independent of the implementation: a published
   validation vector (extract it with a versioned script into `validation/fixtures/`, keeping sheet and row), a
   worked example, or a closed-form value computed separately (for example the mpmath scripts in
   `validation/benchmarks/`). Never generate expected values with rftk.
3. **Rights.** Check the HQ reference catalogue first. Sources marked human-only or aiProcessing-excluded stay in HQ.
   Do not copy restricted publications here. Record the source's lineage: data derived from the same upstream
   (for example ITU-Rpy and ITUPropagationModels.jl from SG3 ValEx) counts once.
4. **Cases carry** provenance (source, edition, locator), units, a tolerance with a written justification and an
   evidence class. Record them through `validation/lib/recorder.ts` so the accuracy report sees each one.
   Repeated rows keep their provenance, but they count once in "distinct inputs".
5. **Tolerances** reflect the reference's precision (workbook doubles: 1e-10 relative; printed tables: half the last
   digit). Never loosen a tolerance to pass. If a reference disagrees, find the cause, write it in the model doc,
   and mark the case blocked with the reason.
6. **No forced agreement.** Clamps, fudge factors and unlisted approximations are not accepted. A deliberate
   approximation goes in the registry with its error bound.
7. **Add the matrix row.** Every new exported function or constant needs a row in `docs/validation/matrix.json`
   (source with revision, section and equation; quantity and units; domain and boundary tests; evidence; tolerance and
   justification). `pnpm validate:matrix` runs in CI and fails without it; then run `pnpm matrix:md`. See
   `docs/validation/README.md`.
8. **Also add** analytical limits, invalid-input tests and seeded property tests (fast-check, fixed seed).
9. **Commits** keep extraction (verbatim port) apart from correction, so each numerical change can be reviewed on its own.

## Licence

rftk is AGPL-3.0-or-later. Contributions are accepted only under the contributor terms the project
publishes (to be added before the first outside pull request is merged).

## Local CI parity

`pnpm run ci` runs the same steps as `.github/workflows/ci.yml` except the dependency audit, which needs the
network: run `pnpm run audit:prod` separately (`--ignore-workspace` keeps a parent pnpm workspace's dependencies
out of the result). The accuracy report reads the results `pnpm test` writes, so run the tests first.
