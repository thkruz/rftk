# Overnight status: phase 1 (production integration)

Branch `dsp/production-integration`. Worktree `D:/code/kruczek-labs/01-aerospace/signal-range/rftk-overnight`.

## Milestone 3: phase 1 exit met (native Rust and TypeScript both pass the same case)
- Tested SHA: see the result file `D:/code/tmp/rftk-audit/ovn-p1-result.md` (it names the final commit).
- Rust: `rftk-conformance` 193/193 checks; `cargo test --release` 8 tests (1 fixture run, 1 high-precision FIR, 6 contract incl. gap).
- TS: `@rftk/dsp` 107 tests (90 fixture, 16 contract, 1 high-precision FIR), `@rftk/dsp-types` 2 tests.
- Root `pnpm run ci` exit 0 (log `D:/code/tmp/rftk-audit/ovn-p1/ci.log`); pack contents unchanged (10 files, no new runtime deps: `ovn-p1/pack-contents.txt`).
- Mutation sanity: flipping the NCO sign fails 18 Rust checks and 9 TS tests, so the fixture discriminates sign.
- Evidence: `D:/code/tmp/rftk-audit/ovn-p1/rust-result.json`, `conf.log`.

## Decisions (recorded, not asked)
- bigint wire form is the object `{"$bigint":"<decimal>"}` (cannot collide with a plain string).
- No `pnpm-workspace.yaml` yet: a workspace file would change the root lockfile and the root installs with `--ignore-workspace`. Packages resolve `@rftk/dsp-types` by a vitest alias and tsconfig paths. Package manifests already say `workspace:*`; the coordinator adds the workspace file and relocks at integration.
- NCO keeps the decision's f64 phase accumulator (wrapped each step), so TS and Rust phases are bit-identical; drift bound n*2^-53 cycles.
- Only backend runnable from `@rftk/dsp` is `ts`; `native`, `wasm`, `wasm-simd` report unavailable with a reason, forced requests throw `BackendUnavailable`. Rust is verified by its own binary against the same fixture, not through Node.
- `serde_json` (conformance feature only) is not pinned `=`: the cached serde 1.0.229 is yanked; Cargo.lock holds the resolved versions. rustfft stays `=6.4.1`.
- Phase 1 graph: one linear chain convert, nco-mix, fir, spectrum. Averaging `none`/`linear` and detector `power-average` only; others are `UnsupportedOperation`.
- Fixture generator output is committed (`conformance/dsp/phase1-cases.json`, 0.7 MB); regenerate with the pinned venv.

## Blockers
None for phase 1. Not done (later phases): WASM, napi addon, SigMF/file reader, Worker transport, release-profile data, mutation runs on the new code, fixture-baseline (`check.py`) runs for the production backends.

## Next command
`pnpm conformance:dsp` (needs RUSTUP_HOME=D:\rust\rustup, CARGO_HOME=D:\rust\cargo and cargo on PATH).

## Phase 4: sources and discontinuities (branch `dsp/ovn-src`, result `D:/code/tmp/rftk-audit/ovn-src-result.md`)
- Commits on 3233f4a: eae82bc kernel fix (NCO index-anchored across known loss and authoritative seek, FIR decimation resync, partial-frame end policy, segment records), c1f1e9f `@rftk/iq-sources` (synthetic, raw file, SigMF 1.2.6), 55e851d discontinuity matrix.
- Matrix: `conformance/dsp/discontinuity.py` (Fractions and numpy, never rftk output) writes `discontinuity-cases.json`: 14 scenarios x small and 2^60+5 base, 28 cases; TS test `packages/iq-sources/test/discontinuity.test.ts` also has hand-derived rows (backward seek, bad seek, bad known-loss count, rate change, retune plus overflow reset once).
- Tests: dsp 110, dsp-types 2, iq-sources 163 (123 matrix, 19 SigMF, 21 synthetic and raw). Mutation checks: NCO re-anchor on known loss fails 10, zeroed decimation resync fails 38.
- Decisions: first frame anchors the NCO segment-relative (keeps the phase 1 fixture and Rust valid); later known-loss and seek segments are index-anchored via exact BigInt rational phase. Exactness beyond 2^53 needs a dyadic step; a non-dyadic double step is not ideal-rational there.
- Deviations: `createSigmfSource` returns a Promise (file reads); stream end is a zero-count frame with an `end` event; `IqSource`/`IqSink` types live in iq-sources, not dsp-types; synthetic supports tone, noise, dc-offset, clip, cfo only (am/fm/psk/qam, iq-imbalance throw UnsupportedOperation).
- FINDING: the Rust crate resets the NCO to phase0 on every gap and cannot tell known from unknown loss (`process(bytes, start_sample)` has no event input). It now diverges from TS on known-gap phase. Fix needs an events or known-loss argument in the crate API; not mirrored here (crate owned elsewhere).

## Rust discontinuity parity (branch `dsp/ovn-src`, result `D:/code/tmp/rftk-audit/ovn-rgap-result.md`)
- Closes the Phase 4 FINDING above. `Pipeline::push(bytes, start_sample, &[StreamEvent])` (new `events.rs`) covers known and unknown loss, seek, retune, gain-change, rate-change and end with the TS semantics: index-anchored NCO (`nco::exact_phase`, exact i128 rational, same vectors as TS), decimation resync, one reset per boundary, inferred unknown loss for an unexplained gap, discard-and-count at end. `process(bytes, start)` is unchanged in signature (= `push` with no events).
- Check: `rftk-conformance conformance/dsp/discontinuity-cases.json` (also run by `pnpm conformance:dsp`) runs the 28 cases (14 scenarios x base 0 and 2^60+5) plus the 6 hand-derived rows under the TS test titles: passed 123, failed 0, missing 0, total 123. Mutations (always re-anchor; no decimation resync) fail 38 and 30.
- Decisions: `DspError` gained `ReconfigurationRequired` and `SourceFailed` (TS codes; the one non-additive change for a wrapper that matches the enum exhaustively). `SpectrumFrame` gained `warmup` and `center_frequency_hz`. `GainChange` carries no hardware payload. Stream centre is set with `Pipeline::set_center_frequency_hz` (default unknown) so `Config` is unchanged. Three pre-existing clippy lints (new toolchain) fixed in convert.rs, format.rs, conformance.rs.
