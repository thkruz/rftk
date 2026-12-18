# Mutation evidence for @rftk/network

Two independent mutation checks. Neither runs against anything but this package's own source in an isolated copy.

## Hand-seeded mutations N01 to N20

Each variant is applied alone to a copy of the package in a scratch directory (never the worktree). The harness requires the
edit to match exactly once, runs the full package suite, and records the failing assertions. N04, N06, N08 and N13 to N16 have
lettered variants of the same fault. Result: **28 variants, 28 killed, 0 survived.** N18 to N20 were added after the review (F1, F4, F3/F11).

| ID | File | Change | Failing tests | First failing test | Assertion |
|----|------|--------|--------------:|--------------------|-----------|
| N01 | trace.ts / bridge.ts | absent s12 and s22 replaced by zero arrays in the four-term bridge | 3 | touchstone.test.ts :: measuredChannels (declared channels) declared channels drop the others: absent, never zero | AssertionError: expected [Function] to throw an error |
| N02 | touchstone.ts | two-port reader maps column 2 to s12 and column 3 to s21 | 14 | properties.test.ts :: properties (seeded) write then read is identity within tolerance: 2-port, RI, MA and DB | Error: Property failed after 1 tests |
| N03 | touchstone.ts | two-port writer emits s12 before s21 | 6 | edges.test.ts :: text and token messages the DB writer, the writer column list and the noise message are exact | AssertionError: expected 'Touchstone write: a 2-port file needs…' to contain 'needs s11, s21, s12, s22; absent: s12…' |
| N04a | measure.ts | insertion loss 10*log10 instead of 20*log10 | 8 | measure.test.ts :: insertion loss is -20 log10/S21/: /S21/ = 0.1 is 20 dB, not 10 dB | AssertionError: expected { kind: 'value', db: 10 } to deeply equal { kind: 'value', db: 20 } |
| N04b | measure.ts | tone gain 10*log10 instead of 20*log10 | 6 | measure.test.ts :: matched tone application output = input + 20 log10/S21/ | AssertionError: expected { kind: 'value', outputDbm: -20, …(1) } to deeply equal { kind: 'value', outputDbm: -30, …(1) } |
| N05 | measure.ts | tone gain sign flipped | 5 | measure.test.ts :: matched tone application output = input + 20 log10/S21/ | AssertionError: expected { kind: 'value', outputDbm: 10, …(1) } to deeply equal { kind: 'value', outputDbm: -30, …(1) } |
| N06a | measure.ts | sampleAt returns the nearest sample instead of throwing | 6 | edges.test.ts :: constructor messages and defaults a request a hair above an interior sample still finds it (lower neighbour) | AssertionError: expected [Function] to throw an error |
| N06b | measure.ts | request above the grid clamps to the last sample | 4 | trace.test.ts :: sampleAt throws outside the grid on both sides: no extrapolation | AssertionError: expected [Function] to throw an error |
| N06c | measure.ts | request below the grid clamps to the first sample | 3 | trace.test.ts :: sampleAt throws outside the grid on both sides: no extrapolation | AssertionError: expected [Function] to throw an error |
| N07 | measure.ts | sampleAt skips the invalid-point check | 3 | measure.test.ts :: reflection view rejects non-finite input and refuses invalid points through sampleAt | AssertionError: expected [Function] to throw an error |
| N08a | touchstone.ts | MHz multiplier 1 instead of 1e6 | 11 | properties.test.ts :: properties (seeded) write then read is identity within tolerance: 2-port, RI, MA and DB | Error: Property failed after 1 tests |
| N08b | touchstone.ts | GHz multiplier 1e6 instead of 1e9 | 3 | properties.test.ts :: properties (seeded) write then read is identity within tolerance: 2-port, RI, MA and DB | Error: Property failed after 8 tests |
| N08c | touchstone.ts | kHz multiplier 1e6 instead of 1e3 | 5 | properties.test.ts :: properties (seeded) write then read is identity within tolerance: 2-port, RI, MA and DB | Error: Property failed after 2 tests |
| N08d | touchstone.ts | writer MHz multiplier 1e3 instead of 1e6 | 2 | properties.test.ts :: properties (seeded) write then read is identity within tolerance: 2-port, RI, MA and DB | Error: Property failed after 1 tests |
| N09 | touchstone.ts | DB column used as a linear magnitude (no 10^(x/20)) | 7 | properties.test.ts :: properties (seeded) write then read is identity within tolerance: 2-port, RI, MA and DB | Error: Property failed after 4 tests |
| N10 | touchstone.ts | angle in degrees used as radians | 10 | properties.test.ts :: properties (seeded) write then read is identity within tolerance: 2-port, RI, MA and DB | Error: Property failed after 2 tests |
| N11 | touchstone.ts | reference resistance forced to 50 ohm | 9 | properties.test.ts :: properties (seeded) write then read is identity within tolerance: 2-port, RI, MA and DB | Error: Property failed after 1 tests |
| N12 | touchstone.ts | writer accepts a partial two-port trace and writes zeros | 2 | edges.test.ts :: text and token messages the DB writer, the writer column list and the noise message are exact | AssertionError: expected 'DID NOT THROW' to contain 'needs s11, s21, s12, s22; absent: s12…' |
| N13a | trace.ts | finite-number check accepts NaN and Infinity | 3 | edges.test.ts :: constructor messages and defaults names the field that is wrong | AssertionError: expected 'network trace: referenceOhms = NaN mu…' to match /referenceOhms must be a finite number/u |
| N13b | touchstone.ts | reader token check accepts non-finite tokens | 1 | touchstone.test.ts :: reader: rejections name the line non-finite and non-numeric tokens | AssertionError: expected [Function] to throw error matching /line 2: ".*" is not a finite decimal …/ but got 'network trace: s11[0].re must be a fi…' |
| N14 | trace.ts | strictly increasing relaxed to non-decreasing | 1 | trace.test.ts :: createNetworkTrace validation rejects frequencies that are not strictly increasing | AssertionError: expected [Function] to throw error matching /strictly increasing/ but got 'network trace: frequencies 1000000 an…' |
| N15 | bridge.ts | partial trace bridged by assuming s12 = s21 and s22 = s11 | 3 | touchstone.test.ts :: measuredChannels (declared channels) declared channels drop the others: absent, never zero | AssertionError: expected [Function] to throw an error |
| N16a | text.ts | text byte-limit check removed | 3 | edges.test.ts :: text and token messages names the input kind when text is oversized or not a string | AssertionError: expected 'Touchstone line 1: no option line' to match /^Touchstone: input is larger than 83…/u |
| N16b | touchstone.ts | reader point-limit check removed | 1 | touchstone.test.ts :: reader: limits are checked before parsing accepts the maximum point count and rejects one more at that line | AssertionError: expected [Function] to throw error matching /line 20002: more than 20000 points/ but got 'network trace: 20001 points exceeds t…' |
| N17 | touchstone.ts | measuredChannels ignored: undeclared columns stay present | 2 | properties.test.ts :: properties (seeded) reading with measuredChannels never keeps an undeclared channel and never zero-fills | Error: Property failed after 1 tests |
| N18 | bridge.ts | bridge ignores channelsDeclared (`if (!trace.channelsDeclared)` becomes `if (false)`) | 3 | edges.test.ts :: cascade guards cascade refuses a trace whose channels are not declared measured, and accepts declared ones | AssertionError: expected 'DID NOT THROW' to match /channelsDeclared is false/u |
| N19 | trace.ts | channelsDeclared defaults to true (`declared ?? false` becomes `declared ?? true`) | 3 | trace.test.ts :: constructor messages and defaults defaults: validity has exactly one valid entry per point, undeclared flag defaults false | AssertionError: expected true to be false // Object.is equality |
| N20 | measure.ts | passivity decision uses sqrt of the sum of squares instead of Math.hypot | 1 | review-fixes.test.ts :: F3 and F11 one definition of \|S11\| for the passivity decision one ulp above 1 is non-passive and is not clamped (the core refuses it too) | AssertionError: expected false to be true // Object.is equality |

N17 note: the declared-channels test (touchstone.test.ts, "declared channels drop the others: absent, never zero") fails first on the
present-channel list; the same test then asserts that the four-term bridge throws naming "absent: s12, s22", which is the bridge
check the mutation is meant to hit. The seeded property test also kills it.

## Stryker (scoped to packages/network/src)

Config: research/mutation/stryker.network.config.json. Final run, 1338 mutants (run after the review fixes; measure.ts was rerun
alone after its last test was added, the other files are from the full run).

| Status | Count |
|---|---:|
| Killed | 1298 |
| Survived | 26 |
| Timeout | 14 |
| NoCoverage | 0 |
| CompileError | 0 |

Unresolved survivors (not covered by an equivalence proof): 0. Survivors by file: bridge 0, measure 6, native-json 4, text 4,
touchstone 7, trace 5; each has an entry with a proof in docs/validation/mutation-equivalents.json (file suffix network/src/...).
Score 97.9% raw over the counted mutants, 27 diagnostic mutants excluded by the summary tool. After the review the earlier
`<` against `<=` grid-spacing equivalence was withdrawn: the pair 4503749999981985 Hz and 4503750000000000 Hz (exact difference
18015 equals 4 * 1e-12 * f) is accepted by `<=` and rejected by `<`, and review-fixes.test.ts kills the mutant. The
`validity` guard equivalence is gone too: the trace is branded, so the guard cannot see an undefined entry. The earlier first-run
note: the first full run had 84 survived, 12 timeout and 3 no-coverage; those were killed by tests or proven equivalent.
