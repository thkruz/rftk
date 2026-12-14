# Mutation testing policy

StrykerJS (vitest runner, per-test coverage) mutates the library source and reruns the suite; a surviving mutant is a
behaviour change no test notices. This is verification of the tests, not of the physics: no formula is changed by it.
Config: `stryker.config.json`. Summary and ratchet: `research/mutation/summarize.mjs`. Equivalence proofs:
`docs/validation/mutation-equivalents.json`. Stored baselines: `docs/validation/mutation-scores.json`.

## Scheduling (no GitHub Actions)

| When | Command | Scope | Gate |
|---|---|---|---|
| Per PR, local | `pnpm mutation:pr` | src files changed against `origin/develop` (1 to 2 min) | report-only; `--enforce` fails on a regression |
| Nightly, Venus | `pnpm mutation:nightly` | whole library, `--ignoreStatic` (about 4 min) | ratchet in mode `ignoreStatic` |
| Weekly, Venus | `pnpm mutation:weekly` | whole library with static mutants (about 50 to 60 min) | ratchet in mode `full` |
| Pilot scope | `pnpm mutation` then `pnpm mutation:check` | the seven pilot files (about 75 s) | ratchet in mode `full` |

The nightly and weekly runs are scheduled on Venus (Task Scheduler or pm2 cron); rftk has no hosted CI for them.

## Scores

Three metrics per file, each ratcheted on its own:

1. **raw**: (killed + timeout) / all valid mutants.
2. **adjusted** (the mathematical score): the same, with diagnostic-message-only mutants removed from numerator and denominator.
3. **unresolved**: surviving non-diagnostic mutants not listed in `mutation-equivalents.json`. Must not increase.

Diagnostic-only is classified in `summarize.mjs`, not by blanket-excluding StringLiteral:

- any mutant whose span is inside the arguments of `new <Name>Error(...)` (message text, and the `${}` expressions in it);
- a StringLiteral mutant inside the arguments of a `require<Name>(...)` validator call (parameter name and unit label, used
  only in the message).

String mutants that change meaning (enum keys, family names, `hand: 'rhcp'`, strings pushed into returned data) still count.

An equivalent mutant is listed in `mutation-equivalents.json` with a one-line proof (matched on file, mutator, trimmed
source line and replacement). It still counts in raw and adjusted, so the score does not hide it; only `unresolved` ignores it.

## Ratchet

- Targets: 90 percent adjusted now, 95 percent long term.
- Measure first: each file is stored at its measured baseline. A file at or above 90 percent is held at 90 or its stored
  value, whichever is higher; a file below 90 percent is held at its baseline only while its outstanding mutants are worked off.
- A check fails when raw or adjusted is below the stored value, or unresolved is above it. `--update` raises raw and
  adjusted and lowers unresolved, never the other way, and adds files not stored yet. Commit the JSON with the change that moved it.
- A surviving non-equivalent mutant in a Verified function is a finding: add a named test, prove it equivalent, or downgrade the row.
- Expected values in killing tests come from a closed form or mpmath, never from the code under test.

## Pilot baseline and result (seven files)

Before (pilot, commit 454c44d, adjusted by the same rule) and after the killing tests in `test/mutation-survivors.test.ts`:

| File | Raw before | Raw after | Adjusted before | Adjusted after | Unresolved after |
|---|---|---|---|---|---|
| antenna/dish.ts | 74.1 | 74.1 | 94.3 | 94.3 | 1 |
| antenna/polarization.ts | 82.6 | 86.0 | 93.4 | 97.3 | 0 |
| antenna/f1245.ts | 86.4 | 85.5 | 95.0 | 91.1 | 12 |
| modem/error-rate.ts | 84.4 | 85.4 | 94.2 | 95.3 | 0 |
| modem/pulse-shaping.ts | 70.2 | 72.4 | 90.6 | 93.4 | 0 |
| modem/dvbs2-modcod.ts | 80.2 | 81.3 | 94.8 | 96.1 | 0 |
| core/fundamentals.ts | 78.4 | 78.4 | 98.7 | 98.7 | 0 |

f1245.ts fell because `f1245Applicability` (added to develop after the pilot, 79 more mutants) is now in scope and
twelve of its mutants survive. Its message-text and flag mutants are open work; they are stored as unresolved, not hidden.
