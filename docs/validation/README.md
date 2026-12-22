# Validation matrix

`matrix.json` is the audit surface of rftk: one row per exported function or constant of `src/index.ts`, plus
Missing rows for mathematics rftk should have but does not. An RF engineer can audit the library from this
directory alone. `MATRIX.md` is the readable view (counts by status and area, a table of known defects, one table
per area); do not edit it, regenerate it with `pnpm matrix:md`. `ROADMAP.md` is the phased plan.

The measure of the matrix is how many functions can be defended to an independent RF engineer, not how many
carry the word Verified. A lower Verified count with every entry checkable is the intended outcome.

## Rule for contributors

**Every new exported mathematical function or constant needs a matrix row** with source (publication, revision,
section, equation), quantity and units, mathematical and tested domain, evidence, defects and limitations, and a
tolerance with its justification. CI enforces it: `pnpm validate:matrix` (part of `pnpm run ci`) fails when an
export has no row. Add the row in the same change as the code, then run `pnpm matrix:md`.

## Statuses

- **Verified**: all of the following hold, and the gate checks the ones it can.
  1. `source` names publication, revision and section, and an equation, or `equation: null` with a
     `sourceException` that says why (a defining constant, an unnumbered printed formula).
  2. At least one evidence entry of class `published` or `analytical` is identifiable (see below), and every
     non-regression entry is attested `independent: true` with an `origin` saying where the expected values came
     from. Expected values never come from rftk or from a consuming application.
  3. At least one named test of class `published` or `analytical`, attested `independent: true`, exercises rftk
     against expected values from outside rftk. A printed value in a `reference` entry alone never suffices.
  4. `mathematicalDomain` and `testedDomain` are both filled in and kept apart (see below).
  5. No entry in `defects` has `inDomain: true`.
  6. `source.refId` names an entry of `bibliography.json` when the row has a published class or a structured
     equation source (see "Bibliography").
- **Implemented**: a source and an implementation exist; independent validation is missing, partial or not
  nameable. A row downgraded from Verified carries `downgrade: {from, reason}`.
- **Unverified**: no sufficient authoritative source (none, wrong, vague, or a simplified form with no reference).
- **Missing**: mathematics rftk should have and lacks (no `export`; keyed by a proposed id).
- **Policy**: equipment behaviour, scenario assumption or threshold; belongs outside rftk. Needs no source.
- **Excluded**: mathematics the owner decided rftk will not implement (a full simulation or solver, a
  model with no single accepted relation, a function that needs an amplifier model). An Excluded row has
  `kind: "missing"` (no `export`), `exclusionReason` and `ownerDecisionDate` (YYYY-MM-DD), both enforced by the
  gate, and no evidence. It never counts as Verified and is reported as its own column in MATRIX.md. Analytical
  submodels of an excluded subject stay eligible: split the row, so the excluded part is its own Excluded row and
  the eligible part stays Missing. Reversing a decision means editing the row to Missing; the date and reason
  are removed with the status.

Never raise a status without new evidence in the test suite. Agreement with a consuming application's output is
never evidence.

## Source classes

A Verified row that has no numbered equation (`equation: null` with a `sourceException`) declares why its source
suffices with `source.sourceClass`. Three classes are acceptable. Each keeps precise traceability and needs
independent numerical evidence (rule 2 above); a class never replaces the evidence.

- `published-equation`: a publication prints the equation. Needs `source.equation`. Traceability: publication,
  revision, section, equation number or label.
- `published-definition`: a publication defines the quantity or unit in words or a table but prints no equation
  (G/T, C/N0, ppm). Needs a `sourceException` saying what is defined. Traceability: publication, revision and the
  section that holds the definition.
- `independently-derived`: the formula follows from published relations or definitions by a short derivation kept
  in the repo. Needs a `sourceException` stating the assumption and `source.derivation`, the path of the
  derivation document, optionally with a section anchor (`docs/validation/derivations.md#spectral-overlap`). The
  derivation names its published starting point and the independent check.

The gate requires `sourceClass` on every Verified row that uses a `sourceException`. There are no exemptions: the
former pending list (`source-class-pending.json`, 27 rows) was classified and deleted on 2026-12-14, and the gate
fails if that file reappears. A row that cannot honestly be classified is not Verified; downgrade it to Implemented
with a `downgrade` reason. A row with a `sourceClass` is checked at once: `independently-derived`
fails without a derivation path, with a path to a missing file, or with an anchor the file has no heading for;
`published-equation` fails without an equation; the published classes take no derivation.

## Evidence

An entry is one of two kinds.

- `kind: "test"`: `testFile` (an existing file), `testName` (the exact literal title of an `it` or `test` call)
  and, where the title alone is ambiguous, `describe` (the chain of enclosing describe titles). Table-driven
  tests (`it.each`) are named by their literal template title, for example `row %i`. Tests whose title is built
  from a template with expressions cannot be named, so they cannot back a Verified row.
- `kind: "reference"`: for a directly sourced constant. `publication`, `revision`, `section` and `value` (as
  printed) are all required; no test is needed.

Classes: `published` (official dataset or printed table or worked example), `analytical` (closed form or
independent derivation written apart from the implementation), `regression` (self-consistency only; never counts
toward Verified).

## Independent evidence

`independent: true` is an attestation that the expected values do not come from rftk, from a consuming
application, or from a function that calls rftk. Acceptable origins:

- a number or table printed in a publication, typed into the test;
- a value computed outside the repository's TypeScript with a different implementation (mpmath at 40 or more
  digits, SciPy, NumPy, a hand calculation), recorded in `origin` with the script under `validation/benchmarks/` or
  `validation/reference/` that produced it;
- a closed form derived in `derivations.md`, where the test restates the formula without calling rftk.

Not independent: a snapshot of rftk output, a test that compares one rftk function with another (including the
same formula coded twice), a value copied from a consuming application, or an expected value fitted to pass. Such
tests are `class: "regression"` and never count. The gate enforces what it can read: a Verified row needs at least
one named test that is not `regression`, is attested `independent: true`, and has an `origin`; `reference` entries
supplement a test but cannot replace it; a `reference` entry marked `independent: false` fails. Whether the origin is
true is a review question. The negative fixtures in `test/validation-gate.test.ts` cover each machine-checkable case.

## Bibliography

`bibliography.json` (schema `bibliography.schema.json`) lists every publication the matrix cites, with a stable id
(`itu-r-p525-4`, `rapp-1991`), type, title, authors or organisation, edition or revision, year, url, retrieval date,
access (`downloaded`, `hq-library`, `catalogue-entry`, `not-read`) and the locations used (section, equation, table,
page). `BIBLIOGRAPHY.md` is generated from it with `pnpm bib:md`; the gate fails when it is stale. A matrix row names
its entry in `source.refId`. The gate requires `refId` on every Verified row with a `published-equation` or
`published-definition` class or a structured equation source, requires that it exists in the bibliography, and
refuses a Verified row that cites an entry whose access is `not-read`. `independently-derived` rows may carry a
`refId` for their published starting point. Entries with access `not-read` record textbooks and standards that
Implemented rows cite but nobody read for this validation; they can never back a Verified row.

## Domains

- `mathematicalDomain`: where the published mathematics is valid, and where the implementation accepts input.
- `testedDomain`: only the parameter ranges that independent tests actually span. Anything outside it is
  unchecked, even if the mathematics is valid there.

## Defects and limitations

- `defects`: `{summary, inDomain, evidence}`. A defect is a place where rftk disagrees with its source, or where
  a test or citation is wrong. `inDomain: true` means a valid input gives a wrong result or an error; such a row
  cannot be Verified until the defect is fixed and tested. `inDomain: false` covers documentation, citation,
  test-title and internal-helper problems.
- `limitations`: plain strings for scope notes that are not errors (an approximation the source also makes,
  an unchecked edition difference, a rounding in a cited note).

## Gate (scripts/validation-gate.ts, scripts/validation-lib.ts)

The gate parses every referenced test file with the TypeScript compiler API and collects `it` and `test` calls
with literal titles together with their describe chain. It does not search for substrings. It fails when:

- an export of `src/index.ts` has no row, or a row names an export that does not exist;
- the file does not satisfy `matrix.schema.json`, ids repeat, or `MATRIX.md` is out of date;
- a non-Policy row has an empty `source.publication`, or `equation` is null without a `sourceException`;
- a test entry names a file that does not exist, or a title that is not a runnable test in that file: absent
  (deleted or renamed), only in a comment, `.skip`, `.todo`, `xit`, or inside a skipped describe, or under a
  different describe path;
- a Verified row uses a `sourceException` without a `sourceClass`, the file `source-class-pending.json` exists, or a
  `sourceClass` breaks its rules above;
- a Verified row has an empty test name, or a generic marker such as `[published]` as the name;
- `bibliography.json` breaks its schema, repeats an id, lacks a url or retrieval date for a read entry, or
  `BIBLIOGRAPHY.md` is stale; a `source.refId` is unknown, missing where required, or points at a `not-read` entry;
- a Verified row has no `published` or `analytical` evidence, no independent named test, a non-regression entry without `independent: true`
  or an `origin`, incomplete reference evidence, an incomplete source, an empty domain, or an open in-domain defect;
- any `test/**/*.test.ts` file contains `.only`.

The negative fixtures in `test/fixtures/validation-gate/` exercise each case; `test/validation-gate.test.ts`
asserts that every one of them fails the gate. The gate reads the test sources statically; it does not run them,
so a test that runs and fails is caught by `pnpm test`, not here.

## What needs a row

The gate enumerates exports through the TypeScript compiler API (aliases followed). Functions and constants
(including arrow-function consts and arrays) need a row. Types, interfaces and type aliases are excluded, as are
classes (`RftkDomainError` is an error type). Internal helpers that are not exported (for example the P.676-13
line tables) are listed under `internalComponents`, which the gate does not check.

## Provenance

Rows were first merged on 2026-12-14 from three audit row sets (propagation, link chain, modem) against develop
8fc56ef. The first version carried 75 Verified rows, almost all without a named test. This revision re-derived
every Verified row against the rules above; the downgrades and their reasons are recorded on each row.
`consumerRequested` marks Missing rows that a consuming application asked for; no consumer source paths are kept
in the matrix. `consumer-duplicates.json` lists places where one consuming application re-implements maths rftk
already exports; it is background for the last roadmap phase, the gate does not read it, and the matrix does not
depend on it. `docs/inventory/` is that application's migration map and is likewise not needed to read the matrix.
