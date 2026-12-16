# DSP engine coverage inventory

Every export of the experimental DSP packages, the backends that implement it, the evidence that exists and its status. All rows are
**Experimental**: nothing here is Verified, because the validation matrix (`docs/validation/`) covers the analytical library only and
no row below has reached its definition of Verified (independent expectations, tolerances derived from the method, mutation
disposition recorded). "Evidence" names a test or a result file; paths are relative to the repository root. Generated on
branch `dsp/production-integration`; numbers come from `reports/dsp/` and the logs named in `OVERNIGHT-STATUS.md`.

Backends: `ts` (reference), `native` (napi addon `@rftk/dsp-node`, id `native` in the API), `wasm`, `wasm-simd` (raw C ABI),
`bin` (the Rust `rftk-conformance` binary over the same crate, not an API backend).

## `@rftk/dsp` (packages/dsp/src)

| Export | Backends | Evidence | Status |
|---|---|---|---|
| `convertIq` | ts (wasm, native: `convert` on the backend object) | fixture metrics dc_i, dc_q, clip_fraction, peak_component, zero_runs on all four backends (`reports/dsp/fixtures-*.json`); `test/fixtures.test.ts` | Experimental |
| `exactPhase`, `Nco` | ts, bin, wasm, native (through `Pipeline`) | phase1 fixture, discontinuity matrix 163 checks incl. beyond 2^53 index, orientation check (`examples/dsp/independent-checks.ts`) | Experimental |
| `Fir` | ts, bin, wasm, native | impulse response, passband and stopband gain against a direct DFT of the taps (independent checks), phase1 fixture | Experimental |
| `windowCoefficients`, `enbwBins` | ts | phase1 fixture, fixture tone estimators use the ENBW (BH4 window) | Experimental |
| `Fft`, `isPow2` | ts (rustfft in bin, wasm, native) | Parseval check on all four backends, non-power-of-two rejection on ts | Experimental |
| `Spectrum` | ts, bin, wasm, native | phase1 fixture, demo recording, fixture metrics (band and total power, tones) | Experimental |
| `Pipeline` | ts, wasm, wasm-simd, native | discontinuity matrix 163/163 on each backend (`reports/dsp/discontinuity-*.json`), receiver on wasm with a recorded gap (`packages/dsp-wasm/test/receiver-gap.test.ts`) | Experimental |
| `measureTonePhase`, `measureAm`, `measureFm`, `measureJumps`, `measureDigital`, `measureQpskCarrier`, `measureSignal`, `MEASURE_KIND` | ts, wasm, wasm-simd, native (addon), native binary (`rfw_measure`, napi `measure`, `rftk-fixtures`) | the 35 formerly missing fixture metrics, 105/105 tight on all five backends (`reports/dsp/fixtures-*.json`); independent synthetic vectors `packages/dsp/test/vectors/measure-vectors.json` (generator `reference/measure/gen_vectors.py`) run by `packages/dsp/test/measurements.test.ts` and `crates/rftk-dsp/tests/measure.rs` | Experimental |
| `compileGraph`, `memoryEstimate` | ts (plan is shared by every backend) | `test/compile.test.ts` and the graph validation tests | Experimental |
| `validateFrame` | ts (also applied before every engine push) | frame tests, malformed-frame cases in the matrix | Experimental |
| `canonicalJson`, `serializeGraph`, `graphHash`, `parseGraph` | ts | graph tests, provenance hash in the demo | Experimental |
| `sha256Hex`, `sha256Text` | ts | known-answer tests | Experimental |
| `TS_CAPABILITIES`, `detectBackends`, `assertAbi`, `selectBackend` | ts, wasm, native | backend selection tests, demo prints the reason for each unavailable backend | Experimental |
| `registerBackend`, `unregisterBackend`, `registeredBackend` | n/a | registry tests, used by `registerNative` | Experimental |
| `loadWasmBackend`, `getWasmBackend` | wasm, wasm-simd | loader checks sha256, ABI, no imports, required exports; dsp-wasm tests | Experimental |
| `registerNative` | native | `packages/dsp-node/test` | Experimental |
| `compileReceiver`, `Receiver`, `RECEIVER_BUILD` | ts, wasm, wasm-simd, native | `test/api-*.test.ts` on ts; demo on all four (`pnpm demo:dsp`); wasm gap test | Experimental |
| `validateCalibration`, `evaluateCalibration` | ts (no kernel) | `test/api-calibration.test.ts` | Experimental |
| `MemorySource`, `syntheticToneSource`, `encodeIq`, `bytesOf`, `bytesPerComplex` | n/a (sources) | `test/api-sources.test.ts`, gap tests | Experimental |
| `Source` (type only) | n/a | used by every test | Experimental |

## `@rftk/iq-sources` (packages/iq-sources/src)

| Export | Backends | Evidence | Status |
|---|---|---|---|
| `memorySource`, `blobSource`, `pathSource`, `toByteSource` | n/a | `test/sources.test.ts` | Experimental |
| `BYTES_PER_COMPONENT`, `bytesPerSample`, `rint`, `allocate`, `encodeComponent`, `decodeBytes`, `encodeBytes` | n/a | format tests incl. rounding and rails | Experimental |
| `RunSource` | n/a | pump tests (frame size independence, backpressure) | Experimental |
| `checkRate`, `checkCentre`, `createFileSource` | n/a | raw file tests | Experimental |
| `parseDatetimeNs`, `parseSigmf`, `SigmfSource`, `createSigmfSourceFromParts`, `createSigmfSource` | n/a | `test/sigmf.test.ts` | Experimental |
| `framePhase`, `createSyntheticSource` | n/a | `test/discontinuity.test.ts`, synthetic tests | Experimental |

## `@rftk/dsp-wasm` (packages/dsp-wasm/src)

| Export | Backends | Evidence | Status |
|---|---|---|---|
| `WasmBackend`, `WasmPipeline`, `engineSupportsSimd` | wasm, wasm-simd | conformance 193/193 per variant (node and Brave Worker), matrix 163/163, property checks | Experimental |
| `loadWasmNode`, `readManifest`, `distDir` | wasm, wasm-simd | build manifest hashes checked at load | Experimental |
| `checkId`, `runConformance`, `compareToReference` | wasm, wasm-simd | used by the browser run (`reports/dsp-browser/`) | Experimental |
| `encodeEvents`, `decodeSegment`, `decodeCounters`, `decodeEnd`, `wordsOf`, `bitsToF64`, word-size constants | wasm, wasm-simd | round trip tested through the matrix (every event kind, segment, counters, end report); Rust twin `crates/rftk-dsp/src/wire.rs` has 2 unit tests | Experimental |

## `@rftk/dsp-node` (packages/dsp-node/src)

| Export | Backends | Evidence | Status |
|---|---|---|---|
| `loadNativeBackend`, `NativeBackend`, `NativePipelineHandle` | native | conformance 193/193, matrix 163/163, property checks, fixtures, demo | Experimental |
| `distDir` | native | addon load test | Experimental |

## Rust crates

| Crate | Surface | Evidence | Status |
|---|---|---|---|
| `crates/rftk-dsp` | convert, nco, fir, fft, window, pipeline, events, wire | `cargo test --release` (11 tests), `rftk-conformance` 193/193 and 163/163 matrix, `rftk-fixtures` native fixture runner, clippy `-D warnings` clean | Experimental |
| `crates/rftk-dsp-wasm` | `rfw_*` C ABI | built by `packages/dsp-wasm/scripts/build.mjs`, loaded by the TS runtime | Experimental |
| `crates/rftk-dsp-node` | napi addon | built by `packages/dsp-node/scripts/build.mjs` | Experimental |

## Fixture metric coverage (reference fixtures, 105 checkable rows)

Per production backend (`ts`, `wasm`, `wasm-simd`, `native`, `native-binary` all give the same counts; `native-binary` is the `rftk-fixtures` binary, its own Rust measurement code, using the same joint-ml `tone_freqs_hz` estimator):

| Run | Passed | Failed | Missing | Total |
|---|---|---|---|---|
| default tolerance | 105 | 0 | 0 | 105 |
| `--tight` | 105 | 0 | 0 | 105 |
| `--tight --require-all` (missing count as failed) | 105 | 0 | 0 | 105 |
| centroid baseline (`RFTK_FREQ_ESTIMATOR=centroid`), measured before the 35 kernels, `--tight` and `--tight --require-all` | 67 | 3 | 35 | 105 |

Intended set (reported): convert metrics, total, band and mean-PSD power, tone frequencies and powers, SNR, carrier line, IQ image
metrics, tone frequency offset and tone power after DC removal. Not covered by any kernel (reported missing on purpose): symbol
error metrics (ber, bit_errors, evm_rms, n_symbols, symbol_rate_hz), discontinuity and phase-jump detection, AM modulation index and
sidebands, FM deviation and Bessel lines, tone initial phase, QPSK carrier phase, leakage ratio. The three tight failures of the centroid baseline are
estimator limits, not backend differences, and joint-ml clears them: `tone_freqs_hz` centroid error 0.0013 Hz against 0.00095 Hz on `tone_multi` (cf32, cs16)
and 0.45 Hz against 0.066 Hz on the weak tone of `ws_sep8_dr40`.

### Independence of the 105 passes

- **Two implementations, not five.** `wasm`, `wasm-simd`, the napi addon and the native binary all run the same Rust `measure.rs`; only `ts`
  runs `packages/dsp/src/measurements.ts`. The two were written together, so agreement between backends is not independent evidence.
- **Counts.** 70 earlier metrics plus 31 of the 35 new ones are measured from the samples. The 4 `n_symbols` rows are a declared echo of the
  known test-pattern length (`MISSING-METRICS.md`), no longer a copy of `meta.n_symbols`. Emitters receive only the `RECEIVER_META` allowlist (tests in TS and Rust).
- **vacuous-tolerance:** `qam16.cf32` `ber` and `bit_errors` have a tolerance above the expected value, so a constant 0 passes. Reference-data question for Ted; not edited.
- **Weak checks:** `symbol_rate_hz` equals `fs / samples_per_symbol`; bpsk and qpsk BER windows are wide; `ber` and `fm_beta` are derived from other metrics. Details in `MISSING-METRICS.md`.
