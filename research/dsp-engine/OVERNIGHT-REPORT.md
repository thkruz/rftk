# rftk DSP overnight report (2026-12-14 to 15)

Not run live against a radio, and no live SDR test. Everything below ran locally on Venus. Nothing was pushed, so no GitHub CI result exists for any of it.

## Strongest result

One command runs a deterministic IQ recording through the production TypeScript API on every backend. It checks the results against independent numpy expectations, swaps the file source for a synthetic one with a byte-identical graph, and repeats with gaps.

```text
cd <path to the rftk checkout>
# if the Rust toolchain is not on PATH: export RUSTUP_HOME=<rustup dir> CARGO_HOME=<cargo dir> PATH="<cargo dir>/bin:$PATH"
pnpm install --ignore-workspace
pnpm demo:dsp          # 19 passed, 0 failed, 0 skipped (re-run by coordinator at aec8c25, 02:08 ET)
pnpm conformance:dsp   # native Rust + TS, phase-1 cases and 123-check discontinuity matrix
pnpm test:dsp && pnpm test:dsp-wasm && pnpm test:dsp-node && pnpm test:dsp-browser
```

How to use it is in `examples/dsp/README.md`. The source-swap example is `examples/dsp/swap-sources.ts`.

**Main limitation:** fixture conformance is complete for the 105 metrics that carry a tolerance (the 35 previously missing kernels are in `MISSING-METRICS.md`, all Experimental). `tone_freqs_hz` uses the joint-ml estimator on all five backends (ts, wasm, wasm-simd, addon, native Rust binary); the old centroid fails 3 tight limits on every one of them (`RFTK_FREQ_ESTIMATOR=centroid`). No tolerance was loosened.

## Branch and commits

| Item | Value |
|---|---|
| Integration branch | `dsp/production-integration` at `aec8c2500b66719ffbde5dfae12c418bb4e3c1d8`. Local only, signed commits. |
| Base | develop `2ea680f` (PR #27 merge) |
| Research import | `42da817`, taken from `research/dsp-engine-feasibility` `d0537e2`. That branch contains the API rev 2 commit `81257da` and the fixtures commit `d01799f`. The research branch was not rewritten. |
| Phase 1 (Rust + TS kernels, contract) | `3233f4a` |
| Phase 2 (API, demo) merge | `c4077aa`, from `dsp/ovn-api` `736c564` |
| Phase 3 (WASM, Worker transport, napi) merge | `f2a21d8`, from `dsp/ovn-wasm` `b65b348` |
| Phase 4 (iq-sources, discontinuities, Rust events) merge | `e0d5557`, from `dsp/ovn-src` `a4744f2` |
| Integration and evidence | 10 commits, `e0d5557..aec8c25` |
| Dish rows (plan 7.4), separate | `verify/dish-phase3` `85e9cff`, worktree `rftk-dish` |

New code:
- Rust crates: `crates/rftk-dsp`, `crates/rftk-dsp-wasm` and `crates/rftk-dsp-node`.
- TypeScript packages: `packages/dsp-types`, `packages/dsp`, `packages/dsp-wasm`, `packages/dsp-node` and `packages/iq-sources`.
- Conformance: `conformance/dsp/`.
- Harness: `examples/dsp-browser/`.

The analytical `rftk` package is unchanged: `verify:pack` shows no DSP files and no new dependencies.

## Backend conformance

The fixture suite has 105 metrics that carry a tolerance. The discontinuity matrix has 123 checks, with expectations from `conformance/dsp/discontinuity.py`.

| Backend and transport | Artifact | Tight fixtures (passed / failed / missing of 105) | Discontinuity matrix | Verified workloads | Main blocker |
|---|---|---|---|---|---|
| TS, in-process | `@rftk/dsp` at `aec8c25` | 105 / 0 / 0 | 123 / 0 / 0 | phase 1 cases, demo, matrix | none for the fixtures |
| WASM scalar, Node and Brave 159 Worker | `packages/dsp-wasm/dist`; hashes in `ovn-wasm-result.md` | 105 / 0 / 0 | 123 / 0 / 0 | the same, plus transport 34/34 (SAB and transfer, with and without isolation) | Same |
| WASM SIMD, same transports | same | 105 / 0 / 0 | 123 / 0 / 0 | the same; v128 use was not confirmed by disassembly | Same |
| Native Rust binary | `rftk-conformance` | 105 / 0 / 0 | 123 / 0 / 0, plus phase-1 193/193 | phase 1, matrix, fixtures (`rftk-fixtures`) | Same |
| Node addon (napi, win32-x64 only) | `packages/dsp-node` | 105 / 0 / 0 | 123 / 0 / 0 | the same | Other platforms not built |

Independence: the five backends are two implementations. `wasm`, `wasm-simd`, the addon and the native binary all run `measure.rs`; only `ts` runs `measurements.ts`. Five backends agreeing is not five independent confirmations. See `COVERAGE.md` and `MISSING-METRICS.md` for the declared `n_symbols` echo and the vacuous qam16 BER tolerances.

All five backends score 105 / 0 / 0 in all three `check.py` modes (default, `--tight`, `--tight --require-all`), measured 2026-12-15. With `RFTK_FREQ_ESTIMATOR=centroid` the earlier measurement was 70 / 0 / 35 (before the 35 kernels) by default and 67 / 3 / 35 with `--tight` and `--tight --require-all`. Logs are in `ovn-int-result.md`.

## Performance

The production path was measured on an idle machine: CPU mean 3.9% (max 9.0%) over 30 s before the runs. Each run used 50 ms blocks, an 8-block ring, cs16 input and a 4096-point FFT. Raw data is in `reports/dsp/perf/`.

| Rate and channels | Block / queue | Mean RTF | p99 processing (of 50 ms) / first-sample latency | Lost samples / late blocks | Peak memory | Idle status |
|---|---|---|---|---|---|---|
| addon, 1 channel, 20 MS/s, 600 s | 50 ms / 8, in-process | 0.181 | 9.67 ms (max 16.6) / not measured | 0 / 0 | 105 MB, +0.8 | idle at start |
| wasm-simd, 1 channel, 20 MS/s, 600 s | 50 ms / 8, in-process | 0.216 | 11.58 ms (max 23.4) / not measured | 0 / 0 | 137 MB, +0.6 | idle at start |
| addon, channel and full band, 2.4 and 8 MS/s, 30 s | same | 0.026 to 0.093 | 1.6 to 5.5 ms | 0 / 0 | 100 to 161 MB | idle at start |
| wasm-simd, channel and full band, 2.4 and 8 MS/s, 30 s | same | 0.031 to 0.183 | 2.0 to 9.9 ms | 0 / 0 | 133 to 181 MB | idle at start |
| wasm scalar, channel and full band, 2.4 and 8 MS/s, 30 s | same | 0.032 to 0.219 | 1.9 to 12.0 ms | 0 / 0 | 134 to 192 MB | idle at start |
| TS backend | not run | | | | | |
| 4 browser and 8 native channels, 20 MS/s | not run | | | | | stays Experimental |
| Worker transport throughput | not run | | | | | |

Notes on the measurements:
- Every row is a single run on one machine, with idle checked only at the start. They are smoke evidence and do not make a release profile.
- First-sample latency was not measured in the production harness.
- The earlier research benchmark (`d0537e2`) ran under load for all phases except one. Its latency presets and noise bands are still unconfirmed.

## Tests, mutation, CI

- **Root analytical CI:** `pnpm --ignore-workspace run ci` exits 0 at `aec8c25`, re-run by the coordinator. 2398 tests pass and the generated artifacts are fresh.
- **Rust:** fmt and clippy (`-D warnings`) are clean on all crates.
- **Linting:** root lint does not cover `packages/`, which has 96 existing lint errors. This is not fixed.
- **Stryker, raw scores:**
  - `kernels.ts`: 86%
  - other dsp files: 63% (`pipeline.ts` 41%)
  - iq-sources: 68%

  Stryker was not re-run after the new kernel tests. Per-mutant dispositions for the low-scoring files are not written yet.
- **cargo-mutants** (convert, nco, events, pipeline): 172 of 240 mutants tested, 130 caught and 38 missed. The run hit its 55-minute bound, and the follow-up tests killed all the missed ones except one equivalent nco mutant. The dispositions are in `crates/rftk-dsp/tests/mutant_dispositions.rs`.
- **Coverage:** every new export is marked Experimental in `research/dsp-engine/COVERAGE.md`. The analytical matrix rules were not changed.

## Defects found and fixed overnight

Each fix has a regression test.
- The TS NCO is now index-anchored across known loss and seeks, decimation resyncs, and a partial FFT at end of file is discarded and counted (`eae82bc`).
- The Rust crate had no event input, so it reset phase on every gap. Rust now matches TS.
- Receiver counters, `finish()` after dispose, and `exactPhase` NaN for subnormal steps were fixed.
- **The known-gap demo fixture generator was corrected.** It had assumed the decimation grid restarts at each segment. API.md R1/R2 and the independent `discontinuity.py` model both keep the absolute grid. This changed `demo-expect.json`. It is a change to expected values, so please review it.

Parked: Rust `exact_phase` falls back to f64 for steps below 2^-74. TS is exact there. No change was made.

## Deviations from API.md rev 2 (to reconcile)

- `createSigmfSource` returns a Promise.
- End of stream is a zero-count frame carrying an `end` event.
- `IqSource` and `IqSink` live in iq-sources, not dsp-types.
- There is no `pnpm-workspace.yaml`. Packages resolve through vitest aliases and tsconfig paths, so the root lockfile and the analytical package stay unchanged.
- `@rftk/dsp` does not auto-load the addon. Callers use `registerNative`.

## Dish rows (separate branch, not merged)

Both rows are promoted to Verified for implementation correctness only, against 3315 independent mpmath cases. Model validity was checked against theory only, with no measured antenna data. See the dish worker result file (not in the repo).

## Remaining processes and evidence

- No agents are running. The overnight watchdogs have ended.
- Worktrees `rftk-overnight`, `rftk-ovn-api`, `rftk-ovn-wasm`, `rftk-ovn-src` and `rftk-dish` are kept so they can be recovered.
- Raw evidence is in the audit scratch folder (outside the repo, not committed):
  - `ovn-p1-result.md`, `ovn-api-result.md`, `ovn-wasm-result.md`, `ovn-src-result.md`, `ovn-rgap-result.md` and `ovn-int-result.md`;
  - the folders of the same names;
  - `coord-final/`.

  Data is also in `reports/dsp/` in the worktree.

## Decisions for Ted

1. **Dish rows:** should Verified for implementation correctness only, with model validity stated as unproven, count as Verified? Or should those rows stay Implemented until measured-antenna data exists?
2. **Corrected known-gap fixture:** please accept or reject the decimation grid staying absolute across gaps (generator and `demo-expect.json`).
3. **Centroid estimator:** for the 3 `tone_freqs_hz` tight failures, choose between a better estimator, such as parabolic or Jacobsen interpolation, and recording that the tight limit is out of reach for a centroid estimator.

## Next executable step

1. Add a fixture runner to `rftk-conformance` so native Rust emits its own fixture result JSON.
2. Close the 35 missing metrics, starting with the kernels that already exist.
3. Repeat the idle performance protocol with repeats, and add first-sample latency and Worker transport throughput.

## Ted's decisions (2026-12-15)

1. Dish rows: keep Verified, scoped to implementation correctness; publish physical model validity (unvalidated against measurements) as a separate property in the accuracy report.
2. Known-gap fixture: accepted. Clarify in API.md that the decimation grid is `(index - anchor) % M`, not absolute index modulo M; keep regressions for known and unknown loss, nonaligned starts and gaps not a multiple of M.
3. Frequency estimator: improve it in the production measurement API; keep every fixture, tolerance and baseline. If a limit proves unattainable, document the limitation and its conditions.

Next milestone: 105/105 tight reference metrics on all five backends, zero missing or skipped, no relaxed tolerances. Multichannel stays Experimental until measured.
