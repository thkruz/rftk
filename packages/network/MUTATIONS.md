# Mutation evidence for @rftk/network

Two independent mutation checks. Neither runs against anything but this package's own source in an isolated copy.

## Hand-seeded mutations N01 to N17

Each variant is applied alone to a copy of the package in a scratch directory (never the worktree). The harness requires the
edit to match exactly once, runs the full package suite, and records the failing assertions. N04, N06, N08 and N13 to N16 have
lettered variants of the same fault. Result: **25 variants, 25 killed, 0 survived.**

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

N17 note: the declared-channels test (touchstone.test.ts, "declared channels drop the others: absent, never zero") fails first on the
present-channel list; the same test then asserts that the four-term bridge throws naming "absent: s12, s22", which is the bridge
check the mutation is meant to hit. The seeded property test also kills it.

## Stryker (scoped to packages/network/src)

Config: research/mutation/stryker.network.config.json. Final run, 1236 mutants.

| Status | Count |
|---|---:|
| Killed | 1195 |
| Survived | 28 |
| Timeout | 13 |
| NoCoverage | 0 |
| CompileError | 0 |

Unresolved survivors (not covered by an equivalence proof): 0. Survivors by file: bridge 0, measure 7, native-json 4, text 4,
touchstone 7, trace 6; each has an entry with a proof in docs/validation/mutation-equivalents.json (file suffix network/src/...).
The first full run had 84 survived, 12 timeout and 3 no-coverage; the survivors were killed by test/edges.test.ts (UTF-8 length
boundaries, exact error messages and token truncation, decimal forms, blank runs, sample-matching tolerance direction, cascade
guards, limit boundaries) or proven equivalent. One equivalence (trace.ts, `<` against `<=` at the grid-spacing limit) rests on a
search, not a construction: it needs a rounded product to be an exact multiple of ulp(f), and 5 million random frequencies
found none.
