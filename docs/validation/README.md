# Validation matrix

`matrix.json` is the audit surface of rftk: one row per exported function or constant of `src/index.ts`, plus
Missing rows for mathematics rftk should have but does not. An RF engineer can audit the library from this
directory alone. `MATRIX.md` is the readable view (counts by status and area, one table per area); do not edit it,
regenerate it with `pnpm matrix:md`.

## Rule for contributors

**Every new exported mathematical function or constant needs a matrix row** with source (publication, revision,
section, equation), quantity and units, domain and boundary tests, evidence (tests and where the expected values
come from) and tolerance with its justification. CI enforces it: `pnpm validate:matrix` (part of `pnpm ci`) fails
when an export has no row. Add the row in the same change as the code, then run `pnpm matrix:md`.

## Gate failures (scripts/validation-gate.ts)

- an export of `src/index.ts` has no row, or a row names an export that does not exist;
- a non-Policy row has an empty `source.publication`;
- a Verified row has no evidence entry of class `published` or `analytical`;
- an evidence `testFile` does not exist, or its `testName` does not occur in that file;
- the file does not satisfy `matrix.schema.json`, ids repeat, or `MATRIX.md` is out of date.

## What needs a row

The gate enumerates exports through the TypeScript compiler API (type checker, aliases followed). Functions and
constants (including arrow-function consts and arrays) need a row. Types, interfaces and type aliases are
excluded (no mathematics). Classes are excluded (`RftkDomainError` is an error type). Internal helpers that are
not exported (for example the P.676-13 line tables) are listed under `internalComponents`, which the gate does not check.

## Statuses (from the audit brief)

- **Verified**: authoritative source (revision, section, equation) and independent numerical validation in the
  test suite (official dataset, published worked example, independently derived calculation or independent
  implementation), with a stated, justified tolerance.
- **Implemented**: authoritative source and implementation; independent validation outstanding or partial.
- **Unverified**: no sufficient authoritative evidence (no source, wrong or vague source, simplified form with no reference).
- **Missing**: mathematics rftk should have and lacks (no `export`; keyed by a proposed id; `consumerRequest`
  names a consumer that needs it).
- **Policy**: equipment behaviour, scenario assumption or threshold; belongs outside rftk. Policy rows need no source.

Never raise a status without new evidence in the test suite. Agreement with a consumer's output is never evidence.

## Evidence classes

`published` (official dataset or printed table/worked example), `analytical` (closed form or independent
derivation written separately from the implementation), `regression` (self-consistency only; does not count toward Verified).
An evidence entry with `testFile: null` is allowed only for exact definitions (SI constants, unit conversion
factors) and carries a `note`.

## Provenance of the first version

Rows were merged on 2026-12-14 from the audit row sets (propagation, link chain, modem) against develop 8fc56ef,
with SignalRange-only Missing rows from the consumer audit. Source `revision`, `section` and `equation` were split
out of the audit's free text by pattern and are blank where the pattern found nothing; `publication` always holds the
audit's full source text. `units` come from the audit quantity text or the export name and are null where neither says.
Evidence test files are the files the audit text names, or else the test files that reference the export;
`derivedBy` records which. Test names were filled only where an audit-quoted name occurs in the file.
Four exports (the P.676 and P.618 domain constants) were not in any audit row set and are Unverified until audited.

## consumer-duplicates.json

Places where SignalRange re-implements maths rftk already exports. It belongs to SignalRange's backlog, not to the
library's scope; the gate does not read it.
