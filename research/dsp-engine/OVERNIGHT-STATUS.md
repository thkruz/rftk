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
