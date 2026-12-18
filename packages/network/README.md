# @rftk/network

**Tier: Experimental. Verification status: not verified.**

Offline network-analyzer data and the maths on it. A `NetworkTrace` holds S-parameters against frequency for one or two
ports; the package reads and writes Touchstone version 1 files (`.s1p`, `.s2p`) and a native JSON form, and computes
insertion loss, return loss, SWR, input impedance and the effect of a trace on a matched small-signal tone. It is pure
data and arithmetic: inputs are strings and plain objects, and it has no device, serial, USB, file-system or network
access (`test/isolation.test.ts` scans the import graph for that). It takes no part in any measurement; it cannot
connect to an instrument.

Experimental means the API and numbers may change without notice, no entry in rftk's Verified matrix refers to it, and
the tolerances in `TOLERANCES.md` are test tolerances, not accuracy claims. The package is private and not part of the
published `rftk` build. TypeScript only.

## Data model

`createNetworkTrace(input)` validates an untrusted object and returns a frozen copy. It throws `RftkDomainError` on:

- a frequency grid that is not strictly increasing, finite and non-negative;
- a reference impedance that is not a real positive finite number;
- a port count other than 1 or 2, or more than `NETWORK_MAX_POINTS` (20000) points;
- a channel that is not present at every frequency, a value that is not finite, or a channel not valid for the port count;
- grid spacing too small to tell two frequencies apart at the matching tolerance (see `TOLERANCES.md`).

Fields: `frequenciesHz`, `referenceOhms`, `portCount`, `presentChannels`, `channels` (`s11`, `s21`, `s12`, `s22`, each
a complex array or absent), `validity` (one `{valid, reason?}` per point), `orientation` (which port each channel
drives: `s11` and `s21` drive port 1, `s12` and `s22` drive port 2) and `channelsDeclared`. There are no provenance,
calibration or instrument fields.

Conventions: the reference impedance is `referenceOhms` (and `z0Ohms` as the argument of `reflectionView`); the core
library elsewhere says `z0`, `characteristicOhms` or `z0Ohm`. The unit suffix is kept on purpose and the names are not
aliased. `reflectionView`, `sampleAt` and `insertionLoss` take positional arguments; the result fields `db` and `ohms`
carry the unit but not the quantity (the core says `returnLossDb`).

A trace is only a trace when `createNetworkTrace` made it (directly, or through `readTouchstone`, `parseNetworkTraceJson`
or `cascadeTraces`, which call it). The constructor registers each result in a module-private `WeakSet`; every public
function that takes a trace rejects any other object, including a spread copy or a JSON clone, with
`network trace: not a NetworkTrace`. `isNetworkTrace(x)` tests it.

An absent channel is never zero-filled. A measured zero is a value (`present`, equal to 0); an unmeasured channel is
`undefined` and is not in `presentChannels`. Every function that needs a channel throws, naming it, when it is absent.

### Declared channels

A Touchstone file has a column for every channel, whether or not the instrument measured it (a one-path two-port sweep
fills S12 and S22 with zeros). Pass the channels the instrument really measured:

```ts
readTouchstone(text, 2, { measuredChannels: ['s11', 's21'] });
```

The other columns are dropped and marked absent, never kept as zeros, and `trace.channelsDeclared` is `true`. Without the
option every column is kept and `channelsDeclared` is `false`: the data says nothing about which channels were measured.
`channelsDeclared` defaults to `false` everywhere: in `createNetworkTrace` and in the JSON parser an omitted flag is
`false`, and only a caller who passes `true` states that the channels were measured. The two-port bridge refuses an
undeclared trace.
`channelsAllZero(trace)` reports, per present channel, whether every sample is exactly zero. It is a warning sign for an
undeclared forward-only sweep, it never changes the data, and a channel that is all zero is not thereby wrong. The JSON
form carries `channelsDeclared`.

## Touchstone

`readTouchstone(text, portCount, options?)`. The caller states the port count; it is never guessed from the data.

Accepted: the option line `# <unit> S <RI|MA|DB> R <ohms>` (units Hz, kHz, MHz, GHz, any case, any field order; the
specification defaults GHz, S, MA, R 50 apply to omitted fields), `!` comments, blank lines, tabs, LF, CRLF and CR line
ends, one leading byte-order mark, wrapped data (a point may span lines, a new point starts a new line), and the two-port
column order S11, S21, S12, S22.

Rejected, naming the line: no option line, a second option line, an option line after data (the specification ignores
extra option lines; rftk rejects them, because a silent change of units is worse than an error), parameter types Y, Z,
H and G, `[Version]` and every other bracketed keyword (version 2.0), more than two ports, noise parameter blocks,
non-numeric and non-finite tokens (`nan`, `inf`, `1e999`, hex), number tokens longer than 64 characters (refused before any
pattern runs), more than 32 tokens on a data line or 16 on the option line (refused after that many are read, not after the
whole line is split), an angle above 1e6 degrees in magnitude, a DB value outside [-2000, +2000] dB (10^-100 to 10^100 in
field ratio; below about -6464 dB the power would underflow to an exact zero, which the reader never manufactures), wrong value counts, frequencies that do not strictly
increase (duplicates too), zero, negative or complex `R`, control characters, non-ASCII outside comments, and input over
the limits.

`writeTouchstone(trace, { format?, unit? })` writes a one-port file from `s11`, or a two-port file only when all four
channels are present. A partial two-port trace is refused: a file with zeros for the unmeasured channels would read back
as a measured network with zero transmission and zero reflection on those channels.
Raw input echoed in an error message is cut at 40 characters. Points flagged invalid are refused. `DB` refuses an exact zero magnitude.
Default format RI, default unit Hz.

Source: IBIS Open Forum, Touchstone File Format Specification Rev 2.0 (the version 1 rules are the "Rev 1.0" subset it
retains); see `docs/validation/bibliography.json`, id `ibis-touchstone-2-0`.

## Native JSON

`serializeNetworkTrace(trace)` / `parseNetworkTraceJson(text)`, schema `rftk.network-trace/1`. Complex values are
`[re, im]`, absent channels are left out, flagged points are listed as `invalid: [{index, reason}]`. Unknown schema
versions and unknown fields at every level are rejected. JSON has no negative zero, so a `-0` reads back as `0`.

## Maths

- `sampleAt(trace, channel, frequencyHz)`: the exact sample only. It throws when the frequency is not a sample (within
  a relative 1e-12), is outside the grid, when the channel is absent, or when the point is flagged invalid. It never
  interpolates, extrapolates or takes the nearest point.
- `insertionLoss(s21)` / `insertionLossAt`: `-20 log10 |S21|`; a transmission null returns `{kind: 'null'}`.
- `reflectionView(s11, referenceOhms)` / `reflectionViewAt`: return loss (`{kind: 'matched'}` at S11 = 0), SWR
  (`infinite` at |S11| = 1, `non-passive` above 1), input impedance through the core helper (`open` at S11 = +1,
  `non-passive` above 1). One definition of |S11| is used for the decision: `Math.hypot(re, im)`. Exactly 1 is passive
  (a lossless reactance such as the MA line `100 1 2.5` gives infinite SWR and a purely reactive impedance); one ulp above
  1 is non-passive and is never clamped, because the core `impedanceFromReflectionCoefficient` refuses it as well. When the
  sum of squares rounds above 1 although hypot is at most 1, that unit-magnitude gamma takes its exact unit-circle form (Z = j Z0 Im / (1 - Re), open at Re = 1) instead of the core call.
  `z0Ohms` must be positive on every branch.
- `applyMatchedTone(trace, {frequencyHz, inputDbm})`: output dBm = input dBm + 20 log10 |S21|, matched source and load,
  small signal. A null gives `-Infinity` dBm with `kind: 'null'`.
- `applyTwoTones(...)`: both outputs and `wantedToInterfererRatioChange`, the change in the wanted-to-interferer power
  ratio in dB. It is not an SNR: no noise is modelled. Example: wanted loses 2 dB, interferer loses 32 dB, the ratio
  improves by 30 dB while the wanted tone is 2 dB weaker.
- `twoPortSAt(trace, frequencyHz)`: the four-term `TwoPortS` of `src/link/two-port-sparam.ts` plus `referenceOhms` (pass it
  as `z0` to `sToAbcd`), only when all four channels are present, the trace is `channelsDeclared` and the point is valid.
  A trace whose channels were not declared measured is refused (its S12 and S22 may be filler zeros). S12 is never taken
  from S21 and S22 is never taken from S11. `cascadeTraces(a, b)` needs identical grids, identical reference
  impedances and declared traces, and returns a declared trace.
- `channelsAllZero(trace)`: see Declared channels.

No group delay, no phase unwrapping and no time-domain function is provided: they need interpolation and assumptions
this package does not make.

## Limits

`NETWORK_MAX_POINTS` 20000 points, `NETWORK_MAX_TEXT_BYTES` 8 MiB (checked on the string before any line is read: UTF-16
length first, then the exact UTF-8 length counted without allocating), `NETWORK_MAX_REASON_LENGTH` 200 characters.

## Testing

`pnpm exec vitest run --root packages/network`. Expected values come from `validation/reference/network-touchstone.py`
(NumPy only, own parser and formulas, `python -I`), which also writes the golden fixtures in `test/fixtures/`. See
`MUTATIONS.md` for the hand-seeded mutation table (N01 to N20) and the scoped Stryker run
(`research/mutation/stryker.network.config.json`).
