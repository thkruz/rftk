# rftk DSP engine: design and feasibility report (draft, parts 1 and 2)

Status: DRAFT, architecture approved (Rust core, f32 processing with f64 phase, spectral accumulation and measurement estimators plus a high-precision FIR mode, TS reference, Worker plus SAB ring). Ted's decisions Q1 to Q10 are recorded in `API.md` section 10 and override anything below that conflicts; this document keeps the evidence and the design history. FFT backend evidence: `results/comparison.md` section 8 recommends rustfft 6.4.1 (Ted freezes it). Part 1 covers everything that does not need a Rust toolchain. Part 2 (Rust, WASM, WASM SIMD, native,
browser) is in `results/comparison.md`; the former TBD items are filled below. No architecture is chosen: the
recommendation in `results/comparison.md` section 6 is pending Ted's decision.

Evidence labels: **Measured** = produced by the harness in this directory on this machine. **Unconfirmed** = from
memory or general knowledge, not checked against a source in this session; verify before relying on it.

Everything under `research/dsp-engine/` is excluded from the npm package (`package.json` "files" is an allow-list
of `dist`, `LICENSE`, `NOTICE`, `README.md`), adds no export to `src/index.ts`, and is outside the tsconfig, biome and
vitest include globs, so `pnpm run ci` and the validation-matrix gate do not see it.

## 1. Goals and non-goals

Goals

1. A DSP engine for streaming IQ: complex FFT, FIR filtering, frequency translation (NCO mix), decimation, IQ
   format conversion (RTL-SDR uint8, HackRF int8), and spectral power (|X|^2, averaging, dB).
2. Real-time capable at 2.4, 8 and 20 MS/s complex on a typical desktop, with headroom for a chain of kernels, in the
   browser and in Node.
3. TypeScript stays the primary public interface. Consumers (SignalRange, KeepTrack-adjacent tools) import TypeScript
   types and functions; the engine behind them is swappable.
4. Same validation discipline as rftk: authoritative definition plus an independent SciPy/NumPy reference, with
   the numerical error recorded.
5. Receive-only hardware support for RTL-SDR and HackRF One, in adapters separate from the math.

Non-goals

- Rewriting the existing analytical math (ITU-R propagation, link budgets, noise) in Rust. Not without a
  demonstrated performance need on a measured profile. Those functions are scalar evaluations, not streaming loops.
- Transmit support of any kind (section 11).
- A general SDR framework (GNU Radio replacement), demodulators, decoders, or GUI.
- Bit-exact equality between backends. The contract is agreement within stated error bounds against the float64 reference.
- Supporting Safari/Firefox hardware access (no WebUSB there). DSP itself must still run in all three.

## 2. Candidate architectures

| # | Name | Description | For | Against |
|---|---|---|---|---|
| A | Pure TypeScript | Typed-array kernels as in `bench/kernels.ts`. | No toolchain, one language, debuggable, no boundary. | Single thread, no explicit SIMD, V8 float32 math is done in float64 then rounded. |
| B | Rust core + wasm-bindgen | `rftk-dsp` crate compiled to wasm32, JS glue generated. | Idiomatic types, mature tooling. | Glue overhead and generated code size; copies by default for slices; version coupling of CLI and crate. |
| C | Rust core + raw WASM exports | `extern "C"` exports, hand-written loader, caller manages offsets in `WebAssembly.Memory`. | Zero-copy by construction, tiny loader, no glue, same binary runs in browser and Node. | Manual memory management and layout in TS; unsafe Rust at the boundary. |
| D | Native Node addon (napi-rs) | Same crate as a `.node` addon, per-platform prebuilt binaries. | Full native speed, AVX2/AVX-512 through `target-cpu`, threads, no WASM sandbox. | Node only (not the browser), per-OS/arch binaries and signing, install friction; competes with C for Node. |
| E | Worker threads + SharedArrayBuffer | Any of A to D running in workers, ring buffers on SharedArrayBuffer, lock-free handoff. | Parallelism across channels or pipeline stages; removes the main thread from the data path. | Browser needs cross-origin isolation (COOP/COEP) for SAB; added complexity; not an alternative to a kernel, an orthogonal layer. |
| F | Standalone native process (rusb + IPC) | Rust binary owns the radio, streams over a local socket/pipe. | Isolates driver problems; works with any frontend. | Not usable in a browser-only product; extra process lifecycle. |

Working hypothesis, to be proven or killed by the benchmark: **A as the always-available fallback and the reference
implementation, C as the accelerated path in browser and Node, E as the threading layer, D only if native Node
numbers beat C by a margin that matters and a Node-only product exists.** B is a measurement column (glue
overhead), not a likely winner. Nothing is decided.

## 3. Package layout

```
rftk                    existing: analytical math, public, validated. Unchanged, no DSP engine dependency.
@rftk/dsp-types         TS-only: buffer/stream types (section 5), no runtime code beyond constants.
@rftk/dsp               TS API + pure-TS reference kernels + backend loader (picks wasm-simd, wasm, ts).
@rftk/dsp-wasm          prebuilt .wasm artifacts (scalar, simd128) + loader; built from crates/rftk-dsp.
@rftk/dsp-native        napi-rs addon, the first native deployment (Q4); prebuilds as optional dependencies.
@rftk/sdr-core          receive-only radio interface (section 11) and sample-format metadata; no DSP, no USB.
@rftk/sdr-rtlsdr-webusb, @rftk/sdr-hackrf-webusb     browser adapters (WebUSB).
@rftk/sdr-rtlsdr-node, @rftk/sdr-hackrf-node         Node adapters (libusb via rusb, or librtlsdr/libhackrf FFI).
crates/rftk-dsp         Rust kernels (this directory's `rust/` skeleton moves here after part 2).
```

Rules: the math library never imports DSP or SDR packages; DSP never imports SDR packages (it takes `ArrayBufferView`s);
adapters never contain math beyond sample-format metadata. Names are placeholders. Decided (Q1): separate packages in one monorepo, so
the analytical toolkit installs with no WASM, USB or native code. This study keeps all code in
`research/dsp-engine/` until the monorepo is created.

## 4. Kernel definitions (shared by TS, Rust and the SciPy reference)

All complex arrays are interleaved `[re0, im0, re1, im1, ...]`. N is a sample count (complex samples), not floats.

| Kernel | Definition | Authoritative source (Oppenheim and Schafer, Discrete-Time Signal Processing, 3rd ed.) | SciPy/NumPy reference |
|---|---|---|---|
| Complex FFT | X[k] = sum_{n=0}^{N-1} x[n] exp(-j 2 pi k n / N), unnormalised | DFT pair, Sec. 8.1 to 8.2, eq. 8.11 and 8.12 (unconfirmed) | `scipy.fft.fft`, cross-checked against `numpy.fft.fft` |
| FIR filter | y[n] = sum_{k=0}^{M} b[k] x[n-k], zero initial state, real taps | difference equation, Sec. 2.3 eq. 2.49 and Sec. 5.2 (unconfirmed) | `scipy.signal.lfilter(b,[1],x)`, cross-checked against `numpy.convolve` |
| Decimation | y[m] = (h * x)[mM], first output at input index 0 | Sec. 4.6 (down-sampling) and Sec. 4.7 (polyphase) (unconfirmed) | `lfilter(h,[1],x)[::M]`, cross-checked against `scipy.signal.upfirdn(h,x,1,M)` |
| NCO mix | y[n] = x[n] exp(j 2 pi f n), f in cycles/sample, phase exact (rational arithmetic in the reference) | modulation (frequency shift) property of the DTFT, Sec. 2.9 (unconfirmed) | NumPy with exact integer phase |
| IQ convert, cu8 (RTL-SDR) | f = (b - 127.5) / 127.5, b in 0..255 | not a textbook definition: a convention (RTL2832U unsigned 8-bit, DC at 127.5); documented here | NumPy |
| IQ convert, cs8 (HackRF) | f = b / 128, b in -128..127 (Q6; the earlier `/127` is retired) | convention (libhackrf int8 I/Q) | NumPy |
| IQ convert, cs16 | f = v / 32768, v in -32768..32767 (Q6; the earlier `/32767` is retired) | convention (signed 16-bit I/Q, as in SigMF `ci16_le`) | NumPy |
| Power spectrum | P[k] = mean over frames of \|FFT(w x)[k]\|^2 / (sum w)^2, periodic Hann w, dB = 10 log10(max(P, 1e-30)), bins in FFT order | periodogram and Welch averaging, Sec. 10.6 (unconfirmed) | `scipy.signal.welch(scaling='spectrum', detrend=False, noverlap=0, return_onesided=False)`, cross-checked against a NumPy periodogram |

The decimator in the harness is a direct-form FIR that only computes the retained outputs. That is arithmetically
the same as the polyphase decomposition (same products, same sums per output) and does the same work; a true
commutator polyphase structure is not needed until measurement says it matters. Name it "decimating FIR" in
results to avoid claiming something it is not.

Resolved ambiguities, because they decide whether two backends agree: FFT is unnormalised forward; FIR and
decimator start from zero state and the decimator emits output 0 at input index 0; the NCO phase is x[n] with n counted
from stream start and carried across blocks; Hann is the periodic form (`get_window('hann')` default).

## 5. API boundary

TypeScript is the product surface. The backend is chosen at runtime and is invisible to callers.

```ts
/** Interleaved complex samples. Length is 2 * count. */
export type ComplexF32 = Float32Array;
export type ComplexF64 = Float64Array;
export type RawIq = Uint8Array | Int8Array | Int16Array; // wire format from the radio

export type SampleFormat = 'u8-offset-binary' | 's8' | 's16le';
export interface Block<T extends ArrayBufferView> {
  data: T;                 // may be a view into backend memory; valid until release() or the next call that says so
  count: number;           // complex samples
  sampleRateHz: number;
  centerFrequencyHz: number;
  firstSampleIndex: bigint; // monotonically increasing; gaps imply dropped samples
  release?(): void;         // returns pooled memory; absent for caller-owned buffers
}

export interface DspBackendInfo {
  id: 'ts' | 'wasm' | 'wasm-simd' | 'native';
  simd: boolean; threads: boolean; sharedMemory: boolean;
}
export interface Fft { readonly size: number; forward(data: ComplexF32): void } // in place
export interface FirDecimator {
  readonly decimation: number;
  reset(): void;
  /** Writes into dst, returns complex samples written. Never allocates. */
  process(src: ComplexF32, countIn: number, dst: ComplexF32): number;
}
export interface Nco { reset(): void; mix(src: ComplexF32, count: number, dst: ComplexF32): void }
export interface SpectrumAverager {
  accumulate(src: ComplexF32, count: number): void;
  readDb(dst: Float64Array): void; // also resets
}
export interface DspEngine {
  readonly info: DspBackendInfo;
  convertIq(format: SampleFormat, src: RawIq, dst: ComplexF32, countComplex: number): void;
  createFft(size: number): Fft;
  createFir(taps: Float64Array, decimation?: number): FirDecimator;
  createNco(freqCyclesPerSample: number): Nco;
  createSpectrum(fftSize: number): SpectrumAverager;
  /** Memory the caller should fill/read to avoid copies on WASM backends; plain typed arrays on 'ts'. */
  allocComplex(count: number): ComplexF32;
  allocRaw(format: SampleFormat, count: number): RawIq;
}
export function createEngine(opts?: { prefer?: DspBackendInfo['id'][]; threads?: boolean }): Promise<DspEngine>;

/** Streaming: a pull-free push pipeline over blocks, with explicit backpressure. */
export interface BlockSource { start(cb: (b: Block<RawIq>) => void): Promise<void>; stop(): Promise<void> }
export interface StreamStats { dropped: bigint; maxQueueBlocks: number; lateBlocks: number }
```

Design choices: all state lives in objects created from the engine (no module globals); nothing allocates after
creation; `process` returns counts instead of subarrays so there is no per-call view creation (measured at 20 to 30 ns
per `new Float32Array(memory.buffer, off, len)`; cheap but not free in a 10 kHz loop); sizes are validated in TS
before crossing into WASM, so Rust can use unchecked access safely.

## 6. Memory model and zero-copy options

Measured (this machine, `results/ts-baseline.md`): copying a 1 to 8 MB float32 block into and out of
`WebAssembly.Memory` costs 0.03 ms (1 MiB, L2 resident) to 0.42 ms (8 MiB) round trip, 40 to 65 GB/s. Against a block
period of 52 to 65 ms that is under 1 percent. **Copy overhead is small for large blocks, so the boundary cost that matters is per-call overhead at small block
sizes and allocation, not bandwidth.** Part 2 confirmed it with real wasm calls (`results/comparison.md` section 4): a raw export call costs 0.24 to 4.2 ns, a wasm-bindgen call 2.2 to 4.1 ns, copying a block into wasm memory 17 microseconds per MiB (SharedArrayBuffer source 1.2 to 1.4 times that), and slice arguments through wasm-bindgen cost 2 to 3 times the pointer form.

Options

1. **Copy (baseline):** `memoryView.set(src)` in, `dst.set(view)` out. Simple, safe, costs two passes.
2. **In-place views over wasm memory:** the adapter writes USB bytes straight into a `Uint8Array` view of wasm linear memory
   (`engine.allocRaw`), kernels run in place, results are read through views. No copy. Rules: any `memory.grow`
   detaches every view (measured: old view length becomes 0), so memory is sized once at startup (fixed `maximum`)
   and views are re-derived after any growth; allocate from a pool, never in the hot path.
3. **SharedArrayBuffer memory:** `new WebAssembly.Memory({shared:true, initial, maximum})` is a SAB, so a USB reader worker, a
   DSP worker and the UI thread can share ring buffers with `Atomics`. Requires cross-origin isolation in browsers
   (COOP `same-origin`, COEP `require-corp`) and shared memory requires a `maximum`; wasm built with the `atomics`
   and `bulk-memory` features needs nightly Rust `build-std` (unconfirmed, check in part 2).
4. **Transferable ArrayBuffers** between workers: zero-copy and no isolation requirement, one owner at a time;
   good fit for block-granular handoff (WebUSB buffers are already ArrayBuffers) when SAB is unavailable.
5. **Ring buffer in wasm memory:** producer writes, consumer reads, lengths published via `Atomics` (SAB) or via a
   plain counter (single thread). Handles USB bursts without per-block allocation.

TS typed-array views over `WebAssembly.Memory` run as fast as views over a normal buffer (measured NCO 536 MS/s on
both), so TS kernels can operate on wasm memory directly; this is what makes a mixed pipeline (some kernels in TS,
some in WASM) copy-free.

Allocation behaviour. Measured in TS: kernels with preallocated outputs show no `arrayBuffers` growth and no GC events in the
timed loops (table in `ts-baseline.md`); the 60 s streaming runs recorded 0 GC events at all three rates and a heap
change under 2.3 MiB. Rust needs no GC; WASM allocations come from its own allocator and must be pooled. In part 2 the wasm builds
showed zero wasm memory growth over a 10-minute run; native has no GC.

## 7. SIMD availability

All items **unconfirmed** unless noted; verify against caniuse/MDN/V8 notes in part 2.

- WebAssembly fixed-width 128-bit SIMD: enabled by default in Chrome 91+, Edge 91+, Firefox 89+, Safari 16.4+,
  and Node 16.4+ (V8 9.1). Feature detection: `WebAssembly.validate()` of a tiny module containing a v128 op; this
  decides which binary to load. Node 24 (V8 13.6, this machine) runs it without flags.
- Relaxed SIMD (fused multiply-add and friends): later and less uniform (Chrome 114+, Firefox newer, Safari not
  confirmed). It would help FIR and FFT but results may differ across engines (non-deterministic NaN/rounding
  choices). Treat as optional; do not use if bit-for-bit reproducibility across browsers matters.
- 128-bit lanes only: 4 x f32. Native Rust can use AVX2 (8 x f32) or AVX-512 via `target-cpu`, so native has up to a
  2 to 4 times lane advantage over WASM SIMD on top of any codegen gap. The benchmark will say how much of this shows up.
- V8 auto-vectorisation of the TS loops: none observed or expected; JS float32 arithmetic is double precision then
  `fround`. The TS numbers are therefore scalar.
- WASM threads (SAB + atomics): needs cross-origin isolation in browsers (COOP/COEP); Node has it unconditionally.

## 8. Hardware access paths

Sample rates map to devices: **2.4 MS/s is the RTL-SDR stable ceiling** (about 3.2 MS/s with dropped samples, unconfirmed);
**8 and 20 MS/s are HackRF One** (1 to 20 MS/s, 8-bit I/Q, unconfirmed on specifics). 20 MS/s is 40 MB/s of USB bulk
data, which is close to what USB 2.0 high-speed delivers in practice; it needs several transfers in flight.

| Path | Mechanism | Driver on Windows | Notes |
|---|---|---|---|
| Browser | WebUSB (`navigator.usb.requestDevice`, `claimInterface`, `transferIn`) | WinUSB must own the device. RTL-SDR ships bound to a DVB-T driver, so Zadig (replace with WinUSB) is needed; HackRF One reportedly carries WinUSB descriptors and binds automatically (unconfirmed). | Chromium family only (Chrome, Edge, Brave); not Firefox or Safari. Secure context and a user gesture for the permission prompt. Linux needs a udev rule; Android works with Chrome. Keep 4 to 8 `transferIn` requests outstanding or 20 MS/s will not be reached. Per-transfer overhead of WebUSB at 40 MB/s is a risk to measure (needs hardware, not available in part 1). |
| Node, libusb | `rusb` (Rust) or `usb`/`node-usb` (libusb) | WinUSB via Zadig, same as above | Fewer sandbox limits; async transfers with many in flight. |
| Node or native, vendor libs | `librtlsdr`, `libhackrf` (C) via FFI/napi-rs/bindgen; `soapysdr` as a uniform layer | Same WinUSB/Zadig requirement, DLLs must ship or be installed | Mature tuner and gain code (R820T register setup) that should not be rewritten; license of each library to be checked against AGPL packaging (unconfirmed). |
| Standalone process | `rtl_tcp` (RTL-SDR) over TCP, or a custom native bridge | n/a for the client | Gives browser/Node a socket stream with no USB at all, at the cost of a second process; a useful fallback and a test source. |

Existing browser ports of RTL-SDR over WebUSB exist (unconfirmed names); reuse versus rewrite is a part 2 decision.
Hardware testing is out of scope for part 1: no radio was attached.

## 9. Receive-only constraints

- The adapter interface exposes only: enumerate, open, tune, set sample rate, set gain/AGC/bias-tee decisions that apply to receive,
  start RX, stop RX, close. There is no transmit method, no TX type, no TX buffer and no way to pass raw control transfers from callers.
- HackRF TX is a distinct mode switch (`HACKRF_VENDOR_REQUEST_SET_TRANSCEIVER_MODE` to TX, unconfirmed name);
  the adapter must never send it. Enforce with a typed allow-list of vendor requests inside the adapter, and a test
  that records all control transfers on a mock device and fails on anything off the list.
- Antenna port power and bias-tee are electrical outputs, not transmission; they stay off by default and require an explicit option.
- Regulatory content is out of scope for the library; the README for the adapters states that the package is receive-only.

## 10. Fixture format (RFXF v1)

Binary, little-endian, 8-byte aligned throughout. Written by `bench/fixture.ts`, read by `reference/reference.py`,
to be read by `rust/src/fixture.rs`.

```
offset 0   : "RFXF" (4 bytes ASCII)
offset 4   : u32 version = 1
offset 8   : u32 entryCount
offset 12  : u32 reserved = 0
offset 16  : entries, each:
    u32 nameLen
    u32 dtype      0=u8 1=i8 2=i16 3=u32 4=f32 5=f64
    u64 count      number of elements of dtype (a complex array of N samples has count 2N)
    name bytes (UTF-8, nameLen), zero padded to a multiple of 8
    data bytes (count * sizeof(dtype)), zero padded to a multiple of 8
```

Inputs file `inputs.rfxf` (names): `params` (f64: seed, NCO cycles/sample, decimation M, spectrum N), `fft4096_in`,
`fft65536_in` (f64 interleaved), `iq_u8_in`, `iq_i8_in`, `fir_taps` (63, f64), `fir_in` (65536 complex f32),
`dec_taps` (16 M taps, f64), `dec_in` (262144 complex), `nco_in` (1048576 complex), `spec_in` (16 frames of 4096).
Expected file `expected.rfxf`: `fft4096_out`, `fft65536_out`, `iq_u8_out`, `iq_i8_out`, `fir_out`, `dec_out`,
`nco_out`, `spec_lin`, `spec_db`, all f64.

Deterministic generator: xoshiro128** (Blackman and Vigna) seeded through splitmix32 from seed 20261214;
signal = three complex tones at 0.0123, -0.1337 and 0.2501 cycles/sample (amplitudes 0.3, 0.2, 0.1) plus
Gaussian noise (sigma 0.05 per component, Box-Muller). Taps: Hamming-windowed sinc, unity DC gain. Quantisation:
u8 = round(127.5 + 127.5 x) clipped, i8 = round(127 x) clipped. This RFXF benchmark generator was not changed by the Q6 decision (it is benchmark code, not conformance; the bench kernels and the Rust `conv.rs` already decode `/128`), so its i8 files carry a 0.068 dB level offset against the conformance fixtures, which use `/128`; align it in the next benchmark package. Regenerate with:

```
node --import tsx research/dsp-engine/bench/gen-fixtures.ts <dir>
python -I research/dsp-engine/reference/reference.py <dir>/inputs.rfxf <dir>/expected.rfxf
```

The fixtures are not committed (about 18 MB); the seed makes them reproducible. Floating-point caveat: tone phases
use `Math.cos/sin`, whose last-bit results may differ between JS engines, so a fixture regenerated elsewhere can differ
by an ulp; part 2 should commit the SHA-256 of `inputs.rfxf` produced on this machine and compare Rust against the file, not the generator.

## 11. Benchmark methodology

Harness: `bench/bench.ts` (run with `node --expose-gc --import tsx`). Backends register in `bench/backend.ts`; wasm and
native are stubs that report unavailable, so the report tables gain columns when part 2 fills them.

- Blocks: 131072, 524288 and 1048576 complex samples for 2.4, 8 and 20 MS/s (about 52 to 65 ms of signal each).
  Same input data for every backend.
- Throughput: complex MS/s over at least 1.5 s and 20 calls after a JIT warm-up. Real-time factor = throughput / rate.
  Hot-cache note: the same block is reused, so these are best-case figures for memory-bound kernels.
- Latency: per-call wall time, p50/p90/p99/max (ms) per block.
- Allocations: `process.memoryUsage()` heap/arrayBuffers/external deltas around the timed loop after `gc()`, plus a count of GC events from a
  `PerformanceObserver('gc')`.
- Accuracy: `bench/accuracy.ts` against `expected.rfxf`. Reports max abs, max abs relative to the peak, 2-norm relative, and max dB for power.
- Boundary: `bench/boundary.ts` measures copy in/out, view creation, grow detachment, and TS kernels over wasm memory; stubbed hooks (`WasmBoundaryHooks`) for call overhead and kernels. Part 2 adds
  (a) copy, (b) in-place, (c) SAB with worker.
- Sustained streaming: `bench/stream.ts`, 60 s per rate, blocks paced to arrive at the sample rate, chain =
  u8 to f32, NCO, decimating FIR (decimation 8, 32, 64 with 16 taps per output), 4096-point averaged dB spectrum.
  Reports processing time mean/p99/p99.9/max/stdev, real-time factor, late blocks (finished more than one block period after the block completed), maximum backlog, timer jitter, GC events.
  Part 2 reruns the same chain per backend.

Limits: one machine (i9-13900K, Windows 11, Node 24); one thread; the browser run is in part 2 (Brave worker; it was faster than Node); no CPU affinity or priority control; Windows timer granularity (about 15.6 ms, suspected cause) makes the
paced timer's wake-up jitter reported as 14 to 16 ms, which is a property of `setTimeout` here, not of the kernels.

## 12. Results so far (TypeScript only, Measured)

Details and raw data: `results/ts-baseline.md`, `results/ts-baseline.json`. Single thread, complex MS/s, hot cache.

| Kernel | MS/s (2.4 / 8 / 20 block) | Sustains 20 MS/s alone? |
|---|---|---|
| IQ u8 to f32 (LUT) | 298 / 307 / 305 | yes (15x) |
| IQ i8 to f32 | 188 / 192 / 194 | yes (10x) |
| NCO recurrence | 418 / 382 / 437 | yes (22x) |
| NCO exact sin/cos | 34 / 33 / 34 | yes (1.7x) |
| FIR 63 taps, no decimation | 8.6 / 9.2 / 10.3 | **no (0.5x)**, marginal at 8 MS/s |
| Decimating FIR M=8, 128 taps | 38 / 33 / 40 | yes (2x) |
| FFT 4096 f32 | 31 / 31 / 40 | yes (2x) |
| FFT 4096 f64 | 21 / 21 / 22 | barely (1.1x) |
| Window + FFT + |X|^2 + dB, 4096 | 19 / 21 / 32 | yes (1.6x) |
| Chain (paced 60 s) | RTF 0.089 / 0.272 / 0.639 | **no at 20 MS/s: 59 of 1144 blocks finished late (max 57 ms vs 52 ms period)** |

Reading: TS is fast enough for conversion and mixing, comfortable at 2.4 MS/s for everything, and holds 8 MS/s for the whole
chain. At 20 MS/s the full-rate FIR is the failure (0.5x alone) and the chain has a 0.64 mean load with tail spikes
that miss deadlines under a one-block buffer; a deeper queue or a second thread would absorb them, which is exactly
what the WASM/SIMD/threads rows must beat. These per-kernel figures also leave no headroom for the browser's
own work on the same thread.

Accuracy (float64 SciPy/NumPy reference): float64 FFT agrees to 6e-16 relative to the peak; float32 FFT to 1e-7 relative
(N=65536: 2e-3 absolute on a peak of 2e4, which is float32 precision, not an algorithm error); FIR, decimation, NCO
and IQ outputs to 4e-8 relative to the peak (float32 output rounding); spectrum within 9e-6 dB. Float32 FFT error
grows with N; whether that matters for spectrum display (it does not) versus measurement (it might) is a validation-scope
decision. See `ts-baseline.md` for the full table.

## 13. Validation plan

Same rules as rftk: authoritative reference plus independent SciPy, error recorded, nothing Verified on agreement with a consumer.

1. **Matrix rows** (when and if code is promoted into `src/`; none now): one row per exported kernel (`fft`, `firFilter`, `firDecimate`,
   `ncoMix`, `iqFromU8`, `iqFromI8`, `powerSpectrumDb`) per backend-independent behaviour, with `mathematicalDomain` (any N power of two, any taps)
   and `testedDomain` (sizes and rates in the fixtures) kept separate.
2. **Authoritative sources:** Oppenheim and Schafer (equations in section 4 are unconfirmed until the book is checked; a page-level check
   is the first part 2 chore that does not need Rust); for the FFT algorithm, Cooley and Tukey 1965 as history only, with the DFT definition
   as the checkable claim; IQ conventions are device conventions and cite librtlsdr and libhackrf behaviour, not mathematics.
3. **SciPy fixtures:** pinned SciPy 1.15.1 / NumPy 2.2.6, script `reference/reference.py`, outputs float64, with in-script cross-checks
   (scipy vs numpy, `lfilter` vs `convolve`, `lfilter[::M]` vs `upfirdn`, `welch` vs NumPy periodogram).
4. **Properties** (fast-check, as in rftk): Parseval, linearity, shift theorem, FFT of an impulse, FIR of an impulse equals the taps, NCO
   at f=0 is identity, mix by f then -f is identity, streaming in arbitrary block splits equals one shot (the accuracy script already
   checks this for FIR: `fir-f32 chunked==oneshot`), IQ extremes map to the documented endpoints.
5. **Error budgets:** declared per kernel and precision, e.g. float32 FFT relative-to-peak under 2e-7 at N up to 65536; each backend
   must meet the budget on the same fixtures. Different backends are compared with the reference, not with each other.
6. **Cross-backend:** Rust/WASM/native outputs scored with the same `accuracy.ts` logic on `expected.rfxf`.

## 14. Risks and decision criteria

Risks

| Risk | Note |
|---|---|
| WASM gain is smaller than expected | V8 JIT for typed arrays is good; the gain may be only 1.5 to 3x for SIMD-friendly kernels and near zero for conversion. Answered by the benchmark. |
| Boundary overhead at small blocks | Many small calls could cost more than the kernel; measure per-call cost at 1 to 4 k samples. |
| WebUSB throughput at 20 MS/s | Cannot be tested without a HackRF; may cap the browser at lower rates regardless of DSP speed. |
| Driver friction on Windows | Zadig step is a user-hostile install for RTL-SDR; document, or support only via a native/`rtl_tcp` path. |
| Cross-origin isolation requirement | SAB and threads need COOP/COEP headers; Cloudflare Workers-hosted sites can set them, but embedded third-party content may break. |
| Toolchain and CI burden | Rust adds a second toolchain, pinned `wasm-bindgen-cli`, per-platform artifacts. rftk currently has no CI by choice (local gates). |
| Numerical divergence | float32 FFT error grows with N; SIMD or FMA changes rounding; relaxed SIMD can differ across engines. |
| Licence | AGPL package plus linked C driver libraries need a licence check before bundling. |

Decision criteria (each benchmark answer maps to a decision)

1. Per kernel and rate, does pure TS sustain the rate with at least 2x headroom (RTF >= 2) on this machine? If TS already meets that for the
   target chain at 2.4 and 8 MS/s, Rust is justified only for 20 MS/s or for lower power/CPU use.
2. Does Rust to WASM (scalar, then SIMD) beat optimized TS by at least 2x on FIR, FFT and spectrum, and by how much on conversion/NCO? Below 1.5x, do not add a Rust build for that kernel.
3. Does the full chain at 20 MS/s run with RTF under 0.5 and zero late blocks over 60 s in WASM SIMD on one thread? If not, is it fixed by workers (E) or only by native (D)?
4. Is boundary overhead (copy and per-call) under 5 percent of block processing time at the chosen block size? If not, pick in-place views and bigger blocks.
5. Does native Rust beat WASM SIMD by more than 2x on the same kernels (AVX2 vs 128-bit)? If yes and a Node-only product exists, keep D; else drop it.
6. Do all backends meet the error budgets of section 13 on the shared fixtures? A faster backend that misses the budget is not a candidate.
7. p99 and p99.9 block latency and GC-event count in the 60 s runs: is jitter small enough that a one-block buffer is safe?

Part 2 results (full tables: `results/comparison.md`, raw JSON `results/raw/`; one machine, Brave headless, a concurrent session
on the machine during the Node and native runs):

- **Rust to WASM scalar.** Chain RTF 0.03 / 0.09 / 0.22 at 2.4 / 8 / 20 MS/s in Brave, about 2 times faster than TS; 4 channels
  at 20 MS/s keeps up (0.84), 8 channels does not (1.65, 76M lost). Accuracy equals native and SIMD (same source).
- **WASM SIMD.** Chain RTF 0.02 / 0.07 / 0.15, `full` 0.09 and `wf_chan` 0.23 at 20 MS/s; 4 channels 0.63; 8 channels 1.15 (24M lost).
  FFT 4096 f32 is 12.6 microseconds (scalar 27.3, TS 88 to 91). 10-minute `wf_chan` run at 20 MS/s: RTF 0.252, 0 lost, p99 24 ms.
- **Native Rust.** Chain RTF 0.015 / 0.043 / 0.107; `wf_chan` 0.252 and 8 channels 0.84 at 20 MS/s; 0 lost in every cell; 10-minute run
  at 20 MS/s: RTF 0.277, p99 26 ms, 0 lost. An AVX2 `target-cpu=native` build was no faster. No napi-rs addon was built, so its overhead is not measured.
- **Browser (Brave).** All TS, scalar and SIMD runs used module Workers with COOP/COEP and `crossOriginIsolated` true; the buffer and
  queue sweep lost no samples for WASM at any size; 20 MS/s TS `wf_chan` is at RTF 0.94 and above 1 with queue pressure.
- **Worker plus SharedArrayBuffer pipeline.** This is the measured architecture; the slot copy into wasm memory is inside every wasm number.
  Wasm memory cannot be the SAB without a shared-memory build (not attempted).
- **Hardware.** Not run. `HARDWARE-TEST-PLAN.md` is a plan only (receive-only RTL-SDR and HackRF One, no transmit code path, drivers deferred).

Production-prep measurements (2026-12-14, `results/comparison.md` section 8; machine about 50 percent loaded by other sessions, not idle):

- **FFT.** rustfft 6.4.1 supports wasm simd128 (`wasm_simd` plus `+simd128`) and is faster than the hand FFT in every power-of-two band on native (9 to 10 times f32), wasm scalar and wasm SIMD (1.4 to 3 times), with arbitrary lengths; costs about +600 KiB of wasm and 1.6 times the f64 plan memory. Recommended single backend.
- **Latency.** Block size sweep and p50, p99, max for TS, WASM SIMD (Brave) and native at 2.4, 8 and 20 MS/s are in section 8.4; 65536 samples is the smallest block that held zero loss on every non-TS path at 20 MS/s on this machine.
- **Regression harness.** `bench/perf.mjs`, baseline `baselines/quick.json`; the noise band is derived from 5 repeats (14 to 15 percent median cell range, 22 to 42 percent worst cell, loaded machine) and must be re-derived on an idle machine.
- **Experimental configurations.** 4 browser channels and 8 native channels at 20 MS/s are **experimental**: they do not meet the headroom requirement of decision criterion 3 (RTF under 0.5, zero late blocks, one thread; browser `ch4` is 0.63 to 0.95, native `ch8` 0.84) and must not be advertised as supported until they pass it, or move to workers, on an idle machine.
- **Window reference.** Harris 1978 computed independently: periodic Hann -31.4673 dB, 4-term Blackman-Harris -92.0097 dB; Table I prints -32 and -92 (section 8.6).

## 15. Open decisions

1. (Done earlier) Approve the Rust toolchain install (`RUST-SETUP.md`: rustup stable, wasm32 target, wasm-bindgen-cli or wasm-pack, optional binaryen; about 2 to 3 GB; where to put `RUSTUP_HOME`).
2. Packaging: RESOLVED (Q1), separate packages in one monorepo.
3. Float32 FFT error growth: RESOLVED (Q9), display spectra stay f32, spectral accumulation and measurement estimators use f64, and `fir` offers a high-precision f64-accumulate mode (`API.md` section 4.1).
4. 20 MS/s in the browser: RESOLVED (Q10), single channel on `wasm-simd` is supported; 4 browser and 8 native channels at 20 MS/s are experimental (`API.md` section 8.3); `ts` does not keep up at 20 MS/s.
5. Whether to check Oppenheim and Schafer citations now (needs the book) or at the validation stage.
6. Whether any hardware testing is wanted, and permission to install WinUSB drivers (Zadig) on a test machine.
