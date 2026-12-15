# rftk DSP engine: Rust core, WASM builds and comparative benchmark (part 2)

Status: research result, not a product decision. The architecture recommendation at the end is pending Ted's decision.
Everything here lives under `research/dsp-engine/`; `src/` is untouched. Raw JSON is in `results/raw/`; the full tables
generated from it are in `results/tables.md` (also appended below, produced by `bench/make-tables.py`).

## 1. What was built and measured

- Rust core (`rust/`): complex FFT f32 and f64, FIR with a doubled-buffer history, polyphase-style decimating FIR, NCO,
  IQ u8 and i8 conversion, windowed power spectrum (periodic Hann and 4-term Blackman-Harris), and a `Pipeline` that
  combines them. One source, four artifacts: native binary, scalar WASM, WASM SIMD (`-C target-feature=+simd128`), and a
  wasm-bindgen build of each wasm flavour. Raw `extern "C"` exports (`rf_*`) and a wasm-bindgen layer (`bindgen` feature).
- FFT: hand-written radix-2 with a simd128 butterfly for f32 (feature default), or rustfft 6.4.1 (`--features rustfft`, and `rustfft-wasm-simd` for the
  wasm simd128 build). Section 8 compares them: rustfft is faster in every power-of-two band on native, wasm scalar and wasm SIMD, and supports non-power-of-two sizes.
- NCO: four interleaved recurrence rotators in f64, resynchronised against `sin/cos` once per call, plus an exact mode.
  Native and WASM FIR accumulate in f32; the TS FIR accumulates in f64 (a difference that favours TS accuracy and
  costs TS time).
- Harness (`bench/`): a paced producer and a consumer share a SharedArrayBuffer ring (Node `worker_threads` and browser
  module Workers use the same `worker.ts`); the native binary has the same model on a Mutex/Condvar ring. A block that
  arrives when `head - tail >= Q` is dropped and counted exactly (samples lost). Processing time and end-to-end latency
  (arrival to completion) are recorded separately. WASM consumers copy the slot into wasm memory and that copy is inside
  the processing time; TS and native process the slot in place.
- Rates: 2.4, 8 and 20 MS/s; block 131072 / 524288 / 1048576 complex samples; decimation 8 / 32 / 64; FIR taps 16 x M.
- Scenarios: `chain_u8`, `chain_i8` (the existing decimate-then-spectrum chain on unsigned and signed IQ), `full`
  (full-bandwidth spectrum before decimation), `wf_chan` (full-bandwidth waterfall alongside one selected channel),
  `ch4`, `ch8` (4 and 8 independently tuned channels, each with its own NCO and decimator).
- Machine: i9-13900K, Windows 11, Node 24.22.1, Rust 1.100.1, wasm-bindgen 0.2.130. Browser: Brave headless (reports
  Chrome 159), `crossOriginIsolated` true, SharedArrayBuffer available, served locally with COOP/COEP.
- Caveat on timing: another session ran Playwright and bash jobs on the same machine during the Node and native
  matrices. Node numbers (and possibly native) may be perturbed; the browser matrix ran later and is faster than Node for
  the same code, which is consistent with that (suspected, not measured).

## 2. Headline: real-time factor, p99 latency, samples lost

RTF is processing time divided by the block period (below 1.0 keeps up). Cells are `RTF / p99 processing ms / samples lost`.
Queue depth 4, 10 s per cell. Full per-implementation tables are in section 7.

| Scenario | Rate MS/s | TS (Brave) | WASM scalar (Brave) | WASM SIMD (Brave) | Native |
|---|---|---|---|---|---|
| chain_u8 | 2.4 | 0.072 / 7.0 / 0 | 0.032 / 3.0 / 0 | 0.019 / 1.3 / 0 | 0.015 / 1.0 / 0 |
| chain_u8 | 8 | 0.212 / 25.2 / 0 | 0.093 / 9.3 / 0 | 0.069 / 8.1 / 0 | 0.043 / 3.2 / 0 |
| chain_u8 | 20 | 0.467 / 27.5 / 0 | 0.222 / 14.0 / 0 | 0.149 / 8.5 / 0 | 0.107 / 6.7 / 0 |
| chain_i8 | 2.4 | 0.076 / 7.0 / 0 | 0.031 / 2.9 / 0 | 0.019 / 1.1 / 0 | 0.015 / 0.9 / 0 |
| chain_i8 | 8 | 0.201 / 20.5 / 0 | 0.094 / 9.6 / 0 | 0.067 / 7.8 / 0 | 0.043 / 3.3 / 0 |
| chain_i8 | 20 | 0.480 / 33.8 / 0 | 0.217 / 13.3 / 0 | 0.150 / 8.4 / 0 | 0.108 / 7.1 / 0 |
| full | 2.4 | 0.065 / 6.2 / 0 | 0.023 / 2.4 / 0 | 0.011 / 0.9 / 0 | 0.018 / 1.8 / 0 |
| full | 8 | 0.206 / 24.2 / 0 | 0.078 / 9.6 / 0 | 0.038 / 5.0 / 0 | 0.062 / 4.8 / 0 |
| full | 20 | 0.507 / 45.9 / 0 | 0.179 / 11.2 / 0 | 0.088 / 8.3 / 0 | 0.149 / 16.1 / 0 |
| wf_chan | 2.4 | 0.129 / 12.7 / 0 | 0.051 / 5.0 / 0 | 0.030 / 3.3 / 0 | 0.031 / 2.0 / 0 |
| wf_chan | 8 | 0.403 / 41.3 / 0 | 0.159 / 13.5 / 0 | 0.096 / 12.0 / 0 | 0.103 / 10.8 / 0 |
| wf_chan | 20 | 0.944 / 51.5 / 0 | 0.394 / 34.9 / 0 | 0.233 / 18.1 / 0 | 0.252 / 21.2 / 0 |
| ch4 | 2.4 | 0.269 / 26.6 / 0 | 0.118 / 10.8 / 0 | 0.075 / 6.3 / 0 | 0.057 / 5.8 / 0 |
| ch4 | 8 | 0.743 / 53.5 / 0 | 0.346 / 23.8 / 0 | 0.259 / 29.1 / 0 | 0.163 / 12.2 / 0 |
| ch4 | 20 | 1.835 / 109.4 / 88.1M | 0.843 / 50.2 / 0 | 0.632 / 58.6 / 0 | 0.425 / 40.9 / 0 |
| ch8 | 2.4 | 0.524 / 50.3 / 0 | 0.227 / 17.4 / 0 | 0.146 / 8.9 / 0 | 0.119 / 12.0 / 0 |
| ch8 | 8 | 1.477 / 103.4 / 24.1M | 0.679 / 47.9 / 0 | 0.490 / 50.0 / 0 | 0.319 / 22.2 / 0 |
| ch8 | 20 | 3.739 / 250.8 / 143.7M | 1.652 / 97.6 / 76.5M | 1.153 / 75.2 / 24.1M | 0.836 / 69.4 / 0 |

Findings from the matrix (observed):

- At 2.4 and 8 MS/s every implementation keeps up with the existing chain, `full` and `wf_chan`; TS in Brave needs RTF 0.07 to
  0.4 there. TS first fails at 20 MS/s with `wf_chan` (RTF 0.94 with 51 ms p99) and with 4 or more channels.
- At 20 MS/s the existing chain runs at RTF 0.47 (TS), 0.22 (scalar), 0.15 (SIMD) in the browser and 0.107 natively.
- 4 channels at 20 MS/s: TS loses 88M samples (RTF 1.84); scalar WASM (0.84), WASM SIMD (0.63) and native (0.43) lose
  nothing, but scalar and SIMD p99 (50 and 59 ms) are at or near the 52 ms block period.
- 8 independent channels at 20 MS/s: only native keeps up (RTF 0.84, p99 69 ms, 0 lost). WASM SIMD in the browser
  reaches RTF 1.15 and loses 24M samples; scalar WASM loses 76M and TS 144M.
- Native versus browser WASM SIMD: native is faster on the chain (1.4 to 1.5 times at 20 MS/s) and on the multi-channel
  scenarios (1.5 times at 4 channels, 1.4 times at 8), but WASM SIMD is faster than native on `full` (0.088 vs 0.149 at 20 MS/s)
  and equal on `wf_chan` (0.233 vs 0.252). The native FFT is the same hand-written radix-2 with no explicit SIMD (the simd128
  butterfly is wasm-only; the `target-cpu=native` build did not help), so the native FFT is the weak part. The 2x
  threshold in DESIGN.md question 5 is not reached in any scenario against this build. A tuned native FFT (rustfft) was tried afterwards
  (section 8): it halves native `wf_chan` RTF and cuts `full` by 4.5x, so the native FFT was the weak part.
- `-C target-cpu=native` (AVX2) native build gave no improvement (20 MS/s: chain_u8 0.110, wf_chan 0.246, ch8 0.956).
- The i8 path costs the same as u8 on all builds (conversion is a small part of the chain).

## 3. Browser (Brave dedicated Worker) results

Section 7 holds the full table. Key points: SIMD WASM is 1.3 to 2 times faster than scalar WASM on the scenarios
and 2 to 4 times faster on the `iq_u8` and FFT kernels; scalar WASM is about 2 to 3 times faster than TS on the same scenarios;
the browser run is faster than the same code in Node. Workers started and ran 54 matrix jobs, 81 sweep jobs and the
kernel and overhead jobs with no errors. A 2.4, 8 and 20 MS/s stream is therefore feasible in a dedicated Worker, with
the 20 MS/s ceiling at one selected channel plus the waterfall for WASM SIMD (RTF 0.23).

Buffer and queue sweep (section 7): block size 262144 to 1048576 and queue depth 2, 4, 8 do not change WASM SIMD or scalar loss
at any rate (0 lost everywhere). They change latency in proportion to block size (p99 end-to-end 4 ms at 262144 to 18 ms at
1048576 for SIMD at 20 MS/s). TS at 20 MS/s on `wf_chan` loses 3 to 20M samples regardless of queue depth because RTF is above
1; deeper queues only raise latency (p99 up to 680 ms at queue 8 with 1048576 blocks).
Loss and latency are separate columns because a deeper queue cannot recover a pipeline whose RTF exceeds 1.

## 4. Call and boundary overheads

Measured in the Brave worker (Node values in section 7 are close):

- A raw wasm export call costs 0.24 ns (no arguments) and 4.2 ns (4 integer arguments); the wasm-bindgen wrapper costs
  2.2 ns and 4.1 ns. An empty JS function costs 1.9 ns. Per-call overhead is negligible at the block sizes used
  (131072 samples and above); it matters only for a design that calls a kernel per few samples.
- Slice arguments through wasm-bindgen copy in and out and cost 2 to 3.3 times the pointer form at 16384 to 262144 samples
  (88 versus 28 microseconds at 262144 samples `iq_u8`). Use pointer/view APIs on hot paths.
- Copying one block into wasm memory runs at roughly 28 to 70 GB/s (0.9 microseconds at 64 KiB, 17 microseconds at 1 MiB, 228
  microseconds at 8 MiB); copying from a SharedArrayBuffer costs 1.2 to 1.4 times that. A wasm-memory view costs 14 ns to create.
  Growing wasm memory detaches existing views, so views must be recreated after any allocation that can grow memory.
- A TS kernel reading a wasm view or a SAB costs the same as reading a heap array (13.96 ms heap, 14.27 ms view, 14.42 ms SAB at
  8 MiB). Zero-copy views are possible for TS kernels. A wasm kernel cannot read a SAB directly: wasm memory must be the
  `WebAssembly.Memory` the module was instantiated with (a shared memory build was not attempted), so the SAB-to-wasm copy
  is the cost of the worker plus SAB design and is already inside the processing times above (under 1.5 ms for 8 MiB).

## 5. Accuracy findings and float32 error budget

All four implementations (TS, scalar WASM, WASM SIMD, native) were scored in f32 and f64 against SciPy 1.15.1 / NumPy
float64 references (`reference/reference2.py`; mpmath was not installed). Details in section 7. Raw: `results/raw/accuracy.json`.

Observed:

- Weak signal beside a strong one: with float32 the difference of the spectrum from the float64 reference is at most
  -144 to -149 dBc (worst bin) and about -180 dBc on average, relative to the strong peak. The weak tone's level error is below
  0.008 dB whenever the tone is at least 6 dB above both the window leakage and the implementation error floor. What limits
  detection is window leakage, not float32: with Hann a -100 dBc tone 12.4 bins away is below the leakage of the strong
  tone (-0.1 dB above it); with Blackman-Harris it is 8.1 dB above. At 100.4 bins away Hann reaches -140 dBc (1.5 dB above
  leakage); Blackman-Harris the same (0.6 dB). An f32 worst-bin error of -144 dBc therefore only limits
  tones at or below about -140 dBc, which are already inside the leakage of both windows.
- Spectral leakage: measured highest sidelobe is -32.2 dB (Hann) and -92.0 to -95.7 dB (Blackman-Harris 4-term), identical
  for f32 and f64 and equal to the float64 reference. The true peak sidelobes, computed independently by `reference/harris_windows.py` (dense zero-padded search, then mpmath refinement at 40 digits, no target values in the code; raw `results/raw/harris-values.json`), are **-31.4673 dB (periodic Hann, peak at 2.3619 bins)** and **-92.0097 dB (periodic 4-term BH, Harris 5-digit coefficients, peak at 4.5156 bins)**; N >= 4096 agrees to 4 decimals, N = 64 gives -92.014, and symmetric windows converge to the same limits. Harris 1978 Table I (journal p. 55) lists integer values: Hann (cos^2) -32 dB and minimum 4-sample BH -92 dB; coefficients are on p. 65. BH4 agrees with Harris to rounding. Hann differs: -31.47 rounds to -31, not -32. Periodic versus symmetric, N and coefficient precision do not explain it (Hann coefficients are exact and both forms converge to -31.4673). Suspected, not observed in Harris's method: a coarse frequency grid; the Hann level at 2.25 and 2.5 bins is -32.17 and -32.30 dB, which round to -32, while the true peak lies between them. Use the computed values; the -32 in Table I is a rounded figure. Far floor for an on-bin tone:
  -145.7 to -154.7 dBc in f32 against -167.2 dBc in f64 (the f64 figure is the reference's own limit).
- Noise floor: linear-mean power error under 0.011 dB. The displayed log-average of a single frame sits 2.50 dB (Hann) and
  2.49 dB (BH4) below the true noise power; theory is 2.507 dB. Averaging K = 4 and 16 frames in power first reduces the
  bias to 0.56 and 0.13 dB (theory 0.565 and 0.137). Implementation versus reference difference is at most 2.8e-7 dB.
  Any display that log-averages must correct by about +2.5 dB for K=1, or average in power first.
- Integrated channel power: difference from the f64 reference is below 5e-5 dB (64 and 1024 bins) for every implementation and
  precision. The difference from the analytic value (0.24 and 0.07 dB Hann, 0.32 and 0.08 dB BH4) is estimator
  noise common to all precisions.
- NCO phase drift (20 MS/s, 600 s): recurrence NCO resynchronised once per call is 1.7e-7 rad after 600 s, same for
  TS, WASM, SIMD and native (equal to the f64 resolution at the sample index; exact mode is the same to 1 s through 60 s,
  and was not run for 600 s). An NCO whose phase accumulator is f32 is wrong by 1.6 to 3.1 rad within 1 s and fails: **an f32
  phase accumulator is not acceptable**; keep the phase in f64 or in integer fixed-point.
- FIR state drift: relative to the output peak, FIR with f64 accumulation is 4.4e-8 and with f32 accumulation 1.62e-7, with no growth between 1 s
  and 600 s (5493 blocks at 2.4 MS/s, 45776 at 20 MS/s). No state drift was observed.

Float32 error budget (relative to the strong peak or full scale, observed worst case across implementations):

| Stage | f32 error | Budget | Verdict |
|---|---|---|---|
| IQ u8/i8 to f32 | exact for 8-bit inputs (scale by a power of two ignoring the 127.5 offset) | 0 | pass |
| NCO phase (f64 phase, f32 output) | 1.7e-7 rad after 600 s | 1e-6 rad | pass; f32 phase fails |
| FIR (f32 accumulation, 128 taps) | 1.62e-7 relative to peak, no drift | 1e-6 | pass |
| FFT and spectrum (f32 data, f64 spectrum accumulation) | -144 dBc worst bin, -180 dBc mean | -120 dBc | pass |
| Weak-tone level | below 0.008 dB where detectable | 0.05 dB | pass |
| Noise floor estimate | below 3e-7 dB from reference; log-average bias -2.5 dB (K=1) is a property of the estimator | correct for the bias | pass with correction |
| Integrated channel power | below 5e-5 dB | 0.01 dB | pass |

Budgets in the middle column are my proposal for review; DESIGN.md section 13 holds the original budgets where they exist.
The consequence: float32 is adequate for visualisation and processing in these paths. Precision paths (calibration, absolute
power measurement) should keep f64 accumulators and phase as the default, because the cost is small: the f64 FFT and the
f64 spectrum accumulation are included in the timings above.

## 6. Production DSP architecture recommendation (pending Ted's decision)

Basis: the measurements above, one machine, one browser build. Not a decision.

1. One Rust computational core compiled to two targets: native (napi-rs addon or standalone process, not built here) and
   WASM. Ship the WASM build in two flavours (scalar and simd128) and select with a feature check at load; SIMD is
   1.3 to 4 times faster, and the scalar build is only a fallback.
2. Run DSP in a dedicated Worker with a SharedArrayBuffer ring from the producer, pointer-based exports, preallocated
   buffers, and copy of one block into wasm memory per block. This needs COOP/COEP headers (cross-origin isolation); the
   measurements show those headers work in Brave and Chromium. If the host page cannot be isolated, a postMessage design costs more and was not measured.
3. Targets that this data supports: 2.4 and 8 MS/s in the browser with every implementation (TS too, for 2.4 and 8 only);
   20 MS/s in the browser only with WASM SIMD, for the chain, full-bandwidth spectrum, and waterfall plus one channel
   (RTF 0.09 to 0.23; 10-minute run at 20 MS/s lost 0 samples with 33.5 ms max processing time). 4 channels at 20 MS/s works with SIMD (RTF 0.63, at the limit: p99 59 ms with a 52 ms block). 8 channels at
   20 MS/s needs native (RTF 0.84).
4. TS stays as the public API and as the reference implementation (it is the f64-accumulating oracle and the fallback).
   Float32 for processing and visualisation, with f64 phase, f64 spectrum accumulation and a Float64 default on measurement paths.
5. Native remains the 20 MS/s required path and is the only build that keeps 8 channels at 20 MS/s (RTF 0.84). It is 1.4 to
   1.5 times faster than browser SIMD on the chain and multi-channel cases, equal or slower on the FFT-bound ones with this hand-written FFT.
   Sustained 20 MS/s `wf_chan` for 10 minutes: native p99 26 ms and 0 lost; browser SIMD p99 24 ms and 0 lost.
6. Packaging: separate packages (analytical math, DSP engine, hardware adapters) as Ted decided; the wasm binary and glue live in the engine package.

Open items before adopting: a shared-memory wasm build (to remove the SAB copy), a napi-rs
addon overhead measurement, hardware ingestion (plan only, `HARDWARE-TEST-PLAN.md`), and a re-run of the Node and native
matrices on an otherwise idle machine (the section 8 runs were also not idle: CPU load about 50 percent from other sessions).

## 7. Tables

### Brave worker (Chromium headless), COOP/COEP, dedicated Web Workers

Each cell: real-time factor / p99 processing latency in ms / samples lost (0 or millions). Queue depth 4, 10 s per cell.

| Implementation | Scenario | 2.4 MS/s | 8 MS/s | 20 MS/s |
|---|---|---|---|---|
| TS | chain_u8 | 0.072 / 7.0 / 0 | 0.212 / 25.2 / 0 | 0.467 / 27.5 / 0 |
| TS | chain_i8 | 0.076 / 7.0 / 0 | 0.201 / 20.5 / 0 | 0.480 / 33.8 / 0 |
| TS | full | 0.065 / 6.2 / 0 | 0.206 / 24.2 / 0 | 0.507 / 45.9 / 0 |
| TS | wf_chan | 0.129 / 12.7 / 0 | 0.403 / 41.3 / 0 | 0.944 / 51.5 / 0 |
| TS | ch4 | 0.269 / 26.6 / 0 | 0.743 / 53.5 / 0 | 1.835 / 109.4 / 88.08M |
| TS | ch8 | 0.524 / 50.3 / 0 | 1.477 / 103.4 / 24.12M | 3.739 / 250.8 / 143.65M |
| WASM scalar | chain_u8 | 0.032 / 3.0 / 0 | 0.093 / 9.3 / 0 | 0.222 / 14.0 / 0 |
| WASM scalar | chain_i8 | 0.031 / 2.9 / 0 | 0.094 / 9.6 / 0 | 0.217 / 13.3 / 0 |
| WASM scalar | full | 0.023 / 2.4 / 0 | 0.078 / 9.6 / 0 | 0.179 / 11.2 / 0 |
| WASM scalar | wf_chan | 0.051 / 5.0 / 0 | 0.159 / 13.5 / 0 | 0.394 / 34.9 / 0 |
| WASM scalar | ch4 | 0.118 / 10.8 / 0 | 0.346 / 23.8 / 0 | 0.843 / 50.2 / 0 |
| WASM scalar | ch8 | 0.227 / 17.4 / 0 | 0.679 / 47.9 / 0 | 1.652 / 97.6 / 76.55M |
| WASM SIMD | chain_u8 | 0.019 / 1.3 / 0 | 0.069 / 8.1 / 0 | 0.149 / 8.5 / 0 |
| WASM SIMD | chain_i8 | 0.019 / 1.1 / 0 | 0.067 / 7.8 / 0 | 0.150 / 8.4 / 0 |
| WASM SIMD | full | 0.011 / 0.9 / 0 | 0.038 / 5.0 / 0 | 0.088 / 8.3 / 0 |
| WASM SIMD | wf_chan | 0.030 / 3.3 / 0 | 0.096 / 12.0 / 0 | 0.233 / 18.1 / 0 |
| WASM SIMD | ch4 | 0.075 / 6.3 / 0 | 0.259 / 29.1 / 0 | 0.632 / 58.6 / 0 |
| WASM SIMD | ch8 | 0.146 / 8.9 / 0 | 0.490 / 50.0 / 0 | 1.153 / 75.2 / 24.12M |

### Node 24 worker_threads

Each cell: real-time factor / p99 processing latency in ms / samples lost (0 or millions). Queue depth 4, 10 s per cell.

| Implementation | Scenario | 2.4 MS/s | 8 MS/s | 20 MS/s |
|---|---|---|---|---|
| TS | chain_u8 | 0.108 / 8.9 / 0 | 0.291 / 25.1 / 0 | 0.803 / 57.0 / 0 |
| TS | chain_i8 | 0.109 / 8.9 / 0 | 0.302 / 33.9 / 0 | 0.548 / 61.0 / 0 |
| TS | full | 0.084 / 6.2 / 0 | 0.265 / 26.9 / 0 | 0.781 / 49.8 / 0 |
| TS | wf_chan | 0.187 / 14.8 / 0 | 0.586 / 54.8 / 0 | 1.385 / 90.5 / 52.43M |
| TS | ch4 | 0.399 / 35.5 / 0 | 1.033 / 90.0 / 3.15M | 2.329 / 172.1 / 111.15M |
| TS | ch8 | 0.731 / 50.7 / 0 | 2.009 / 170.5 / 38.80M | 4.839 / 304.4 / 156.24M |
| WASM scalar | chain_u8 | 0.049 / 3.2 / 0 | 0.148 / 12.9 / 0 | 0.387 / 21.8 / 0 |
| WASM scalar | chain_i8 | 0.049 / 3.1 / 0 | 0.172 / 21.5 / 0 | 0.376 / 21.6 / 0 |
| WASM scalar | full | 0.039 / 2.6 / 0 | 0.089 / 9.7 / 0 | 0.363 / 20.4 / 0 |
| WASM scalar | wf_chan | 0.084 / 10.5 / 0 | 0.217 / 19.5 / 0 | 0.679 / 38.9 / 0 |
| WASM scalar | ch4 | 0.184 / 12.2 / 0 | 0.525 / 41.0 / 0 | 1.378 / 80.1 / 51.38M |
| WASM scalar | ch8 | 0.346 / 26.0 / 0 | 1.015 / 80.7 / 1.57M | 2.676 / 157.2 / 122.68M |
| WASM SIMD | chain_u8 | 0.038 / 2.3 / 0 | 0.098 / 8.4 / 0 | 0.237 / 16.8 / 0 |
| WASM SIMD | chain_i8 | 0.031 / 2.3 / 0 | 0.103 / 9.3 / 0 | 0.236 / 16.7 / 0 |
| WASM SIMD | full | 0.016 / 1.3 / 0 | 0.064 / 5.3 / 0 | 0.163 / 10.2 / 0 |
| WASM SIMD | wf_chan | 0.044 / 3.5 / 0 | 0.153 / 12.8 / 0 | 0.231 / 24.3 / 0 |
| WASM SIMD | ch4 | 0.124 / 8.4 / 0 | 0.344 / 30.7 / 0 | 0.747 / 60.1 / 0 |
| WASM SIMD | ch8 | 0.219 / 16.8 / 0 | 0.807 / 61.7 / 0 | 1.638 / 114.8 / 74.45M |

### Native binary (Rust, release, no target-cpu flag)

Each cell: real-time factor / p99 processing latency in ms / samples lost (0 or millions). Queue depth 4, 10 s per cell.

| Implementation | Scenario | 2.4 MS/s | 8 MS/s | 20 MS/s |
|---|---|---|---|---|
| Native | chain_u8 | 0.015 / 1.0 / 0 | 0.043 / 3.2 / 0 | 0.107 / 6.7 / 0 |
| Native | chain_i8 | 0.015 / 0.9 / 0 | 0.043 / 3.3 / 0 | 0.108 / 7.1 / 0 |
| Native | full | 0.018 / 1.8 / 0 | 0.062 / 4.8 / 0 | 0.149 / 16.1 / 0 |
| Native | wf_chan | 0.031 / 2.0 / 0 | 0.103 / 10.8 / 0 | 0.252 / 21.2 / 0 |
| Native | ch4 | 0.057 / 5.8 / 0 | 0.163 / 12.2 / 0 | 0.425 / 40.9 / 0 |
| Native | ch8 | 0.119 / 12.0 / 0 | 0.319 / 22.2 / 0 | 0.836 / 69.4 / 0 |

### Kernel throughput, Brave worker

Throughput in MS/s (complex samples per second) of one kernel call on a block of the size used at that rate. FIR63, decim M8 and spectrum4096 are the part-1 definitions.

| Kernel | Impl | 2.4 | 8 | 20 | p99 latency ms at 20 |
|---|---|---|---|---|---|
| iq_u8 | TS | 602 | 363 | 366 | 5.19 |
| iq_u8 | WASM scalar | 1182 | 1175 | 1137 | 1.38 |
| iq_u8 | WASM SIMD | 4464 | 4624 | 4637 | 0.34 |
| iq_i8 | TS | 196 | 201 | 202 | 5.64 |
| iq_i8 | WASM scalar | 1737 | 1962 | 1903 | 0.94 |
| iq_i8 | WASM SIMD | 5037 | 4265 | 4442 | 0.46 |
| nco_recurrence | TS | 480 | 513 | 512 | 2.48 |
| nco_recurrence | WASM scalar | 729 | 623 | 702 | 2.56 |
| nco_recurrence | WASM SIMD | 430 | 577 | 305 | 3.75 |
| nco_exact | TS | 29 | 29 | 29 | 40.31 |
| nco_exact | WASM scalar | 79 | 85 | 88 | 12.50 |
| nco_exact | WASM SIMD | 80 | 83 | 83 | 20.62 |
| fir63 | TS | 14 | 14 | 14 | 76.48 |
| fir63 | WASM scalar | 26 | 25 | 26 | 50.62 |
| fir63 | WASM SIMD | 49 | 46 | 47 | 35.36 |
| decim_m8 | TS | 48 | 50 | 47 | 37.15 |
| decim_m8 | WASM scalar | 91 | 91 | 90 | 14.80 |
| decim_m8 | WASM SIMD | 161 | 158 | 137 | 11.83 |
| fft4096_f32 | TS | 43 | 39 | 42 | 31.45 |
| fft4096_f32 | WASM scalar | 143 | 144 | 140 | 11.20 |
| fft4096_f32 | WASM SIMD | 310 | 296 | 301 | 3.89 |
| fft4096_f64 | TS | 23 | 26 | 26 | 50.98 |
| fft4096_f64 | WASM scalar | 106 | 103 | 105 | 13.66 |
| fft4096_f64 | WASM SIMD | 94 | 99 | 96 | 14.00 |
| spectrum4096 | TS | 24 | 24 | 24 | 59.53 |
| spectrum4096 | WASM scalar | 124 | 126 | 126 | 9.09 |
| spectrum4096 | WASM SIMD | 254 | 260 | 263 | 4.37 |

### Kernel throughput, Node worker

Throughput in MS/s (complex samples per second) of one kernel call on a block of the size used at that rate. FIR63, decim M8 and spectrum4096 are the part-1 definitions.

| Kernel | Impl | 2.4 | 8 | 20 | p99 latency ms at 20 |
|---|---|---|---|---|---|
| iq_u8 | TS | 275 | 304 | 363 | 4.37 |
| iq_u8 | WASM scalar | 778 | 785 | 754 | 1.69 |
| iq_u8 | WASM SIMD | 2376 | 2208 | 2133 | 0.65 |
| iq_i8 | TS | 189 | 193 | 193 | 6.44 |
| iq_i8 | WASM scalar | 1195 | 1281 | 1914 | 0.81 |
| iq_i8 | WASM SIMD | 3257 | 2642 | 3440 | 0.48 |
| nco_recurrence | TS | 380 | 374 | 356 | 3.91 |
| nco_recurrence | WASM scalar | 328 | 527 | 287 | 3.81 |
| nco_recurrence | WASM SIMD | 295 | 439 | 285 | 5.42 |
| nco_exact | TS | 33 | 33 | 32 | 35.53 |
| nco_exact | WASM scalar | 63 | 50 | 49 | 25.18 |
| nco_exact | WASM SIMD | 48 | 52 | 49 | 26.85 |
| fir63 | TS | 14 | 10 | 9 | 122.87 |
| fir63 | WASM scalar | 18 | 18 | 18 | 64.70 |
| fir63 | WASM SIMD | 29 | 29 | 29 | 40.09 |
| decim_m8 | TS | 40 | 41 | 35 | 38.92 |
| decim_m8 | WASM scalar | 63 | 62 | 62 | 18.59 |
| decim_m8 | WASM SIMD | 98 | 108 | 95 | 12.37 |
| fft4096_f32 | TS | 32 | 31 | 32 | 38.08 |
| fft4096_f32 | WASM scalar | 85 | 83 | 84 | 15.81 |
| fft4096_f32 | WASM SIMD | 312 | 319 | 309 | 3.91 |
| fft4096_f64 | TS | 17 | 17 | 17 | 73.32 |
| fft4096_f64 | WASM scalar | 72 | 77 | 61 | 33.37 |
| fft4096_f64 | WASM SIMD | 98 | 81 | 61 | 24.21 |
| spectrum4096 | TS | 19 | 25 | 17 | 66.88 |
| spectrum4096 | WASM scalar | 73 | 70 | 67 | 36.81 |
| spectrum4096 | WASM SIMD | 151 | 145 | 155 | 8.88 |

### Call and boundary overhead, Brave worker

| Measure | WASM scalar | WASM SIMD |
|---|---|---|
| raw export, no arguments (ns/call) | 0.24 | 0.23 |
| raw export, 4 integer arguments (ns/call) | 4.24 | 4.15 |
| empty JS function (ns/call) | 1.87 | 1.86 |
| wasm-bindgen export, no arguments (ns/call) | 2.22 | 2.23 |
| wasm-bindgen export, 4 arguments (ns/call) | 4.09 | 4.05 |

IQ u8 to f32 conversion, time per call (ns) by block length:

| n samples | raw ptr (SIMD build) | bindgen ptr | bindgen slices (copy in and out) | TS kernel |
|---|---|---|---|---|
| 64 | 10 | 11 | 92 | 21 |
| 1024 | 119 | 119 | 224 | 539 |
| 16384 | 1745 | 1752 | 4132 | 8500 |
| 262144 | 27876 | 27688 | 88358 | 134387 |

FFT 4096 complex f32, time per call (ns):

| Path | WASM scalar | WASM SIMD |
|---|---|---|
| raw, data already in wasm memory | 27337 | 12611 |
| bindgen, pointer | 28707 | 12906 |
| bindgen, slice argument | 28696 | 13834 |
| TS FFT (same machine) | 90787 | 87964 |

Memory boundary, one block moved or touched (time per operation, ns; SIMD build):

| Block | copy heap to wasm | copy SharedArrayBuffer to wasm | copy wasm out | wasm to wasm copy | create a view | TS kernel on heap | TS kernel on wasm view | TS kernel on SAB |
|---|---|---|---|---|---|---|---|---|
| 64 KiB | 913 | 1248 | 1043 | 972 | 14 | 91087 | 90991 | 96523 |
| 1024 KiB | 16632 | 20976 | 17264 | 51584 | 14 | 1758214 | 1782222 | 1780000 |
| 8192 KiB | 227566 | 266386 | 215192 | 264229 | 15 | 13960000 | 14265000 | 14421667 |

memory.grow detaches existing views: True. SharedArrayBuffer available: True.

### Call and boundary overhead, Node worker

| Measure | WASM scalar | WASM SIMD |
|---|---|---|
| raw export, no arguments (ns/call) | 0.53 | 0.48 |
| raw export, 4 integer arguments (ns/call) | 5.64 | 5.70 |
| empty JS function (ns/call) | 2.98 | 3.54 |
| wasm-bindgen export, no arguments (ns/call) | 4.22 | 4.10 |
| wasm-bindgen export, 4 arguments (ns/call) | 7.33 | 7.18 |

IQ u8 to f32 conversion, time per call (ns) by block length:

| n samples | raw ptr (SIMD build) | bindgen ptr | bindgen slices (copy in and out) | TS kernel |
|---|---|---|---|---|
| 64 | 22 | 20 | 189 | 41 |
| 1024 | 257 | 228 | 454 | 899 |
| 16384 | 3042 | 4433 | 7502 | 17701 |
| 262144 | 74872 | 57922 | 140745 | 327923 |

FFT 4096 complex f32, time per call (ns):

| Path | WASM scalar | WASM SIMD |
|---|---|---|
| raw, data already in wasm memory | 52607 | 23002 |
| bindgen, pointer | 41877 | 20456 |
| bindgen, slice argument | 48867 | 15045 |
| TS FFT (same machine) | 91947 | 105877 |

Memory boundary, one block moved or touched (time per operation, ns; SIMD build):

| Block | copy heap to wasm | copy SharedArrayBuffer to wasm | copy wasm out | wasm to wasm copy | create a view | TS kernel on heap | TS kernel on wasm view | TS kernel on SAB |
|---|---|---|---|---|---|---|---|---|
| 64 KiB | 1006 | 1636 | 1119 | 2099 | 34 | 147727 | 150422 | 145128 |
| 1024 KiB | 21914 | 27726 | 22276 | 59475 | 22 | 710290 | 974484 | 835987 |
| 8192 KiB | 254186 | 309628 | 326541 | 411159 | 32 | 19825350 | 10792214 | 17806125 |

memory.grow detaches existing views: True. SharedArrayBuffer available: True.

### Buffer size and queue depth sweep (Brave worker, wf_chan, 6 s per cell)

Each cell: real-time factor / p99 end-to-end latency ms / samples lost (exact, queue-full). Block size in complex samples; queue depth counts the slot being processed.

| Impl | Rate | Block | Q2 | Q4 | Q8 |
|---|---|---|---|---|---|
| TS | 2.4 | 262144 | 0.13 / 22 / 0 | 0.13 / 25 / 0 | 0.13 / 25 / 0 |
| TS | 2.4 | 524288 | 0.12 / 29 / 0 | 0.13 / 43 / 0 | 0.12 / 36 / 0 |
| TS | 2.4 | 1048576 | 0.12 / 59 / 0 | 0.13 / 74 / 0 | 0.12 / 60 / 0 |
| TS | 8 | 262144 | 0.42 / 33 / 0 | 0.40 / 23 / 0 | 0.39 / 16 / 0 |
| TS | 8 | 524288 | 0.39 / 27 / 0 | 0.41 / 42 / 0 | 0.45 / 73 / 0 |
| TS | 8 | 1048576 | 0.41 / 103 / 0 | 0.40 / 83 / 0 | 0.41 / 78 / 0 |
| TS | 20 | 262144 | 0.99 / 39 / 3.67M | 1.12 / 89 / 12.58M | 1.03 / 131 / 3.41M |
| TS | 20 | 524288 | 1.02 / 60 / 4.19M | 1.22 / 159 / 19.92M | 1.06 / 247 / 3.15M |
| TS | 20 | 1048576 | 1.08 / 122 / 8.39M | 1.14 / 282 / 11.53M | 1.24 / 680 / 16.78M |
| WASM scalar | 2.4 | 262144 | 0.05 / 10 / 0 | 0.05 / 8 / 0 | 0.05 / 10 / 0 |
| WASM scalar | 2.4 | 524288 | 0.05 / 20 / 0 | 0.06 / 20 / 0 | 0.05 / 14 / 0 |
| WASM scalar | 2.4 | 1048576 | 0.05 / 24 / 0 | 0.05 / 23 / 0 | 0.05 / 22 / 0 |
| WASM scalar | 8 | 262144 | 0.16 / 6 / 0 | 0.17 / 10 / 0 | 0.16 / 7 / 0 |
| WASM scalar | 8 | 524288 | 0.16 / 11 / 0 | 0.16 / 11 / 0 | 0.16 / 13 / 0 |
| WASM scalar | 8 | 1048576 | 0.15 / 21 / 0 | 0.16 / 21 / 0 | 0.16 / 35 / 0 |
| WASM scalar | 20 | 262144 | 0.41 / 9 / 0 | 0.45 / 10 / 0 | 0.39 / 7 / 0 |
| WASM scalar | 20 | 524288 | 0.38 / 12 / 0 | 0.38 / 11 / 0 | 0.39 / 18 / 0 |
| WASM scalar | 20 | 1048576 | 0.38 / 21 / 0 | 0.40 / 28 / 0 | 0.42 / 30 / 0 |
| WASM SIMD | 2.4 | 262144 | 0.03 / 4 / 0 | 0.03 / 6 / 0 | 0.03 / 6 / 0 |
| WASM SIMD | 2.4 | 524288 | 0.03 / 8 / 0 | 0.03 / 9 / 0 | 0.03 / 9 / 0 |
| WASM SIMD | 2.4 | 1048576 | 0.03 / 14 / 0 | 0.03 / 24 / 0 | 0.04 / 25 / 0 |
| WASM SIMD | 8 | 262144 | 0.14 / 7 / 0 | 0.10 / 4 / 0 | 0.10 / 5 / 0 |
| WASM SIMD | 8 | 524288 | 0.10 / 9 / 0 | 0.09 / 9 / 0 | 0.09 / 8 / 0 |
| WASM SIMD | 8 | 1048576 | 0.10 / 16 / 0 | 0.09 / 13 / 0 | 0.09 / 15 / 0 |
| WASM SIMD | 20 | 262144 | 0.24 / 4 / 0 | 0.25 / 6 / 0 | 0.24 / 5 / 0 |
| WASM SIMD | 20 | 524288 | 0.24 / 8 / 0 | 0.26 / 13 / 0 | 0.24 / 8 / 0 |
| WASM SIMD | 20 | 1048576 | 0.25 / 18 / 0 | 0.25 / 19 / 0 | 0.24 / 17 / 0 |

### Sustained 10 minute runs (scenario wf_chan: full-bandwidth waterfall plus one selected channel, queue 4)

| Implementation | Rate MS/s | RTF | p50 / p99 / p99.9 / max processing ms | p99 end-to-end ms | Blocks | Samples lost | 30 s window mean proc ms (first, last) |
|---|---|---|---|---|---|---|---|
| Native | 20 | 0.277 | 13.5 / 26.2 / 28.0 / 35.0 | 26.4 | 11445 | 0 | 13.32, 14.50 |
| WASM SIMD, Brave worker | 20 | 0.252 | 12.3 / 24.1 / 26.0 / 33.5 | 24.2 | 11445 | 0 | 12.23, 16.23 |
| Native | 8 | 0.118 | 7.0 / 14.3 / 15.3 / 16.4 | 14.5 | 9156 | 0 | 7.24, 7.02 |
| WASM SIMD, Brave worker | 8 | 0.107 | 6.5 / 13.3 / 14.0 / 14.4 | 13.4 | 9156 | 0 | 8.38, 6.12 |
| TS, Brave worker | 8 | 0.397 | 25.7 / 35.1 / 44.8 / 49.4 | 35.1 | 9156 | 0 | 25.55, 29.50 |

### Accuracy against SciPy float64

Weak signal beside a strong one (strong tone amplitude 0.5 at bin 1000.31 of a 4096-point FFT). Largest absolute level error in dB of the weak tone where the tone is at least 6 dB above both the window leakage and the implementation floor, and the error floor (absolute difference of amplitude from the float64 reference, relative to the strong peak, bins at least 40 away from both tones).

| Window | Impl / precision | Max level error dB | Mean error floor dBc | Max error floor dBc |
|---|---|---|---|---|
| hann | ts/f32 | 0.0033 | -181 | -149 |
| hann | ts/f64 | 0.0000 | -352 | -315 |
| hann | wasm/f32 | 0.0072 | -180 | -146 |
| hann | wasm/f64 | 0.0000 | -352 | -315 |
| hann | wasm-simd/f32 | 0.0072 | -180 | -146 |
| hann | wasm-simd/f64 | 0.0000 | -352 | -315 |
| hann | native/f32 | 0.0072 | -180 | -146 |
| hann | native/f64 | 0.0000 | -352 | -314 |
| bh4 | ts/f32 | 0.0006 | -181 | -146 |
| bh4 | ts/f64 | 0.0000 | -350 | -312 |
| bh4 | wasm/f32 | 0.0012 | -179 | -144 |
| bh4 | wasm/f64 | 0.0000 | -350 | -312 |
| bh4 | wasm-simd/f32 | 0.0012 | -179 | -144 |
| bh4 | wasm-simd/f64 | 0.0000 | -350 | -312 |
| bh4 | native/f32 | 0.0012 | -179 | -144 |
| bh4 | native/f64 | 0.0000 | -350 | -314 |

Weak tone detectability (float64 reference level above the strong-tone leakage at the same bin, dB; tone offset in bins from the strong one; same for every implementation to within 0.01 dB):

| Level dBc | Offset bins | Hann above leakage dB | Blackman-Harris above leakage dB |
|---|---|---|---|
| -80 | 4.37 | -0.0 | -0.4 |
| -80 | 12.37 | 3.2 | 26.1 |
| -80 | 100.37 | 51.2 | 47.2 |
| -100 | 4.37 | -0.0 | -0.1 |
| -100 | 12.37 | -0.1 | 8.1 |
| -100 | 100.37 | 31.3 | 27.2 |
| -120 | 4.37 | -0.0 | -0.0 |
| -120 | 12.37 | -0.0 | -0.4 |
| -120 | 100.37 | 12.3 | 7.9 |
| -140 | 4.37 | -0.0 | -0.0 |
| -140 | 12.37 | -0.0 | -0.0 |
| -140 | 100.37 | 1.5 | 0.6 |
| -160 | 4.37 | -0.0 | -0.0 |
| -160 | 12.37 | -0.0 | -0.0 |
| -160 | 100.37 | -0.1 | 0.1 |

Leakage: highest sidelobe level (dB relative to the tone power) beyond the main lobe for a tone at bin offset 0.25 and 0.5; computed true peaks are Hann -31.4673 and Blackman-Harris 4-term -92.0097 (`reference/harris_windows.py`); Harris 1978 Table I prints -32 and -92.

| Window | Impl / precision | Offset 0.25 | Offset 0.5 | On-bin far floor (offset 0) |
|---|---|---|---|---|
| hann | ts/f32 | -32.2 | -32.3 | -147.8 |
| hann | ts/f64 | -32.2 | -32.3 | -167.2 |
| hann | wasm/f32 | -32.2 | -32.3 | -151.5 |
| hann | wasm/f64 | -32.2 | -32.3 | -167.2 |
| hann | wasm-simd/f32 | -32.2 | -32.3 | -151.5 |
| hann | wasm-simd/f64 | -32.2 | -32.3 | -167.2 |
| hann | native/f32 | -32.2 | -32.3 | -151.5 |
| hann | native/f64 | -32.2 | -32.3 | -167.2 |
| hann | float64 reference | -32.2 | -32.3 | -167.2 |
| bh4 | ts/f32 | -95.7 | -92.0 | -154.7 |
| bh4 | ts/f64 | -95.7 | -92.0 | -167.2 |
| bh4 | wasm/f32 | -95.7 | -92.0 | -145.7 |
| bh4 | wasm/f64 | -95.7 | -92.0 | -167.2 |
| bh4 | wasm-simd/f32 | -95.7 | -92.0 | -145.7 |
| bh4 | wasm-simd/f64 | -95.7 | -92.0 | -167.2 |
| bh4 | native/f32 | -95.7 | -92.0 | -145.7 |
| bh4 | native/f64 | -95.7 | -92.0 | -167.2 |
| bh4 | float64 reference | -95.7 | -92.0 | -167.2 |

Noise floor (white noise, 256 frames of 4096 bins). Bias is the dB error of the displayed mean of per-bin dB values against the true noise power per bin, for K frames averaged in power before the log (K=1 is a single frame). Theory is 10 log10 e times (digamma(K) minus ln K).

| Window | Impl | Linear-mean error dB | K=1 bias | K=1 theory | K=4 bias | K=4 theory | K=16 bias | K=16 theory | Worst impl-vs-reference dB |
|---|---|---|---|---|---|---|---|---|---|
| hann | ts/f32 | +0.008 | -2.499 | -2.507 | -0.559 | -0.565 | -0.131 | -0.137 | 2.7e-07 |
| hann | ts/f64 | +0.008 | -2.499 | -2.507 | -0.559 | -0.565 | -0.131 | -0.137 | 0.0e+00 |
| hann | wasm/f32 | +0.008 | -2.499 | -2.507 | -0.559 | -0.565 | -0.131 | -0.137 | 2.7e-07 |
| hann | wasm/f64 | +0.008 | -2.499 | -2.507 | -0.559 | -0.565 | -0.131 | -0.137 | 0.0e+00 |
| hann | wasm-simd/f32 | +0.008 | -2.499 | -2.507 | -0.559 | -0.565 | -0.131 | -0.137 | 2.7e-07 |
| hann | wasm-simd/f64 | +0.008 | -2.499 | -2.507 | -0.559 | -0.565 | -0.131 | -0.137 | 0.0e+00 |
| hann | native/f32 | +0.008 | -2.499 | -2.507 | -0.559 | -0.565 | -0.131 | -0.137 | 2.7e-07 |
| hann | native/f64 | +0.008 | -2.499 | -2.507 | -0.559 | -0.565 | -0.131 | -0.137 | 0.0e+00 |
| bh4 | ts/f32 | +0.011 | -2.492 | -2.507 | -0.556 | -0.565 | -0.129 | -0.137 | 2.8e-07 |
| bh4 | ts/f64 | +0.011 | -2.492 | -2.507 | -0.556 | -0.565 | -0.129 | -0.137 | 3.6e-14 |
| bh4 | wasm/f32 | +0.011 | -2.492 | -2.507 | -0.556 | -0.565 | -0.129 | -0.137 | 2.8e-07 |
| bh4 | wasm/f64 | +0.011 | -2.492 | -2.507 | -0.556 | -0.565 | -0.129 | -0.137 | 3.6e-14 |
| bh4 | wasm-simd/f32 | +0.011 | -2.492 | -2.507 | -0.556 | -0.565 | -0.129 | -0.137 | 2.8e-07 |
| bh4 | wasm-simd/f64 | +0.011 | -2.492 | -2.507 | -0.556 | -0.565 | -0.129 | -0.137 | 3.6e-14 |
| bh4 | native/f32 | +0.011 | -2.492 | -2.507 | -0.556 | -0.565 | -0.129 | -0.137 | 2.8e-07 |
| bh4 | native/f64 | +0.011 | -2.492 | -2.507 | -0.556 | -0.565 | -0.129 | -0.137 | 3.6e-14 |

Integrated channel power (band powers of 64 and 1024 bins beside a strong out-of-band tone; error against the float64 reference and against the analytic value):

| Window | Impl / precision | 64 bins vs ref dB | 1024 bins vs ref dB | 64 bins vs analytic dB | 1024 bins vs analytic dB |
|---|---|---|---|---|---|
| hann | ts/f32 | -7.3e-06 | -3.6e-06 | +0.243 | +0.066 |
| hann | ts/f64 | +2.6e-13 | +2.8e-14 | +0.243 | +0.066 |
| hann | wasm/f32 | -4.4e-05 | -3.4e-06 | +0.242 | +0.066 |
| hann | wasm/f64 | +2.4e-13 | +2.8e-14 | +0.243 | +0.066 |
| hann | wasm-simd/f32 | -4.4e-05 | -3.4e-06 | +0.242 | +0.066 |
| hann | wasm-simd/f64 | +2.4e-13 | +2.8e-14 | +0.243 | +0.066 |
| hann | native/f32 | -4.4e-05 | -3.4e-06 | +0.242 | +0.066 |
| hann | native/f64 | +3.1e-13 | +4.3e-14 | +0.243 | +0.066 |
| bh4 | ts/f32 | -4.4e-05 | -4.9e-06 | +0.322 | +0.077 |
| bh4 | ts/f64 | +2.7e-13 | +2.8e-14 | +0.322 | +0.077 |
| bh4 | wasm/f32 | +4.1e-06 | -1.6e-06 | +0.322 | +0.077 |
| bh4 | wasm/f64 | +3.0e-13 | +2.8e-14 | +0.322 | +0.077 |
| bh4 | wasm-simd/f32 | +4.1e-06 | -1.6e-06 | +0.322 | +0.077 |
| bh4 | wasm-simd/f64 | +3.0e-13 | +2.8e-14 | +0.322 | +0.077 |
| bh4 | native/f32 | +4.1e-06 | -1.6e-06 | +0.322 | +0.077 |
| bh4 | native/f64 | +2.6e-13 | +2.8e-14 | +0.322 | +0.077 |

NCO phase error after N seconds of a 20 MS/s stream (constant input, f = 0.0731 cycles per sample, last 256 samples against the exact rational phase). Largest phase error in radians:

| Impl / mode | 1 s | 10 s | 60 s | 600 s |
|---|---|---|---|---|
| ts/recurrence | 3.9e-08 | 4.1e-08 | 5.2e-08 | 1.7e-07 |
| ts/exact | 3.9e-08 | 4.1e-08 | 5.2e-08 | not run |
| wasm/recurrence | 3.9e-08 | 4.1e-08 | 5.2e-08 | 1.7e-07 |
| wasm/exact | 3.9e-08 | 4.1e-08 | 5.2e-08 | not run |
| wasm-simd/recurrence | 3.9e-08 | 4.1e-08 | 5.2e-08 | 1.7e-07 |
| wasm-simd/exact | 3.9e-08 | 4.1e-08 | 5.2e-08 | not run |
| native/recurrence | 3.9e-08 | 4.1e-08 | 5.2e-08 | 1.7e-07 |
| native/exact | 3.9e-08 | 4.1e-08 | 5.2e-08 | not run |

NCO with a single-precision phase accumulator (native only; the textbook mistake): final phase error after N seconds, radians (wrapped to plus or minus half a cycle):

| 1 s | 10 s | 60 s | 600 s |
|---|---|---|---|
| -1.55 | -2.98 | +0.95 | -3.06 |

FIR state drift: error of the last 64 decimated outputs (128 taps, M=8, periodic input) against the float64 reference, relative to the peak output, after N seconds:

| Impl / accumulator / rate | 1 s | 10 s | 60 s | 600 s |
|---|---|---|---|---|
| ts/acc64/2.4MSps | 4.36e-08 | 4.36e-08 | 4.36e-08 | 4.36e-08 |
| wasm/acc64/2.4MSps | 4.36e-08 | 4.36e-08 | 4.36e-08 | 4.36e-08 |
| wasm/acc32/2.4MSps | 1.62e-07 | 1.62e-07 | 1.62e-07 | 1.62e-07 |
| wasm/acc64/20MSps | 4.36e-08 | 4.36e-08 | 4.36e-08 | 4.36e-08 |
| wasm/acc32/20MSps | 1.62e-07 | 1.62e-07 | 1.62e-07 | 1.62e-07 |
| wasm-simd/acc64/2.4MSps | 4.36e-08 | 4.36e-08 | 4.36e-08 | 4.36e-08 |
| wasm-simd/acc32/2.4MSps | 1.62e-07 | 1.62e-07 | 1.62e-07 | 1.62e-07 |
| wasm-simd/acc64/20MSps | 4.36e-08 | 4.36e-08 | 4.36e-08 | 4.36e-08 |
| wasm-simd/acc32/20MSps | 1.62e-07 | 1.62e-07 | 1.62e-07 | 1.62e-07 |
| native/acc64/2.4MSps | 4.36e-08 | 4.36e-08 | 4.36e-08 | 4.36e-08 |
| native/acc32/2.4MSps | 1.62e-07 | 1.62e-07 | 1.62e-07 | 1.62e-07 |
| native/acc64/20MSps | 4.36e-08 | 4.36e-08 | 4.36e-08 | 4.36e-08 |
| native/acc32/20MSps | 1.62e-07 | 1.62e-07 | 1.62e-07 | 1.62e-07 |

## 8. rustfft versus the hand-written FFT, latency, regression harness (2026-12-14)

Conditions. One machine (i9-13900K, 32 logical CPUs, Windows 11, Node 24.22.1, Brave 159.1.101.63, rustc 1.100.1, wasm-bindgen 0.2.130, rustfft 6.4.1
exact pin). **The machine was not idle**: Win32_Processor load read 51 to 53 percent during these runs (other sessions), so absolute numbers carry a
wide band (section 8.5) and the pairs below are the evidence, not any single value. Raw JSON: `D:/code/tmp/rftk-audit/dspeng3-scratch/` (scratch, not committed);
the quick baseline is `baselines/quick.json`; Harris values are `results/raw/harris-values.json`.

### 8.1 Does rustfft support wasm SIMD?

Yes. rustfft 6.4.1 has a `wasm_simd` feature; it needs `-C target-feature=+simd128` and was built and run here (module 659 KiB against 485 KiB scalar rustfft and 56 KiB
without rustfft: about +600 KiB for rustfft). On x86 native it picks AVX or SSE at run time; no `target-cpu` flag is needed. It plans any length, so
non-power-of-two sizes work (the hand FFT is radix-2 only and reports them unsupported). Cargo features: `rustfft`, `rustfft-wasm-simd`, `alloc-stats`.

### 8.2 FFT bands (same sizes, native and wasm)

Method: `bench-native fft --backend hand|rustfft` and `bench/wasm-fft.mjs` (Node V8, same module bytes as the browser). Execution is p50 of repeated
calls on a pre-planned FFT (min 50 calls, 5 for N >= 131072); plan time is 7 cold plans measured apart from execution; "plan heap" is the peak
heap during planning, "retained" the heap held after planning (planner, twiddles, scratch), from a counting allocator; error is the maximum
absolute bin error against a naive f64 DFT, relative to the peak bin, on all bins up to 4096, a sample above. Both backends are at or below -100 dBc
in f32 (about -250 to -310 dBc in f64) and neither is consistently worse. Bands: b1 256-1024 (plus 1000), b2 2048-4096 (plus 3000), b3 8192-16384 (plus 10000), b4 32768-65536
(plus 48000, 100000), b5 131072-1048576.

Native, f32 and f64 (exec p50 in microseconds, MS/s = N / exec, plan p50 in microseconds, retained heap after planning):

| N | backend | f32 exec p50 us | f32 exec p99 us | f32 MS/s | f64 exec p50 us | f64 MS/s | plan f32 p50 us | plan f32 peak heap | retained f32 | retained f64 | f32 err dBc | f64 err dBc |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| 256 | hand | 1.7 | 2.8 | 136.12 | 1.7 | 138.06 | 9 | 8.1 KiB | 7.2 KiB | 5.1 KiB | -146.5 | -303.88 |
| 256 | rustfft | 0.2 | 0.4 | 1380.75 | 0.3 | 924.08 | 3 | 4.1 KiB | 4.1 KiB | 7.8 KiB | -147.1 | -305.41 |
| 512 | hand | 5.0 | 6.0 | 115.53 | 3.8 | 117.21 | 16 | 16.3 KiB | 14.3 KiB | 10.2 KiB | -140.42 | -308.61 |
| 512 | rustfft | 0.3 | 0.7 | 1565.68 | 0.6 | 811.69 | 4 | 8.1 KiB | 8.1 KiB | 15.9 KiB | -140.42 | -307.47 |
| 1000 | hand | unsupported (not a power of two) |||||||||||
| 1000 | rustfft | 1.2 | 3.1 | 683.7 | 2.1 | 351.21 | 9 | 16.3 KiB | 16.3 KiB | 31.9 KiB | -141.28 | -294.03 |
| 1024 | hand | 7.7 | 13.6 | 118.3 | 8.3 | 105.13 | 15 | 32.3 KiB | 28.3 KiB | 20.2 KiB | -152.17 | -298.31 |
| 1024 | rustfft | 0.8 | 1.9 | 1029.4 | 1.4 | 701.84 | 11 | 16.2 KiB | 16.2 KiB | 32.1 KiB | -146.66 | -298.92 |
| 2048 | hand | 24.0 | 30.0 | 90.02 | 18.5 | 104.26 | 116 | 64.3 KiB | 56.3 KiB | 40.2 KiB | -146.75 | -301.95 |
| 2048 | rustfft | 1.7 | 4.1 | 1081.59 | 3.5 | 524.37 | 21 | 32.2 KiB | 32.2 KiB | 64.0 KiB | -140.14 | -301.95 |
| 3000 | hand | unsupported (not a power of two) |||||||||||
| 3000 | rustfft | 3.9 | 9.3 | 603.03 | 6.9 | 405.59 | 74 | 47.6 KiB | 47.6 KiB | 94.4 KiB | -148.4 | -297.93 |
| 4096 | hand | 40.7 | 63.3 | 91.66 | 45.4 | 80.96 | 109 | 128.3 KiB | 112.3 KiB | 80.2 KiB | -138.58 | -289.15 |
| 4096 | rustfft | 4.2 | 7.9 | 923.91 | 8.2 | 469.5 | 60 | 64.3 KiB | 64.3 KiB | 128.0 KiB | -150 | -289.18 |
| 6000 | hand | unsupported (not a power of two) |||||||||||
| 6000 | rustfft | 7.1 | 18.3 | 844.42 | 13.1 | 414.49 | 65 | 94.4 KiB | 94.4 KiB | 188.3 KiB | -129.27 | -292.25 |
| 8192 | hand | 87.5 | 135.4 | 86.01 | 95.9 | 82.1 | 246 | 256.3 KiB | 224.3 KiB | 160.2 KiB | -100.1 | -272.99 |
| 8192 | rustfft | 9.6 | 23.4 | 672.29 | 16.5 | 380.05 | 141 | 128.4 KiB | 128.4 KiB | 256.3 KiB | -98.5 | -273.5 |
| 10000 | hand | unsupported (not a power of two) |||||||||||
| 10000 | rustfft | 13.7 | 38.6 | 681.19 | 24.3 | 374.93 | 145 | 157.1 KiB | 157.1 KiB | 313.3 KiB | -92.94 | -255.43 |
| 16384 | hand | 199.0 | 284.4 | 77.33 | 209.4 | 74.29 | 419 | 512.3 KiB | 448.3 KiB | 320.2 KiB | -101.78 | -276.03 |
| 16384 | rustfft | 18.5 | 37.2 | 837.8 | 37.7 | 408.15 | 231 | 256.4 KiB | 256.4 KiB | 512.1 KiB | -115.19 | -277.54 |
| 32768 | hand | 309.0 | 442.7 | 103.36 | 356.9 | 86.24 | 688 | 1.00 MiB | 896.3 KiB | 640.2 KiB | -111.15 | -277.38 |
| 32768 | rustfft | 40.6 | 114.5 | 686.54 | 85.7 | 358.04 | 410 | 512.4 KiB | 512.4 KiB | 1.00 MiB | -116.32 | -277.5 |
| 48000 | hand | unsupported (not a power of two) |||||||||||
| 48000 | rustfft | 69.8 | 186.9 | 621.74 | 138.2 | 328.72 | 489 | 750.8 KiB | 750.8 KiB | 1.47 MiB | -136.9 | -278.54 |
| 65536 | hand | 683.2 | 1243.5 | 88.17 | 898.8 | 68.21 | 1524 | 2.00 MiB | 1.75 MiB | 1.25 MiB | -101.45 | -271.43 |
| 65536 | rustfft | 82.1 | 154.2 | 755.89 | 157.5 | 398.05 | 533 | 1.00 MiB | 1.00 MiB | 2.00 MiB | -106.29 | -271.33 |
| 100000 | hand | unsupported (not a power of two) |||||||||||
| 100000 | rustfft | 191.8 | 466.5 | 511.54 | 368.7 | 241.3 | 1081 | 1.53 MiB | 1.53 MiB | 3.05 MiB | -95.21 | -260.32 |
| 131072 | hand | 1383.2 | 1572.2 | 94.01 | 1783.8 | 72.25 | 3117 | 4.00 MiB | 3.50 MiB | 2.50 MiB | -122.2 | -273.01 |
| 131072 | rustfft | 183.4 | 510.4 | 627.46 | 546.0 | 215.17 | 1460 | 2.00 MiB | 2.00 MiB | 4.00 MiB | -119.71 | -273.8 |
| 262144 | hand | 3156.8 | 3548.1 | 82.37 | 4592.1 | 53.43 | 5478 | 8.00 MiB | 7.00 MiB | 5.00 MiB | -112.75 | -275.23 |
| 262144 | rustfft | 612.7 | 1589.7 | 398.5 | 1451.8 | 164.04 | 3346 | 4.00 MiB | 4.00 MiB | 8.00 MiB | -116.54 | -275.12 |
| 524288 | hand | 7211.3 | 13185.0 | 65.73 | 11009.3 | 44.64 | 17797 | 16.00 MiB | 14.00 MiB | 10.00 MiB | -98.78 | -263.06 |
| 524288 | rustfft | 1551.9 | 3541.8 | 332.14 | 2765.6 | 166.58 | 6752 | 8.00 MiB | 8.00 MiB | 16.00 MiB | -97.58 | -262.96 |
| 1048576 | hand | 20816.7 | 30735.0 | 49.09 | 31636.4 | 34.13 | 30800 | 32.00 MiB | 28.00 MiB | 20.00 MiB | -108.62 | -272.36 |
| 1048576 | rustfft | 3592.9 | 8675.1 | 226.88 | 7581.0 | 126.85 | 13042 | 16.00 MiB | 16.00 MiB | 32.00 MiB | -110.6 | -271.91 |

Summary of native results: rustfft is 9 to 10 times faster in f32 (N=4096: 4.2 against 40.7 microseconds; N=1048576: 3.6 against 20.8 ms) and 4 to 6 times in f64.
Planning is 1.5 to 3 times cheaper, and retained f32 plan memory is half (1M: 16 MiB against 28 MiB). Retained f64 memory is 1.6 times larger
(1M: 32 MiB against 20 MiB), the one memory regression. Peak process RSS in the 1M band is the same (133 MiB against 132 MiB; dominated by the test buffers).

WASM SIMD (Node V8, same exec definitions):

| N | backend | f32 exec p50 us | f32 exec p99 us | f32 MS/s | f64 exec p50 us | f64 MS/s | plan f32 p50 us | plan f32 peak heap | retained f32 | retained f64 | f32 err dBc | f64 err dBc |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| 256 | hand | 0.6 | 1.4 | 379.44 | 1.6 | 128.87 | 14 | 8.1 KiB | 7.1 KiB | 5.1 KiB | -147.94 | -304.7 |
| 256 | rustfft | 0.3 | 0.9 | 643.92 | 0.6 | 374.82 | 12 | 8.4 KiB | 4.2 KiB | 7.9 KiB | -146.72 | -306.42 |
| 512 | hand | 2.6 | 3.8 | 209.42 | 5.3 | 88.16 | 24 | 16.1 KiB | 14.2 KiB | 10.1 KiB | -146.36 | -304 |
| 512 | rustfft | 1.3 | 2.2 | 370.65 | 2.1 | 230.88 | 19 | 16.7 KiB | 8.3 KiB | 15.9 KiB | -149.83 | -304 |
| 1000 | hand | unsupported (not a power of two) |||||||||||
| 1000 | rustfft | 8.7 | 16.1 | 105.83 | 11.9 | 77.98 | 69 | 17.3 KiB | 17.3 KiB | 33.9 KiB | -146.05 | -305.56 |
| 1024 | hand | 4.1 | 6.8 | 222.77 | 10.2 | 94.68 | 36 | 32.1 KiB | 28.2 KiB | 20.1 KiB | -140.7 | -305.91 |
| 1024 | rustfft | 2.6 | 4.8 | 349.03 | 5.0 | 205.41 | 29 | 32.4 KiB | 16.2 KiB | 31.9 KiB | -142.85 | -303.86 |
| 2048 | hand | 9.3 | 16.1 | 196.97 | 23.6 | 77.63 | 129 | 64.1 KiB | 56.2 KiB | 40.1 KiB | -143.07 | -297.1 |
| 2048 | rustfft | 5.7 | 10.1 | 333.16 | 9.8 | 195.26 | 114 | 64.7 KiB | 32.3 KiB | 63.9 KiB | -144.45 | -297.1 |
| 3000 | hand | unsupported (not a power of two) |||||||||||
| 3000 | rustfft | 31.7 | 43.7 | 100.44 | 47.6 | 67.6 | 68 | 48.8 KiB | 48.8 KiB | 96.6 KiB | -148.6 | -298.56 |
| 4096 | hand | 20.3 | 32.1 | 181.04 | 51.9 | 73.82 | 100 | 128.1 KiB | 112.2 KiB | 80.1 KiB | -141.59 | -293.92 |
| 4096 | rustfft | 12.6 | 21.2 | 298.69 | 19.8 | 195.99 | 85 | 128.4 KiB | 64.2 KiB | 127.9 KiB | -141.16 | -293.85 |
| 6000 | hand | unsupported (not a power of two) |||||||||||
| 6000 | rustfft | 65.9 | 105.7 | 85.95 | 77.9 | 71.26 | 137 | 95.9 KiB | 95.9 KiB | 191.1 KiB | -124.37 | -293.09 |
| 8192 | hand | 43.8 | 72.4 | 172.2 | 115.9 | 61.17 | 245 | 256.1 KiB | 224.2 KiB | 160.1 KiB | -104.56 | -269.94 |
| 8192 | rustfft | 27.4 | 46.4 | 271.75 | 43.4 | 161.55 | 229 | 256.7 KiB | 128.3 KiB | 255.9 KiB | -102.22 | -270.09 |
| 10000 | hand | unsupported (not a power of two) |||||||||||
| 10000 | rustfft | 99.1 | 117.1 | 117.62 | 176.8 | 59.31 | 179 | 157.3 KiB | 157.3 KiB | 314.3 KiB | -79.87 | -253.77 |
| 16384 | hand | 92.6 | 156.2 | 160.14 | 347.4 | 50.28 | 390 | 512.1 KiB | 448.2 KiB | 320.1 KiB | -111.09 | -274.7 |
| 16384 | rustfft | 57.7 | 99.8 | 255.43 | 98.8 | 148.39 | 238 | 512.4 KiB | 256.2 KiB | 511.9 KiB | -113.62 | -276.38 |
| 32768 | hand | 197.2 | 329.5 | 153.51 | 542.1 | 57.04 | 832 | 1.00 MiB | 896.2 KiB | 640.1 KiB | -111.22 | -283.97 |
| 32768 | rustfft | 90.6 | 190.2 | 325.77 | 160.6 | 186.59 | 334 | 1.00 MiB | 512.3 KiB | 1023.9 KiB | -110.32 | -283.52 |
| 48000 | hand | unsupported (not a power of two) |||||||||||
| 48000 | rustfft | 463.5 | 985.3 | 89.56 | 603.1 | 70.1 | 423 | 755.9 KiB | 755.9 KiB | 1.48 MiB | -128.44 | -291.07 |
| 65536 | hand | 387.7 | 775.7 | 157.81 | 866.8 | 73.35 | 990 | 2.00 MiB | 1.75 MiB | 1.25 MiB | -102.39 | -272.05 |
| 65536 | rustfft | 211.0 | 395.5 | 283.31 | 443.4 | 143.21 | 616 | 2.00 MiB | 1.00 MiB | 2.00 MiB | -102.44 | -272.18 |
| 100000 | hand | unsupported (not a power of two) |||||||||||
| 100000 | rustfft | 1369.4 | 1823.2 | 71.68 | 2209.1 | 44.35 | 1429 | 1.55 MiB | 1.55 MiB | 3.10 MiB | -94.1 | -261.12 |
| 131072 | hand | 915.0 | 1464.0 | 140.21 | 2967.4 | 43.93 | 2010 | 4.00 MiB | 3.50 MiB | 2.50 MiB | -120.66 | -273.09 |
| 131072 | rustfft | 470.5 | 867.3 | 261.63 | 886.6 | 137.56 | 1267 | 4.00 MiB | 2.00 MiB | 4.00 MiB | -118.34 | -273.43 |
| 262144 | hand | 2739.4 | 3795.4 | 94.8 | 6156.2 | 42.02 | 6521 | 8.00 MiB | 7.00 MiB | 5.00 MiB | -112.67 | -283.05 |
| 262144 | rustfft | 1318.2 | 2251.3 | 193.97 | 2393.6 | 108.73 | 4097 | 8.00 MiB | 4.00 MiB | 8.00 MiB | -111.47 | -282.93 |
| 524288 | hand | 6393.2 | 8197.3 | 78.32 | 15005.6 | 34.44 | 12694 | 16.00 MiB | 14.00 MiB | 10.00 MiB | -104.89 | -265.67 |
| 524288 | rustfft | 3468.9 | 5069.3 | 148.13 | 6130.1 | 82.1 | 10068 | 16.00 MiB | 8.00 MiB | 16.00 MiB | -94.93 | -265.93 |
| 1048576 | hand | 10804.4 | 17191.1 | 94.16 | 42520.4 | 22.34 | 15735 | 32.00 MiB | 28.00 MiB | 20.00 MiB | -106.88 | -267 |
| 1048576 | rustfft | 6901.9 | 17431.3 | 131.63 | 13827.8 | 75.91 | 17142 | 32.00 MiB | 16.00 MiB | 32.00 MiB | -105.21 | -266.85 |

WASM scalar, f32 exec p50 (hand against rustfft): N=4096 43.5 against 39.4 microseconds, N=65536 949 against 475, N=1048576 29.1 against 12.9 ms. WASM SIMD f32: N=256
0.6 against 0.3, N=4096 20.3 against 12.6, N=65536 388 against 211, N=1048576 10.8 against 6.9 ms; f64 SIMD N=4096 51.9 against 19.8, N=1048576 42.5 against 13.8 ms.
rustfft is faster than the hand FFT in every power-of-two band, on all three targets and both precisions; its wasm margin (1.4 to 3 times) is much smaller than its native margin (9 to 10 times).

Findings.
- Non-power-of-two on wasm: SIMD is slower than scalar for several sizes (3000: 31.7 against 24.7 microseconds; 6000: 65.9 against 43.9; 48000: 463 against 407; 100000: 1369 against 1099), so a non-power-of-two caller on wasm should not assume the SIMD module is faster.
- Wasm memory: the 1M band grew linear memory from 1 MiB to 57 MiB (hand) and 64 to 65 MiB (rustfft) including the f64 plan, test buffers and scratch; no size up to 1048576 hit a limit (the 4 GiB wasm32 cap is far away). Offline sizes above 1M were not run.
- Native single-run `wf_chan` earlier showed the hand FFT as the weak part; this section confirms it.

Stream matrices, hand against rustfft (RTF, the same 4-second cells, p99 of per-block processing time in ms; "quick baseline" rows for Node and native are the median of
5 hand-FFT runs from section 8.5, so they carry its noise band). Browser rows are one hand run and one rustfft run back to back; they are paired but single samples.

| path | scenario | rate | hand RTF | rustfft RTF | hand p99 ms | rustfft p99 ms | lost hand/rustfft |
|---|---|---|---|---|---|---|---|
| brave wasm | full | 2.4 | 0.042 | 0.030 | 2.5 | 2.0 | 0/0 |
| brave wasm | wf_chan | 2.4 | 0.080 | 0.074 | 5.2 | 4.6 | 0/0 |
| brave wasm | ch4 | 2.4 | 0.178 | 0.182 | 11.3 | 11.0 | 0/0 |
| brave wasm | full | 8 | 0.117 | 0.091 | 9.6 | 15.8 | 0/0 |
| brave wasm | wf_chan | 8 | 0.232 | 0.230 | 21.2 | 28.3 | 0/0 |
| brave wasm | ch4 | 8 | 0.556 | 0.519 | 41.5 | 40.8 | 0/0 |
| brave wasm | full | 20 | 0.323 | 0.221 | 19.2 | 14.3 | 0/0 |
| brave wasm | wf_chan | 20 | 0.686 | 0.561 | 46.4 | 47.7 | 0/0 |
| brave wasm | ch4 | 20 | 1.177 | 1.154 | 77.7 | 79.9 | 9437184/7340032 |
| brave wasm-simd | full | 2.4 | 0.021 | 0.016 | 1.3 | 1.1 | 0/0 |
| brave wasm-simd | wf_chan | 2.4 | 0.050 | 0.049 | 3.4 | 3.0 | 0/0 |
| brave wasm-simd | ch4 | 2.4 | 0.111 | 0.124 | 8.4 | 8.2 | 0/0 |
| brave wasm-simd | full | 8 | 0.069 | 0.049 | 5.1 | 4.1 | 0/0 |
| brave wasm-simd | wf_chan | 8 | 0.170 | 0.121 | 12.5 | 10.9 | 0/0 |
| brave wasm-simd | ch4 | 8 | 0.382 | 0.402 | 51.9 | 30.2 | 0/0 |
| brave wasm-simd | full | 20 | 0.148 | 0.110 | 10.4 | 7.8 | 0/0 |
| brave wasm-simd | wf_chan | 20 | 0.407 | 0.360 | 25.1 | 22.3 | 0/0 |
| brave wasm-simd | ch4 | 20 | 0.900 | 0.951 | 64.1 | 72.3 | 0/0 |
| node wasm | chain_u8 | 2.4 | 0.052 | 0.048 | 3.0 | 2.9 | 0/0 |
| node wasm | full | 2.4 | 0.038 | 0.030 | 2.5 | 1.9 | 0/0 |
| node wasm | wf_chan | 2.4 | 0.083 | 0.075 | 5.2 | 4.5 | 0/0 |
| node wasm | ch4 | 2.4 | 0.176 | 0.177 | 11.2 | 10.9 | 0/0 |
| node wasm | chain_u8 | 8 | 0.146 | 0.143 | 10.9 | 10.7 | 0/0 |
| node wasm | full | 8 | 0.124 | 0.084 | 9.8 | 7.3 | 0/0 |
| node wasm | wf_chan | 8 | 0.255 | 0.202 | 19.4 | 16.8 | 0/0 |
| node wasm | ch4 | 8 | 0.521 | 0.537 | 40.4 | 48.7 | 0/0 |
| node wasm | chain_u8 | 20 | 0.357 | 0.354 | 24.3 | 30.5 | 0/0 |
| node wasm | full | 20 | 0.304 | 0.236 | 19.1 | 14.7 | 0/0 |
| node wasm | wf_chan | 20 | 0.572 | 0.556 | 38.3 | 40.4 | 0/0 |
| node wasm | ch4 | 20 | 1.177 | 1.191 | 83.1 | 77.1 | 14680064/11534336 |
| node wasm-simd | chain_u8 | 2.4 | 0.036 | 0.035 | 2.3 | 2.3 | 0/0 |
| node wasm-simd | full | 2.4 | 0.020 | 0.016 | 1.3 | 1.1 | 0/0 |
| node wasm-simd | wf_chan | 2.4 | 0.051 | 0.047 | 3.4 | 3.0 | 0/0 |
| node wasm-simd | ch4 | 2.4 | 0.116 | 0.127 | 8.3 | 8.1 | 0/0 |
| node wasm-simd | chain_u8 | 8 | 0.096 | 0.112 | 8.0 | 8.2 | 0/0 |
| node wasm-simd | full | 8 | 0.055 | 0.044 | 5.2 | 3.8 | 0/0 |
| node wasm-simd | wf_chan | 8 | 0.154 | 0.144 | 12.4 | 11.0 | 0/0 |
| node wasm-simd | ch4 | 8 | 0.387 | 0.354 | 30.2 | 29.8 | 0/0 |
| node wasm-simd | chain_u8 | 20 | 0.260 | 0.220 | 16.3 | 15.9 | 0/0 |
| node wasm-simd | full | 20 | 0.155 | 0.104 | 9.8 | 7.8 | 0/0 |
| node wasm-simd | wf_chan | 20 | 0.397 | 0.330 | 25.2 | 21.8 | 0/0 |
| node wasm-simd | ch4 | 20 | 0.920 | 0.854 | 59.5 | 59.2 | 0/0 |
| native native | chain_u8 | 2.4 | 0.026 | 0.025 | 1.8 | 1.7 | 0/0 |
| native native | full | 2.4 | 0.033 | 0.008 | 2.1 | 0.6 | 0/0 |
| native native | wf_chan | 2.4 | 0.056 | 0.030 | 3.7 | 2.1 | 0/0 |
| native native | ch4 | 2.4 | 0.097 | 0.081 | 6.8 | 5.9 | 0/0 |
| native native | chain_u8 | 8 | 0.078 | 0.071 | 6.2 | 5.9 | 0/0 |
| native native | full | 8 | 0.107 | 0.024 | 8.4 | 2.8 | 0/0 |
| native native | wf_chan | 8 | 0.179 | 0.091 | 14.0 | 7.7 | 0/0 |
| native native | ch4 | 8 | 0.277 | 0.273 | 22.3 | 29.9 | 0/0 |
| native native | chain_u8 | 20 | 0.196 | 0.164 | 12.2 | 11.7 | 0/0 |
| native native | full | 20 | 0.275 | 0.061 | 17.1 | 5.5 | 0/0 |
| native native | wf_chan | 20 | 0.448 | 0.224 | 27.6 | 15.4 | 0/0 |
| native native | ch4 | 20 | 0.703 | 0.586 | 45.5 | 45.5 | 0/0 |

Reading the table: rustfft changes the FFT-bound scenarios and little else. Native `full` drops 0.275 to 0.061 and `wf_chan` 0.448 to 0.224 at 20 MS/s (4.5 and 2 times); wasm
SIMD `wf_chan` at 20 MS/s drops 0.407 to 0.360 in Brave (0.397 to 0.330 in Node), `full` 0.148 to 0.110. The channelised cells (`ch4`) are dominated by the per-channel FIR and mixers, so they
do not move (native 0.703 to 0.586, wasm SIMD within noise). The 2x threshold in DESIGN.md question 5 (native against WASM SIMD) is now met on `full` (0.061 against 0.110) and `wf_chan`
(0.224 against 0.330 to 0.360, about 1.5 to 1.6 times, not 2) and not on `ch4`.

### 8.3 Recommendation: one FFT backend

**Use rustfft 6.4.1 (exact pin `=6.4.1`, `wasm_simd` for the SIMD build) for native, wasm scalar and wasm SIMD. Drop the hand-written FFT from the production core and keep it only as a test reference.**
Numbers: 9 to 10 times faster native f32, 1.4 to 3 times faster in wasm, half the retained f32 plan memory, 1.5 to 3 times cheaper planning, arbitrary lengths (1000 to 100000 all run), accuracy
equal to the hand FFT against a naive f64 DFT. Costs: +600 KB of wasm (659 KiB against 56 KiB), 1.6 times more retained f64 plan memory, a slower SIMD module on some non-power-of-two sizes, and one more dependency to pin and audit.
Ted freezes the choice; this is the evidence.

### 8.4 Latency

Definition. The producer stamps a block when it hands it to the ring, after the block has been acquired (B/R seconds of samples); the consumer reads the clock when output is ready. **e2e** = ring wait plus processing for a block already complete.
**First-sample latency** = e2e + B/R (the first sample of a block waited for the whole block to fill) is the acquisition-to-output figure and is what the last two columns give. Scenario `wf_chan` (the heaviest single-channel chain), queue 4, 6 s native and 8 s Brave cells,
rustfft builds, one run each, machine about 50 percent loaded. Block sizes swept down from the current values (131072, 524288, 1048576 for 2.4, 8, 20 MS/s). Loss at small blocks is real producer lag at that block size (the timer and the ring, not the DSP), see the lost column.
TS at 20 MS/s does not keep up at any block size (RTF about 1.5), so its latency rows are queue-saturated and only show the cost of overload.


### 2.4 MS/s wf_chan (queue 4). e2e = ring wait + processing; first-sample latency = e2e + block fill time

| path | block | fill ms | RTF | e2e p50 | e2e p99 | e2e max | first-sample p50 | first-sample p99 | lost |
|---|---|---|---|---|---|---|---|---|---|
| brave ts | 131072 | 54.61 | 0.185 | 10.07 | 13.01 | 16.06 | 64.68 | 67.62 | 0 |
| brave ts | 32768 | 13.65 | 0.221 | 3.34 | 3.59 | 5.59 | 16.99 | 17.24 | 0 |
| brave ts | 8192 | 3.41 | 0.219 | 0.83 | 0.93 | 1.70 | 4.25 | 4.34 | 0 |
| brave ts | 4096 | 1.71 | 0.252 | 0.45 | 0.50 | 0.67 | 2.16 | 2.21 | 0 |
| brave wasm-simd | 131072 | 54.61 | 0.047 | 2.83 | 3.11 | 3.13 | 57.44 | 57.73 | 0 |
| brave wasm-simd | 32768 | 13.65 | 0.051 | 0.83 | 0.95 | 1.04 | 14.48 | 14.60 | 0 |
| brave wasm-simd | 8192 | 3.41 | 0.065 | 0.26 | 0.34 | 0.67 | 3.67 | 3.75 | 0 |
| brave wasm-simd | 4096 | 1.71 | 0.073 | 0.16 | 0.25 | 0.71 | 1.86 | 1.96 | 0 |
| native rustfft | 131072 | 54.61 | 0.026 | 1.37 | 2.07 | 2.09 | 55.98 | 56.68 | 0 |
| native rustfft | 32768 | 13.65 | 0.035 | 0.53 | 0.65 | 0.75 | 14.18 | 14.30 | 0 |
| native rustfft | 8192 | 3.41 | 0.039 | 0.15 | 0.22 | 0.54 | 3.56 | 3.63 | 0 |
| native rustfft | 4096 | 1.71 | 0.046 | 0.09 | 0.16 | 0.69 | 1.80 | 1.87 | 0 |

### 8 MS/s wf_chan (queue 4). e2e = ring wait + processing; first-sample latency = e2e + block fill time

| path | block | fill ms | RTF | e2e p50 | e2e p99 | e2e max | first-sample p50 | first-sample p99 | lost |
|---|---|---|---|---|---|---|---|---|---|
| brave ts | 524288 | 65.54 | 0.589 | 38.44 | 49.15 | 58.03 | 103.98 | 114.69 | 0 |
| brave ts | 131072 | 16.38 | 0.665 | 12.20 | 12.86 | 13.17 | 28.58 | 29.25 | 0 |
| brave ts | 32768 | 4.10 | 0.681 | 3.09 | 9.19 | 25.66 | 7.18 | 13.28 | 163840 |
| brave ts | 8192 | 1.02 | 0.714 | 0.82 | 0.91 | 2.89 | 1.84 | 1.93 | 0 |
| brave ts | 4096 | 0.51 | 0.817 | 0.45 | 0.50 | 13.35 | 0.96 | 1.01 | 217088 |
| brave wasm-simd | 524288 | 65.54 | 0.139 | 10.35 | 11.29 | 25.40 | 75.89 | 76.83 | 0 |
| brave wasm-simd | 131072 | 16.38 | 0.162 | 2.77 | 3.00 | 7.67 | 19.15 | 19.38 | 0 |
| brave wasm-simd | 32768 | 4.10 | 0.161 | 0.72 | 0.85 | 6.70 | 4.82 | 4.95 | 0 |
| brave wasm-simd | 8192 | 1.02 | 0.206 | 0.23 | 0.30 | 7.53 | 1.26 | 1.32 | 32768 |
| brave wasm-simd | 4096 | 0.51 | 0.270 | 0.15 | 0.19 | 0.60 | 0.66 | 0.70 | 0 |
| native rustfft | 524288 | 65.54 | 0.094 | 7.16 | 8.31 | 8.31 | 72.70 | 73.85 | 0 |
| native rustfft | 131072 | 16.38 | 0.101 | 1.84 | 2.06 | 3.95 | 18.22 | 18.44 | 0 |
| native rustfft | 32768 | 4.10 | 0.109 | 0.47 | 0.56 | 1.31 | 4.56 | 4.65 | 0 |
| native rustfft | 8192 | 1.02 | 0.130 | 0.14 | 0.18 | 0.27 | 1.17 | 1.20 | 0 |
| native rustfft | 4096 | 0.51 | 0.132 | 0.08 | 0.16 | 0.66 | 0.60 | 0.67 | 0 |

### 20 MS/s wf_chan (queue 4). e2e = ring wait + processing; first-sample latency = e2e + block fill time

| path | block | fill ms | RTF | e2e p50 | e2e p99 | e2e max | first-sample p50 | first-sample p99 | lost |
|---|---|---|---|---|---|---|---|---|---|
| brave ts | 1048576 | 52.43 | 1.458 | 287.72 | 343.74 | 346.24 | 340.15 | 396.16 | 47185920 |
| brave ts | 262144 | 13.11 | 1.578 | 76.15 | 92.93 | 100.06 | 89.26 | 106.04 | 57933824 |
| brave ts | 65536 | 3.28 | 1.518 | 18.14 | 24.94 | 49.69 | 21.41 | 28.22 | 54525952 |
| brave ts | 16384 | 0.82 | 1.543 | 4.57 | 6.38 | 7.75 | 5.39 | 7.20 | 56410112 |
| brave ts | 4096 | 0.20 | 1.845 | 1.50 | 1.81 | 13.94 | 1.70 | 2.01 | 73445376 |
| brave wasm-simd | 1048576 | 52.43 | 0.344 | 18.70 | 22.35 | 22.67 | 71.13 | 74.78 | 0 |
| brave wasm-simd | 262144 | 13.11 | 0.361 | 5.27 | 5.67 | 6.48 | 18.38 | 18.78 | 0 |
| brave wasm-simd | 65536 | 3.28 | 0.359 | 1.32 | 1.50 | 8.21 | 4.59 | 4.78 | 0 |
| brave wasm-simd | 16384 | 0.82 | 0.423 | 0.38 | 0.53 | 10.84 | 1.20 | 1.35 | 278528 |
| brave wasm-simd | 4096 | 0.20 | 0.651 | 0.14 | 0.21 | 4.36 | 0.35 | 0.41 | 466944 |
| native rustfft | 1048576 | 52.43 | 0.223 | 12.04 | 15.90 | 16.06 | 64.46 | 68.33 | 0 |
| native rustfft | 262144 | 13.11 | 0.253 | 3.62 | 4.01 | 13.25 | 16.72 | 17.12 | 0 |
| native rustfft | 65536 | 3.28 | 0.256 | 0.88 | 1.01 | 1.07 | 4.16 | 4.29 | 0 |
| native rustfft | 16384 | 0.82 | 0.274 | 0.24 | 0.36 | 4.38 | 1.06 | 1.18 | 98304 |
| native rustfft | 4096 | 0.20 | 0.350 | 0.08 | 0.18 | 4.35 | 0.29 | 0.38 | 393216 |

Latency reading. For a block of 8192 or fewer samples first-sample latency is 4 ms or less at 2.4 MS/s on every path, but the loss column shows where small blocks stop being safe on this machine:
native loses samples at 16384 and 4096 at 20 MS/s (98304 and 393216; max e2e 4.4 ms) and Brave SIMD at 8192 at 8 MS/s and 16384 and 4096 at 20 MS/s, because the paced producer, not the DSP, cannot hold a
0.2 to 0.8 ms period on Windows. The no-loss minimums seen are: native 4096 at 2.4 and 8 MS/s and 65536 at 20 MS/s; Brave SIMD 4096 at 2.4 and 8 MS/s and 65536 at 20 MS/s; TS 8192 at 2.4 and 8 MS/s (loss at 32768 and 4096 at 8 MS/s too: p99 and jitter cost, so TS is not tight at 8 MS/s). Block sizes
below 65536 at 20 MS/s are not recommended until measured on an idle machine.

### 8.5 Performance regression harness

`node bench/perf.mjs <command>` (research/dsp-engine). Commands: `toolchain` (records node, V8, rustc, cargo, wasm-bindgen CLI, Cargo.lock hash and crate versions, Brave version, CPU, OS, git SHA, fixture SHA-256, CPU load before the run and an idle flag), `build [--fft hand|rustfft]` (locked
cargo builds for native, wasm scalar and wasm simd128 into separate target dirs, esbuild bundle), `fixtures` (deterministic, seed 20261214, skipped if `fixtures/` exists, gitignored), `run [--profile quick|full] [--browser] [--out dir]` (Node matrix for ts, wasm and wasm-simd, native matrix, optionally Brave),
`baseline [--repeats N] [--profile] [--name]` (N repeats, writes `baselines/<name>.json` with per-cell median, min, max and relative range), `check [--run dir] [--baseline file]` (exit 1 on regression), `all` (build, fixtures, toolchain, run, check).
Profile `quick` is 12 cells per implementation at 4 s (4 scenarios by 3 rates); `full` is the 18-cell matrix at 10 s.

Regression rule. A cell regresses when RTF exceeds baseline median times (1 plus band), or when it loses samples that the baseline did not. The band is per implementation and derived from the repeats: the largest relative range, (max - min) over median, of any cell of that implementation across the
5 repeats, floored at 5 percent. Measured on the loaded machine (`baselines/quick.json`): band node ts 41.5 percent, node wasm 21.9, node wasm-simd 36.4, native 33.8; the median cell range is 14 to 15 percent for all four. These bands are wide because the machine was about 50 percent loaded; they are stated, not tuned,
and should be re-derived with `baseline` on an idle machine, where they should shrink. A run of the same code (repeat 5 against the baseline) gave 48 cells and 0 regressions; the rustfft run against the hand baseline gave 0 regressions and flagged the native FFT cells as faster than the band.

Experimental cells. 4 browser channels and 8 native channels at 20 MS/s are marked **experimental** in DESIGN.md: browser `ch4` at 20 MS/s runs at RTF 0.63 to 0.95 depending on load (0.900 and 0.951 in the paired runs above, p99 64 to 72 ms against a 52 ms block period), and native `ch8` at 20 MS/s at RTF 0.84 (p99 69 ms) in the earlier run. The headroom requirement in DESIGN.md decision criterion 3 is RTF under 0.5 with zero late blocks, so these cells fail it and are not supported configurations.
Note the quick profile does not include `ch8`; run `--profile full` for it.

### 8.6 Harris 1978 window reference

See section 5, "Spectral leakage", and `reference/harris_windows.py` (independent mpmath search: dense zero-padded evaluation, then 40-digit refinement of each local maximum; the script contains no expected values). Computed peak sidelobes: periodic Hann **-31.4673078411 dB** at 2.3619 bins; periodic 4-term
Blackman-Harris with Harris's coefficients (0.35875, 0.48829, 0.14128, 0.01168) **-92.0097407 dB** at 4.5156 bins. Harris Table I (Proc. IEEE 66(1), p. 55; coefficients p. 65) prints -32 and -92. BH4 agrees to rounding; Hann does not: -31.47 is not -32. Symmetric and periodic forms converge to the same limits (they differ at small N, for example symmetric
BH4 at N=64 is -92.087 against periodic -92.014), and coefficient precision cannot explain it for Hann. The cause of Harris's -32 is suspected (a coarse search grid) and not observed.

## 9. Idle-machine package (2026-12-14)

This package set out to repeat section 8 on an idle machine. It did not get one for most of its runs, and every number below is labelled with the load it was taken at. Raw data: `results/raw/idlebench/` (FFT, latency, `perf.mjs all` run, baseline repeats, CPU samples); scripts: `bench/idlebench/`; tables: `results/tables.md`.

### 9.1 Idle status and CPU samples

Rule: before each phase sample total CPU (`\Processor(_Total)\% Processor Time`, 30 samples at 1 s); idle means mean under 10 percent and no sample over 25 percent; if busy, wait 30 s and resample, up to 60 minutes in total. Other processes were not touched. The first wait used 28 minutes of the 60 and the machine then never recovered, so the later phases each waited 25, 20 and 10 minutes (a per-phase reading of "60 minutes in total", an interpretation, not the brief's words) and then ran anyway.

| Phase | Wait | CPU at start (mean, max) | Verdict |
|---|---|---|---|
| fixtures, build | none | not sampled | not timed |
| `perf.mjs all` (quick profile, rustfft, with Brave) | none | 5.5, 11.1 (also 5.1 and 6.0 on two earlier samples) | **idle at start**; not sampled during the 13 minute run and not afterwards |
| baseline, 5 repeats | 24 tries, 24 minutes | 7.7, 19.9 | idle at start; repeat 5 about 2 times slower in every cell (external burst), CPU after the run 93 percent mean |
| FFT bands, native and WASM | 25 minutes, 21 tries | 100, 100 on the last sample | **loaded (mean about 100 percent)**; after the run 99.7 |
| 18-cell stream matrix, Node, native, Brave | 20 minutes, 18 tries | 62.4, 88.9 | **loaded (mean 62 percent, the first third of the wait at 100)**; after the run 91.0 |
| latency sweep (Brave, native) | 10 minutes, 9 tries | 99.6, 100 | **loaded (mean 99.6)**; after the run 90.7 |

The 13 sample files, with every individual 1 s reading, are in `results/raw/idlebench/idle-samples/`. Unmonitored load in the `all` run cannot be ruled out; the native cells of `all` agree with the loaded matrix within 10 to 40 percent where both exist (native `full` at 20 MS/s 0.039 against 0.047), so the `all` run is the nearest thing to idle numbers this package has.

### 9.2 Fixture scaling

`bench/fixture.ts` wrote `i8` as `round(127 x)`. It now writes `round(128 x)` clamped to -128..127, the cs8 convention of `reference/README.md`; the kernels (`bench/kernels.ts`, `rust/src/conv.rs`) already decoded `/128`. The bench has no 16-bit quantiser, so there is nothing to change for cs16 (`/32768` is already the reference generator's rule). The three `.rfxf` fixture files were regenerated (same sizes; the previous `i8` inputs are discarded).

### 9.3 `perf.mjs all` end to end

`node bench/perf.mjs all --fft rustfft --profile quick --browser`: toolchain, build (native, WASM scalar, WASM SIMD, esbuild), fixtures, run (Node `ts`, `wasm`, `wasm-simd`, native, Brave) and check completed in one command, 0 regressions and 0 missing cells against the old loaded hand-FFT baseline, and 35 cells reported faster than its band (native `full` 0.275 to 0.039 at 20 MS/s, `wf_chan` 0.448 to 0.140, `ch4` 0.703 to 0.401). Toolchain record: `results/raw/idlebench/all-run/toolchain.json` (gitDirty true: `fixture.ts` was edited, uncommitted at the time).

### 9.4 FFT verdict: rustfft 6.4.1 confirmed

Paired runs (same module, same process, hand then rustfft, 0.7 s per size), three platforms, 13 power-of-two sizes in the five bands and six non-power-of-two sizes (1000, 3000, 6000, 10000, 48000, 100000, which only rustfft plans). Machine loaded (mean about 100 percent) for the whole phase. Speedup is hand p50 over rustfft p50 for f32:

| Band | Sizes | Native | WASM scalar | WASM SIMD |
|---|---|---|---|---|
| b1 | 256 to 1024 | 11.2 to 12.4x | 1.41 to 1.56x | 1.50 to 1.62x |
| b2 | 2048, 4096 | 11.6x | 1.41 to 1.44x | 1.49 to 1.60x |
| b3 | 8192, 16384 | 11.8 to 13.3x | 1.40 to 1.41x | 1.78 to 1.87x |
| b4 | 32768, 65536 | 8.8 to 11.3x | 1.30 to 1.36x | 1.85 to 1.98x |
| b5 | 131072 to 1048576 | 9.3 to 13.6x | 1.19 to 1.99x | 1.52 to 3.19x |

f64 speedup: native 3.8 to 8.3x, scalar 1.15 to 1.79x, SIMD 2.2 to 3.6x. rustfft is faster at every size on every platform (no size where the hand FFT wins), plans all six non-power-of-two sizes (native 1.7 us at 1000 to 274 us at 100000; WASM SIMD 12 us to 2.6 ms; WASM SIMD is slower than scalar at 48000 and 6000 by up to 9 percent, the known non-power-of-two weakness), and retains 0.56 to 0.59 times the hand FFT's f32 plan memory.

Accuracy (maximum error against a naive f64 DFT over sampled bins, dBc; deterministic, not affected by load): rustfft f32 is better or equal than the hand FFT at 7, 7 and 5 of 13 sizes (native, scalar, SIMD) and worse by at most 6.6, 6.0 and 10.0 dB; the 10 dB case is SIMD at 524288 (-94.9 against -104.9 dBc); both are float32 errors of the same kind (sampled bins, section 8.2). f64 differences are at most 1.1, 2.9 and 2.1 dB at -260 to -306 dBc. Neither backend is consistently worse; equal for the purpose of the choice.

**Verdict: the idle-start numbers are not available for this phase, but the result does not depend on them. rustfft is confirmed (faster everywhere by 1.2 to 13.6 times, accuracy equal), not contradicted.** The smallest margin is 1.19 times (WASM scalar at 524288); a load that is the same for both members of an adjacent pair cannot plausibly turn 1.19 into a loss, but a sustained idle repeat would put a firm band on the WASM scalar large-N ratios (1.19 to 1.99 across four sizes shows the noise). The backend is not switched. Tables: `results/tables.md` (rustfft against hand), raw: `results/raw/idlebench/fft/`.

### 9.5 Stream matrix (18 cells per implementation) and release profiles

`perf.mjs run --profile full --browser` (10 s per cell, queue 4, rustfft builds): Node worker_threads (`ts`, `wasm`, `wasm-simd`), Brave worker and native, all six scenarios at 2.4, 8 and 20 MS/s, including native `ch8`. **Loaded, mean CPU 62 percent**; no cell had a failed run. `results/raw/{browser,native,node}-matrix*.json` now hold this matrix (the loaded hand-FFT matrix they replaced is in commit 81257da). `results/tables.md` has the full tables and `API.md` section 8.3 the classification, which takes each quick-profile cell from the idle-start `all` run and `chain_i8` and `ch8` from this matrix. Rules used: RTF under 0.5 with zero lost samples and p99 under the block period is Supported; zero lost with RTF 0.5 to 0.9 is Experimental; lost samples or RTF 0.9 and up is Unsupported; load can only raise RTF, so a pass under load is a pass idle and a failure under load is marked `confirm`. Native `ch8` at 20 MS/s: RTF 0.889, 1M samples lost under load (0.84 and none earlier): Experimental. Native `ch4` at 20: 0.401 in `all`, 0.547 loaded. Browser `ch4` at 20: 0.57 (SIMD) and 0.83 (scalar), Experimental. `ts` `wf_chan` at 20 MS/s does not keep up (0.94 idle-start, 2.1 loaded).

### 9.6 Latency and block size sweep

`wf_chan`, queue 4, 8 s Brave cells and 6 s native cells, `ts`, `wasm-simd` and native rustfft, blocks as in section 8.4: **loaded, mean CPU 99.6 percent**. Tables with p50, p99, max end-to-end latency and first-sample latency are in `results/tables.md` (and `results/raw/idlebench/lat-tables.md`). The load roughly doubled RTF (native at 20 MS/s and block 1048576: 0.311, against 0.14 in the idle-start `wf_chan` cell), so the loaded sweep cannot re-derive the presets and `API.md` section 6.6 keeps them as measured in section 8.4, adding the loaded no-loss floors and first-sample p99 values as upper bounds.

### 9.7 Baseline and noise bands

`perf.mjs baseline --repeats 5 --profile quick` (rustfft): started idle, repeat 5 hit external load (every cell about 2 times slower). Bands as stored (max relative range over the five repeats): `ts` 92 percent, `wasm` 96, `wasm-simd` 136, native 195 (median cell range 81 to 95 percent). Excluding repeat 5 (`bench/idlebench/band4.mjs`): 44.5, 40.4, 73.0 and 76.0 percent (median cell range 11 to 40 percent), still no better than the earlier loaded baseline (41.5, 21.9, 36.4 and 33.8). Neither set is an idle band. The new baseline is stored as `baselines/quick-rustfft-loaded.json` and does **not** replace `baselines/quick.json`, which stays the gate: a band of 195 percent would hide any regression. An idle band is still owed.
