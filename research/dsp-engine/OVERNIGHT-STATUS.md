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

---

# Overnight status: phase 2, executable API (branch `dsp/ovn-api`, based on 3233f4a)

Owner: the ovn-api worker. Result file: `D:/code/tmp/rftk-audit/ovn-api-result.md`.

## What now runs
- `compileReceiver(graph, info, options)` then `start(source, { signal })`, `stop()`, `dispose()`, repeated start, AbortSignal. Fixed built-in blocks; unknown kinds and fields are `InvalidGraph`, unimplemented detectors and averaging modes `UnsupportedOperation` (`packages/dsp/src/api/receiver.ts`).
- `Source` interface, `MemorySource` (with injectable gaps), `syntheticToneSource`, and `FixtureSource` (raw interleaved file plus sidecar JSON, hash-checked; import from `@rftk/dsp/fixture`, Node only).
- Each output carries backend, precision, FFT implementation, build, input hash, graph hash, transport, counters and validity. Only `ts` runs; a forced `native`, `wasm` or `wasm-simd` throws `BackendUnavailable`; `auto` records why each better backend was skipped (`fallbackReason`).
- Calibration: the application supplies a record, `dbm` exists only on an output whose status is `applied`, and unknown centre or unreported gain gives `out-of-validity`. Types added to `@rftk/dsp-types` (`calibration.ts`, additive).
- Gaps: known loss, announced unknown loss, unreported jump and a recorded file gap each produce a `DiscontinuityRecord`, discard the spanning window, report the first valid output and never emit across the gap. Counters: samples in, out, discarded, frames discarded, tail.
- `pnpm demo:dsp` (see `examples/dsp/README.md`). Expectations come from `conformance/dsp/generate.py` (extended; `phase1-cases.json` is unchanged).

## Decisions (recorded, not asked)
- The compiled receiver is bound to format and sample rate, not to a source; the centre frequency comes from the source at each start.
- Any frame event (loss, seek, retune, gain-change) starts a new segment because the phase 1 pipeline resets on all of them.
- A known loss advances the stream index; an announced unknown loss does not (the size is unknown); an unreported jump is reported as `jumpSamples`, never as a loss count.
- The demo graph is the phase 1 graph (fft 256, 8 averages, decimation 4), so the Rust `rftk-conformance` binary can check the same recording through its existing fixture schema (`demo-cases.json`, first 8192 samples).
- Calibration expiry uses an injectable clock; no timestamp is ever written to an output.
- Typecheck of `packages/dsp` with its own tsconfig fails on `baseUrl` under the root TypeScript version (phase 1 file, not touched); checked with a scratch tsconfig instead.

## Not done
No WASM or napi backend through the API (other workers). The Rust crate is checked beside the API through its binary, not through `compileReceiver`. No mutation run on the new code.
## ovn-wasm (branch dsp/ovn-wasm): WASM, Worker transport, napi addon (phase 3)
- WASM: `crates/rftk-dsp-wasm` (raw `rfw_*` C ABI, no wasm-bindgen; registry-checked offsets and lengths, 16-byte aligned, caps 256 MiB / 128 MiB / 64 handles; `panic=abort`). Scalar and SIMD (`+simd128`) builds from the same `rftk-dsp` crate. `packages/dsp-wasm` loader checks sha256, engine SIMD support, no imports, exports, ABI and the simd flag before use. Build: `node packages/dsp-wasm/scripts/build.mjs` (dist/ git-ignored).
- Conformance: TS port of the Rust runner with identical check IDs; `phase1-cases.json` gives 193 passed / 0 failed / 0 missing / 193 total for wasm and wasm-simd, in Node and in a headless Brave dedicated Worker (isolated and non-isolated pages). `@rftk/dsp` `detectBackends()` now reads a registry; forced wasm that cannot load throws.
- Transport (`packages/dsp/src/transport`): SharedArrayBuffer SPSC ring (drop-newest, loss counted by the producer) and a pooled transferable fallback; 9 scenarios x 34 checks per combination in Brave (overflow, slow consumer, slot wrap, abort during wait, restart, crash, missing output, bad wasm). Input loss exactly once, apart from display drops. `pnpm test:dsp-browser`.
- napi addon (experimental): `crates/rftk-dsp-node` builds (napi 3, needed `FftBackend: Send`, additive change in `rftk-dsp`); 193/193 conformance in Node; sync and thread-pool `processAsync`. `pnpm test:dsp-node`.
- Decisions: raw C ABI over wasm-bindgen; serde excluded from wasm; no pnpm workspace file (aliases); puppeteer-core only inside `examples/dsp-browser`; `pipeline.ts` still throws for non-ts backends, wasm use goes through `getWasmBackend`.
- Root `pnpm run ci` exit 0. Result and hashes: `D:/code/tmp/rftk-audit/ovn-wasm-result.md`.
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

## Phase 5: integration and evidence (branch `dsp/production-integration`, result `D:/code/tmp/rftk-audit/ovn-int-result.md`)
- Base e0d5557; commits on top are signed and unpushed. Final SHA is in the result file and `git log`.
- Integration: event wire codec (`crates/rftk-dsp/src/wire.rs`, `packages/dsp-wasm/src/wire.ts`); events, segments, counters and end report exposed through wasm (`rfw_push`, `rfw_set_center`, `rfw_segment_*`, `rfw_counters`, `rfw_end_report`) and the napi addon; `Pipeline` delegates to an engine on non-ts backends. Discontinuity matrix 123/123 on ts, wasm, wasm-simd, addon and the Rust binary (`reports/dsp/discontinuity-*.json`).
- Defects fixed (each with a regression test): known-gap demo fixture assumed the decimation grid restarts at the segment start (it is kept on the absolute grid, API.md R1/R2); receiver counters counted ceil(input/D) instead of the kept grid; `receiver.finish()` read counters after dispose on engine backends (`packages/dsp-wasm/test/receiver-gap.test.ts`); `exactPhase` returned NaN for subnormal steps (`packages/dsp/test/kernels-mutants.test.ts`); browser runner lacked an output directory.
- Fixtures: `pnpm fixtures:dsp` (set `RFTK_PY` to the pinned python) writes `reports/dsp/fixtures-*.json`. Same counts on ts, wasm, wasm-simd, addon: default tolerance 70 passed, 0 failed, 35 missing of 105; `--tight` 67 passed, 3 failed, 35 missing. The 35 missing metrics (symbol, AM, FM, phase-jump and similar) have no kernel. Rust binary has no fixture runner (not run).
- Independent checks (`examples/dsp/independent-checks.ts`): Parseval, FIR impulse, passband and stopband, IQ orientation, TS non power-of-two rejection; pass on all four backends.
- Mutation (configs `research/mutation/stryker.dsp.config.json`, `stryker.iq-sources.config.json`; baseline files untouched): see the result file for numbers. cargo-mutants pilot on convert, nco, events, pipeline with `--in-place` (the conformance tests read `../../conformance`, which a copied tree lacks).
- Performance (`pnpm perf:dsp --backend <b> --rate <sps> --mode channel|fullband --seconds <s>`; `reports/dsp/perf/`): machine idle (CPU mean 3.9 percent over 30 s). 30 s smoke runs at 2.4 and 8 MS/s on addon, wasm-simd and wasm, plus 600 s at 20 MS/s on addon and wasm-simd: zero lost samples, zero late blocks, flat memory. Production path tables only; the research tables in `research/dsp-engine/bench` are separate.
- Root `pnpm run ci` green. Root lint covers `src test validation/lib scripts` only; widening it to packages/ shows 96 existing format and import errors (not done).
- Next command: `pnpm --ignore-workspace run ci`, then `pnpm --ignore-workspace run test:dsp && pnpm --ignore-workspace run test:dsp-wasm && pnpm --ignore-workspace run test:dsp-node && pnpm --ignore-workspace run conformance:dsp && pnpm --ignore-workspace run demo:dsp`.
