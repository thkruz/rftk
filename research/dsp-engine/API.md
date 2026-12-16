# rftk DSP engine: production API (revision 2, decisions applied)

Status: REVISION 2. Ted's decisions Q1 to Q10 (2026-12-14) are applied throughout and recorded in section 10. Design
only; no package is implemented. Inputs: `DESIGN.md` and `results/comparison.md` (branch `research/dsp-engine-feasibility`),
the reference fixtures and `check.py` (merged into this branch, `research/dsp-engine/reference/fixtures/`, generator 1.1.0), the SigMF
specification v1.2.6 (section 2.3), and the current `src/` of rftk (read only).

Approved and taken as fixed: one Rust core for native, WASM scalar and WASM SIMD; TypeScript is the public API, the
reference implementation and the fallback; a dedicated Web Worker with preallocated buffers; shared memory (a SharedArrayBuffer
(SAB) ring) as the primary transport, with transferable buffers as a supported fallback whose performance claims are conditional on
measurement; f32 default processing with f64 for oscillator phase, spectral accumulation and measurement estimators; separate analytical,
DSP and hardware packages in one monorepo; a fixed set of conformance-tested blocks in v1; a native Node addon (napi-rs) first;
rustfft 6.4.1 on every Rust target (confirmed by the 2026-12-14 comparison, `results/comparison.md` section 9; timings were taken on a loaded machine, the speed margin is 1.2 to 13 times); four browser receivers and eight native receivers at
20 MS/s are experimental (section 8.3).

The requirement everything below serves: **one pipeline, unchanged, consumes synthetic, recorded and live IQ.** The
DSP code sees a typed stream of sample frames with a clock and discontinuity events. It never sees a file, a USB handle or a
generator. Four rules that run through the whole document:

1. **A discontinuity is never hidden.** Every stateful block resets on any discontinuity; no missing measurement is silently zero-filled;
   an output that is not phase-coherent says so in a flag (sections 2.4, 4).
2. **Power is dBFS until calibrated.** A dBm figure exists only with calibration provenance attached (section 4.3).
3. **A graph is a reproducible document.** Version, block parameters, seeds and backend are recorded (section 3.2).
4. **Nothing is Stable without a matrix row, a fixture family and mutation testing** (sections 7.4 and 9).

What exists today in `src/`: only scalar analytical functions (`instruments/spectrum-analyzer.ts`, `oscillator/phase-noise.ts`,
`mixers/frequency-plan.ts`, `filters/butterworth.ts`, `modem/*`, `link/*`). There is no streaming code, no typed-array
kernel and no state, so this proposal adds a new layer and changes nothing there.

## 1. Package boundaries and dependency direction

```
                     rftk (analytical)                      no dependency on anything below
                           ^ (test-only edge from conformance)
 @rftk/dsp-types  <---  @rftk/dsp  <---  @rftk/dsp-wasm      backends implement DspBackend
        ^                    ^      <---  @rftk/dsp-native
        |                    |
        +-- @rftk/iq-sources |                              synthetic, file, SigMF, in-memory; no hardware
        +-- @rftk/sdr-core <-+ (types only)                  receive-only device contract
              ^
              +-- @rftk/sdr-rtlsdr-webusb, -hackrf-webusb, -rtlsdr-node, -hackrf-node
 @rftk/dsp-conformance  (leaf, dev only)                     fixtures, check.py bridge, perf harness
 crates/rftk-dsp                                             Rust core, built into dsp-wasm and dsp-native
```

| Package | Contains | May import | Must not import |
|---|---|---|---|
| `rftk` (existing) | Analytical, validated RF math: link budget, propagation, noise, mixer frequency plans, detector statistics. Scalar, stateless, f64. | nothing outside itself | any `@rftk/dsp*`, `@rftk/sdr*`, `@rftk/iq-sources`; no `Worker`, `WebAssembly`, `navigator`, `fs` |
| `@rftk/dsp-types` | Interfaces and constants only (sections 2 to 8), including `CalibrationInfo` and the graph-document schema. Zero runtime code except constants and error classes. | nothing | everything |
| `@rftk/dsp` | Graph compiler and executor, pure-TS kernels (reference and fallback), backend registry and detection, Worker host, ring and transfer transports. | `@rftk/dsp-types` | `rftk`, any `@rftk/sdr*`, `@rftk/iq-sources`, `@rftk/dsp-wasm`, `@rftk/dsp-native` statically |
| `@rftk/dsp-wasm` | `.wasm` artifacts (scalar, simd128), loader, ABI version check. Registers a backend. | `@rftk/dsp-types` | `@rftk/dsp` runtime (it receives the registry through `register(registry)`) |
| `@rftk/dsp-native` | Optional napi-rs addon with per-platform prebuilds, same registration shape. | `@rftk/dsp-types` | as `dsp-wasm` |
| `@rftk/iq-sources` | `SyntheticSource`, `FileSource` (raw cf32, cs16, cs8, cu8), `SigmfSource` (SigMF v1 reader, section 2.3), `MemorySource`, `RingSource`. | `@rftk/dsp-types` | `@rftk/dsp`, hardware packages |
| `@rftk/sdr-core` | Receive-only `SdrDevice` contract, tuner and gain option types, `DeviceSource` adapter that makes a device an `IqSource`. | `@rftk/dsp-types` | `@rftk/dsp`, any math beyond sample-format metadata |
| `@rftk/sdr-*` | One adapter per device and transport (WebUSB or Node libusb). Receive-only, vendor-request allow-list. | `@rftk/sdr-core`, `@rftk/dsp-types` | `@rftk/dsp`, `rftk` |
| `@rftk/dsp-conformance` | Fixture runner, result-JSON writer for `check.py`, kernel error-budget tests, perf regression. | everything, plus `rftk` for cross-checks | nothing may import it |

Rules, each checkable with a dependency-cruiser style lint:

1. The analytical toolkit has no hardware and no DSP dependency, and ships unchanged if every other package is deleted.
2. `@rftk/dsp` and sources meet only in `@rftk/dsp-types`. Composition happens in the application (section 2.5), which is
   the only place that imports both a source package and `@rftk/dsp`.
3. Physical calibration (dBFS to dBm, antenna factors, gain tables) is derived by the application using `rftk`. DSP reports
   dBFS and Hz by default, and carries a `CalibrationInfo` (section 4.3) that the application supplies; it applies a single
   offset only when that info is `calibrated` and the stream state is inside its validity region. The conformance package may import `rftk` to cross-check, for example the log-detector bias constants
   in `instruments/spectrum-analyzer.ts`, against what the DSP spectrum averager measures on white noise.
4. Decision Q1: these are **separate npm packages in one monorepo** (workspace root `rftk-workspace`, one lockfile, one release train, one `apiLevel`).
   Subpath exports of one package cannot express the dependency firewall that keeps the analytical toolkit free of WASM, USB code and native prebuilds.

## 2. IQ source abstraction

### 2.1 Stream description and frames

```ts
// @rftk/dsp-types
export type IqFormat = 'cf32' | 'cs16' | 'cs8' | 'cu8';          // wire formats; the pipeline converts to f32
export type Hz = number;                                           // f64 always; never f32 for frequencies

export interface IqStreamInfo {
  readonly format: IqFormat;
  readonly sampleRateHz: Hz;               // f64
  /** RF frequency at DC of the baseband. null when unknown (recorded file without metadata). Never 0 as a stand-in. */
  readonly centerFrequencyHz: Hz | null;
  readonly centerFrequencyKnown: boolean; // invariant: centerFrequencyKnown === (centerFrequencyHz !== null)
  readonly originNs?: bigint;              // wall-clock (UTC, ns) of sample index 0, if known
  readonly label?: string;                 // provenance for logs only; never read by the DSP
  readonly calibration: CalibrationInfo;   // section 4.3; { state: 'uncalibrated' } when nothing is known
  readonly hardware?: HardwareSettings;    // gain and tuner settings in effect, when the source knows them
  readonly capabilities: {
    readonly live: boolean;                // paced by real time; can overrun
    readonly seekable: boolean;
    readonly retunable: boolean;
    readonly finite: boolean;
    /** The source can state exact loss counts. false for sources whose losses are inferred (most USB paths). */
    readonly exactLossCounts: boolean;
  };
}
export type HardwareSettings = Readonly<Record<string, number | string | boolean>>;   // e.g. { lnaDb: 16, vgaDb: 20, ampOn: false }

export interface IqFrame {
  readonly data: Float32Array | Int16Array | Int8Array | Uint8Array;  // matches format; interleaved I,Q
  readonly count: number;                  // complex samples (data.length / 2)
  /**
   * Stream sample index of the first sample. After a known loss it includes the lost count. After an unknown loss it
   * continues the previous index (the count is unknown), and the frame carries an unknown-loss event; the index is then
   * not an absolute time base until the next 'seek' or 'resync' event.
   */
  readonly startSample: bigint;
  /** Optional host arrival time of the first sample, monotonic ns. Informational; the sample index is the clock. */
  readonly arrivalNs?: bigint;
  /** Everything that happened immediately before this frame, in the order it happened. Several may share one boundary. */
  readonly events?: readonly StreamEvent[];
  release?(): void;                        // return pooled memory; absent for caller-owned data
}

/** Applied in array order at one frame boundary. Example: [loss(unknown), retune, gain-change] is one boundary with three events. */
export type StreamEvent =
  | { kind: 'loss'; count: 'known'; lostSamples: bigint; cause: 'overrun' | 'usb-drop' | 'file-gap' | 'ring-overflow' }
  | { kind: 'loss'; count: 'unknown'; minLostSamples?: bigint; cause: 'overrun' | 'usb-drop' | 'ring-overflow' | 'unknown' }
  | { kind: 'seek'; toSample: bigint; indexAuthoritative: boolean }   // authoritative: file or synthetic, index defines the signal exactly
  | { kind: 'retune'; centerFrequencyHz: Hz | null }                  // effective from this frame's first sample; null = unknown
  | { kind: 'gain-change'; hardware: HardwareSettings }               // a level discontinuity; invalidates calibration (section 4.3)
  | { kind: 'rate-change'; sampleRateHz: Hz }                         // downstream blocks must be rebuilt: ReconfigurationRequired
  | { kind: 'end' };
```

A `loss` with `count: 'known'` states how many samples are missing, exactly, and the source asserts the sample clock stayed continuous
(`startSample` of this frame minus the previous end equals `lostSamples`). Everything else about a break is unknown by definition. The
executor **infers** a `loss` with `count: 'unknown'` when a frame arrives whose `startSample` is not the previous end and no event
explains it, so a source cannot hide a gap by omitting an event.

### 2.1.1 Sample format and scaling (Q6, single definition shared with the fixtures)

| Format | Wire type | Decode to full-scale float | Range after decode | Notes |
|---|---|---|---|---|
| `cf32` | little-endian float32 I,Q | as is | not limited; 1.0 is full scale | |
| `cs16` | little-endian int16 I,Q | `v / 32768` | `[-1, 1 - 1/32768]` | asymmetric by one code |
| `cs8` | int8 I,Q | `v / 128` | `[-1, 1 - 1/128]` | asymmetric by one code; the HackRF and libhackrf convention |
| `cu8` | uint8 I,Q | `(b - 127.5) / 127.5` | `[-1, +1]` exactly | midpoint scaling: code 0 is -1, code 255 is +1, zero lies between codes 127 and 128; the RTL-SDR convention |

The signed rule is "divide by the magnitude of the most negative code", so `-1.0` is exact and `+1.0` is not representable (the positive rail is
one code short). Encoders (synthetic sources, the fixture generator) write the inverse: `rint(128 x)` clipped to `[-128, 127]`, `rint(32768 x)`
clipped to `[-32768, 32767]`, `rint(127.5 + 127.5 x)` clipped to `[0, 255]`, ties to even. The older `/127` and `/32767` mappings are retired:
they differ from `/128` by 0.068 dB at 8 bits (`20 log10(128/127)`) and misplace the rail. Every other convention that decides a number (full scale, dBFS, PSD,
window gain, ENBW) is in section 4.2. `DESIGN.md` section 4 already used `b / 128` for HackRF; the `bench/fixture.ts` generator still writes `round(127 x)`
for its benchmark-only RFXF inputs and is not a conformance fixture (section 7.2 uses the reference fixtures).

### 2.2 The source contract

```ts
export interface IqSource {
  readonly info: IqStreamInfo;
  /** Begin delivering. The source calls sink.push() and must respect sink.pressure. Resolves when started. */
  start(sink: IqSink): Promise<void>;
  stop(): Promise<void>;                   // idempotent; no push() after it resolves
  dispose(): Promise<void>;                // releases handles; implies stop
  /** Optional, only where info.capabilities allows. Rejects with UnsupportedOperation otherwise. */
  seek?(sample: bigint): Promise<void>;
  retune?(centerFrequencyHz: Hz): Promise<void>;
  setSampleRate?(hz: Hz): Promise<void>;
  readonly stats: SourceStats;
}

export interface IqSink {
  /** Never throws for flow control. Returns the accepted count; a live source treats a short accept as loss. */
  push(frame: IqFrame): PushResult;
  /** Advisory: 'ok' | 'slow' (ring above 75 percent) | 'full'. A file source pauses on 'slow'; a live source cannot. */
  readonly pressure: 'ok' | 'slow' | 'full';
  /** Resolves when the sink can take more. File and synthetic sources await it; live sources ignore it. */
  whenReady(): Promise<void>;
  fail(error: DspError): void;
}
export type PushResult = { accepted: number; droppedSamples: bigint };
export interface SourceStats { framesOut: bigint; samplesOut: bigint; samplesLost: bigint; deviceOverruns: bigint }
```

One rule keeps the pipeline source-blind: **the source owns timing and loss, the sink owns buffering and backpressure,
and the frame carries the sample index and an event list so a gap is always visible.** Nothing downstream asks "is this live?".
A short accept from `push()` is not an event by itself: the sink emits the `ring-overflow` loss on the next accepted frame (section 6.5).

### 2.3 The three kinds

| | Synthetic | Recorded | Live hardware |
|---|---|---|---|
| Package | `@rftk/iq-sources` | `@rftk/iq-sources` | `@rftk/sdr-*` via `DeviceSource` |
| Format | `cf32` (or any via encoder) | `cf32`, `cs16`, `cs8`, `cu8`; header-less raw needs `RawFileOptions` | `cu8` (RTL-SDR), `cs8` (HackRF) |
| Pacing | free-running or paced (`realtime: true`) | free-running by default, paced optional; waits on `whenReady()` | hardware clock; cannot wait |
| Loss | none; optional injected gaps to test loss paths (`known` counts) | none, except a SigMF capture segment whose `core:global_index` jumps (`known`, section 2.3) | `overrun` from the device, `usb-drop` from missed transfers (`known` only if the device supplies a counter, else `unknown`), `ring-overflow` from the sink (`known`, counted by the ring) |
| Seek, retune | seek yes; retune is a parameter change | seek yes; retune no | no seek; retune yes (RX tune only) |
| Timestamps | `originNs` fixed or absent | from the first SigMF capture segment's `core:datetime`, else absent | `originNs` from host clock at start, `arrivalNs` per frame |

```ts
// Synthetic: a signal description is data, generated in f64 phase, rounded to the declared format.
export interface SyntheticSpec {
  sampleRateHz: Hz; centerFrequencyHz?: Hz | null; format?: IqFormat; seed: number; totalSamples?: bigint; // unbounded if absent; seed is mandatory (section 3.2)
  components: Array<
    | { type: 'tone'; freqHz: Hz; amplitude: number; phaseRad?: number }
    | { type: 'noise'; sigma: number }                       // per axis, seeded, reproducible across platforms
    | { type: 'am' | 'fm' | 'psk' | 'qam'; /* parameters as in the fixture generator */ }
    | { type: 'impairment'; kind: 'iq-imbalance' | 'dc-offset' | 'clip' | 'cfo'; /* ... */ }
  >;
  /** Test hooks. 'remove' emits a known loss event; 'zero' writes real zero samples into the stream with NO event (it models a source that zero-fills, so the zero-run detector can be tested). */
  injectGaps?: Array<{ atSample: bigint; lostSamples: bigint; fill: 'remove' | 'zero' }>;
}
export function createSyntheticSource(spec: SyntheticSpec, opts?: { realtime?: boolean; frameSamples?: number }): IqSource;

// Recorded: raw files carry no header; SigMF supplies the missing fields; explicit options override.
export interface RawFileOptions { format: IqFormat; sampleRateHz: Hz; centerFrequencyHz?: Hz | null }   // omitted or null: unknown, flagged, never 0
export function createFileSource(path: string | URL | File | Blob, opts?: RawFileOptions & { frameSamples?: number; loop?: boolean }): IqSource;
export function createSigmfSource(metaPath: string | URL | File, dataPath?: string | URL | File, opts?: SigmfOptions): IqSource;
export interface SigmfOptions { overrides?: Partial<RawFileOptions>; verifySha512?: boolean; inheritCaptureFields?: boolean /* default false, see below */ }
```

**SigMF reading (Q7, v1 supported; reading only, no writing).** The mapping below was checked against the official SigMF
specification, **version 1.2.6** (tag `v1.2.6`, 2025-12-21; schema `sigmf-schema.json` blob `1328dafd`, identical at `main` 6012197 of 2026-01-13).
Source note: the `sigmf-spec.md` named in the brief is not committed at `main` or `v1.2.6`; the specification text is generated by
`docs-generator.py` from `sigmf-schema.json` plus `additional_content.md`, and the only committed `sigmf-spec.md` is a stale copy on branch
`sigmf-v1.x` (titled v1.0.0, February 2024). The rules below are read from the v1.2.6 schema descriptions and `additional_content.md`.

| SigMF key (scope) | Spec fact | Mapping and handling |
|---|---|---|
| `core:version` (global, required) | string `X.Y.Z` | accept major 1; reject other majors with `UnsupportedFormat`; record the string in provenance |
| `core:datatype` (global, required) | `^(c\|r)(f32\|f64\|i32\|i16\|u32\|u16\|i8\|u8)(_le\|_be)?`; `c` complex, `r` real; endianness suffix for widths above 8 bits | `cf32_le` to `cf32`; `ci16_le` to `cs16`; `ci8` to `cs8`; `cu8` to `cu8`. Rejected with `UnsupportedFormat`: every `r*` type, `cf64`, `ci32`, `cu16`, `cu32`, any `_be`. |
| `core:sample_rate` (global, optional) | number, greater than 0 (relaxed to any positive number in 1.2.6) | `sampleRateHz`; if absent the caller must pass `overrides.sampleRateHz` or the open fails with `InvalidParameter` |
| `core:frequency` (captures segment, optional) | centre frequency of the signal in Hz | per segment `centerFrequencyHz`; **absent means unknown** (`null`, `centerFrequencyKnown: false`). The earlier draft said 0 if unknown: wrong. |
| `core:datetime` (captures segment, optional) | ISO 8601 / RFC 3339 string, only `Z` allowed, timestamp of the sample at that segment's `core:sample_start` | parsed with an integer parser (no float seconds; up to 9 fractional digits) to `originNs` for the first segment; later segments are checked for continuity (below) |
| `core:sample_start` (**captures segment**, required there) | index of the segment's first sample relative to the dataset file, ascending | segment boundaries. The earlier draft placed this under `core:global`: wrong, it is a per-segment key |
| `core:offset` (global, optional) | index of the first sample in the dataset, default 0; all indices are absolute | first `startSample` = `core:offset` plus segment `core:sample_start`; this replaces the earlier draft's use of `core:global.core:sample_start` |
| `core:global_index` (captures segment, optional) | index of the segment start in the original stream; default equals `core:sample_start`; a jump means samples were lost before recording (spec example: 500 lost) | if `global_index` of segment k+1 exceeds the contiguous expectation, emit `loss { count: 'known', cause: 'file-gap', lostSamples: delta }`; if it is smaller, `InvalidParameter` |
| a new captures segment | fields are scoped to that segment only and must be redeclared; `"captures": []` implies one segment at 0 | a new segment is **not automatically a retune**. Emit `retune` only when `core:frequency` differs (or becomes absent or present). Absent fields are not inherited (default `inheritCaptureFields: false`); `true` is an opt-in for non-conforming writers and sets `provenance.inferred = true` |
| `core:datetime` step | the timestamp of a later segment vs the index delta at `sample_rate` | if they disagree by more than one sample period, add `provenance.clockMismatchNs`; it does not change the loss count (the sample index is the clock) |
| `core:num_channels` (global) | default 1; more than 1 means interleaved channels | greater than 1: `UnsupportedFormat` (the spec itself recommends Collections for multi-channel IQ; Collections are not read in v1) |
| `core:dataset`, `core:header_bytes`, `core:trailing_bytes` | non-conforming datasets (NCD) | v1 rejects an NCD with `UnsupportedFormat`; only conforming `.sigmf-data` is read |
| `core:sha512` (global, optional) | SHA512 of the dataset | verified when `verifySha512: true`; a mismatch is `SourceFailed` |
| `core:hw`, `core:recorder`, `core:author`, `core:description`, `core:license` (global) | free text | copied to `provenance`, never read by the DSP |
| `core:metadata_only` (global) | true: no dataset | `UnsupportedOperation` for sample reads |
| annotations (`core:sample_start`, `core:sample_count`, `core:freq_lower_edge`, `core:freq_upper_edge`, `core:label`, `core:comment`, `core:generator`, `core:uuid`) | optional | pass through as a side channel; annotation frequency edges are only RF if the segment frequency is known; the DSP ignores them |
| Extensions, Collections, `core:geolocation` | optional | extensions marked `optional: false` that the reader does not support fail with `UnsupportedFormat`; others are preserved in `provenance.extensions` |

SigMF is a v1 supported source, not a pipeline concept. Its `core:datatype` signedness and scaling must agree with section 2.1.1: `ci8` is decoded `/128`
and `ci16_le` `/32768`; the SigMF specification defines the storage type, not an amplitude scale, so the application states the scale of the producing hardware in the
`CalibrationInfo` if it matters. A reader-only conformance fixture set (one valid file per datatype plus one rejected file for each rejection above) is part of the v1 matrix (section 7.4).

Live hardware is receive-only by construction (DESIGN section 9): `SdrDevice` has `enumerate`, `open`, `tune`, `setSampleRate`,
`setGain`, `setAgc`, `setBiasTee`, `startRx`, `stopRx`, `close`. No transmit type, buffer or method exists in any package.

```ts
// @rftk/sdr-core
export interface SdrDevice {
  readonly model: 'rtl-sdr' | 'hackrf-one';
  open(): Promise<void>; close(): Promise<void>;
  tune(centerFrequencyHz: Hz): Promise<void>;
  setSampleRate(hz: Hz): Promise<Hz>;              // returns the rate actually achieved
  setGain(opts: { mode: 'auto' } | { mode: 'manual'; tunerDb?: number; lnaDb?: number; vgaDb?: number }): Promise<void>;
  setBiasTee(on: boolean): Promise<void>;         // off by default; explicit option
  startRx(onData: (bytes: Uint8Array, meta: { overrun: boolean; arrivalNs: bigint }) => void): Promise<void>;
  stopRx(): Promise<void>;
}
export function deviceSource(dev: SdrDevice, opts: { sampleRateHz: Hz; centerFrequencyHz: Hz; calibration?: CalibrationInfo }): IqSource;
```

### 2.4 Discontinuity semantics (Q3)

Events (section 2.1): known loss, unknown loss, seek, retune, gain change, rate change. **Several can share one frame boundary**, for example a
USB drop of unknown size followed by the retune that caused it. The executor applies the events of a boundary in array order and then derives
one **boundary class** for each block, using the rules below.

**R1. Reset on any discontinuity.** On `loss` (known or unknown), `seek`, `retune`, `gain-change` and `rate-change` (the last also rebuilds), every stateful block
resets: FIR and decimator history are zeroed and decimation phase is resynchronised to the anchor grid (next index `n >= start` with `(n - anchor) % M == 0`, see **Decimation anchor** below); FFT and spectrum accumulators (linear
average, exponential average, peak hold) restart; measurement windows restart; demodulator and tracking-loop state restart. There is no zero-fill
policy: **the engine never inserts samples**, and `GapPolicy` has the single value `'reset'`. (`zero-fill` and `discard` from revision 1 are removed; a spectrum frame
that would span a boundary is not produced, which is the same rule as R1 applied to the FFT window.)

**R2. NCO phase is preserved only when sample count and continuity are known to permit it.** The NCO phase is `phase0 + 2 pi f n` with `n` the absolute sample index, in exact
integer-rational arithmetic. It is carried across a boundary (phase-continuous in the sense that the output equals what an uninterrupted stream would have produced at index `n`) only if **all** of the following hold for every event at the boundary:

| Event | NCO phase preserved? | Condition |
|---|---|---|
| `loss`, `count: 'known'` | yes | the source declares `capabilities.exactLossCounts` and the loss event carries the exact count, so `n` advances over the gap |
| `loss`, `count: 'unknown'` | **no** | NCO re-anchors: `phase0` is re-applied at the new segment's first sample; segment counter increments |
| `seek` | yes, index-anchored | only if `indexAuthoritative` (file, synthetic): the phase is then a pure function of the destination index, identical to an uninterrupted run at that index |
| `retune` | **no** | the true RF phase relationship to the previous centre is unknown (LO relock); the NCO re-anchors |
| `gain-change` | yes for the NCO value, but the boundary is not phase-coherent (hardware gain switching shifts phase in practice) | outputs are flagged `coherent: false` |
| `rate-change` | no | rebuild |

If any event at the boundary is "no", the NCO re-anchors. The conservative reading wins, so `[loss(known), retune]` re-anchors.

**Decimation anchor.** A decimating block keeps the output samples whose input index `n` satisfies `(n - anchor) % M == 0`, where `M` is the decimation factor. It is **not** `n % M == 0`: the grid is relative to the anchor, and the anchor is not required to be a multiple of `M`.
- The anchor is the absolute index of the first sample of the stream (which may be any index, for example a start that is 1 or 2 mod `M`), or the first sample of the segment that last re-anchored. It is the same anchor the NCO uses in R2, so the NCO phase and the decimation grid always move together (the independent model is `conformance/dsp/discontinuity.py`).
- **Known loss** (and an authoritative seek, and a gain change) keeps the anchor. The gap length does not have to be a multiple of `M`: after the boundary the grid continues at the next `n >= start` with `(n - anchor) % M == 0`, so the first output of the new segment can come up to `M - 1` samples after its first input. Repeated known losses all keep the original anchor.
- **Unknown loss** (including an unexplained index jump), a retune and a non-authoritative seek reset the anchor to the first sample of the new segment, so the grid restarts there and its first output is that sample. A later known loss then keeps this new anchor, not the stream's first one.
- Because of R1, FIR and decimator history are zero at every boundary whichever way the anchor goes; the anchor only decides which indices are kept.

**R3. Unknown discontinuity is never a phase-coherent measurement.** Every output carries a `validity` record (section 4):

```ts
export interface Validity {
  /** true only if every sample that contributed lies in one contiguous segment whose phase continuity is known. */
  readonly coherent: boolean;
  /** Increments at every R1 reset. Outputs with different `segment` values must not be combined by a consumer. */
  readonly segment: number;
  /** Why the previous segment ended; 'start' for the first. */
  readonly reason: 'start' | 'known-loss' | 'unknown-loss' | 'seek' | 'retune' | 'gain-change' | 'reconfigure';
  /** Loss accounting inside this output's window. 'unknown' means at least one unknown-size loss was crossed. */
  readonly lostInWindow: { known: bigint; unknown: boolean };
}
```

`coherent` is `false` for: any output whose window crossed an unknown loss (it cannot be crossed under R1; this covers measurements built from separately reset segments
that a consumer concatenates), the first output after an unknown loss, retune or gain change until a **full warm-up** (a complete window or filter length) has passed, and any
stream whose source cannot state loss counts when a loss was inferred. A known loss with an exact count keeps `coherent: true` for the NCO and for measurements that do not depend on
history (the block-structured outputs restart under R1 and are `coherent: true` again after their own warm-up). A consumer that wants phase-coherent results filters on `validity.coherent` and
`validity.segment`.

**R4. Measurements: never silently zero-filled, never silently averaged across a break.** Each `measure` block has a fixed `gapBehaviour` (documented per kind, not configurable
in v1): a measurement that needs a contiguous window **withholds** output until a full window has accumulated after the last reset, and emits `quality.status: 'withheld'` records
(with empty `values`) while it waits, so a consumer sees that nothing was measured and why, instead of a stale or zero result. The `discontinuity` measurement is the exception that exists to report breaks: it
outputs `discontinuity_indices`, `phase_jump_rad`, `dropped_samples_total` and `zero_runs` from the data, using the fixtures `drop_removed`, `drop_zerofill` and `phase_step`. A source that zero-fills on its own produces
real zero samples; the engine does not hide them, and `zero_runs` and the `quality` flag `zero-run` (section 4.4) report them.

Every output frame carries the sample range it covers, the cumulative `lostSamples` counter and its `validity`, so a consumer always knows whether data is contiguous. `rate-change` is not hot-swappable: it raises
`ReconfigurationRequired`. `retune` and `gain-change` are accepted live and follow R1 and R2; a retune relabels `centerFrequencyHz` on the stream and shifts no sample values.

### 2.5 Plugging in without the DSP knowing

```ts
const engine = await createEngine({ backend: 'auto' });
const source: IqSource = useHardware ? deviceSource(await openRtlSdrWebUsb(), { sampleRateHz: 2.4e6, centerFrequencyHz: 100e6 })
                                     : createFileSource('capture.cu8', { format: 'cu8', sampleRateHz: 2.4e6, centerFrequencyHz: 100e6 });
const pipe = await createPipeline(engine, source.info, graphSpec);    // identical call for every source
await pipe.attach(source); await pipe.start();
```

`createPipeline` reads only `IqStreamInfo` (format, rate, centre), never `capabilities.live` for algorithm choices. The
`live` flag selects flow control (pause versus drop) in the transport, not in the DSP.

## 3. Pipeline and graph model

A graph is **data**: a JSON-serialisable `GraphSpec`, validated and compiled once into a `Pipeline` with preallocated
buffers. The same spec runs on every backend and travels to the Worker by `postMessage`.

```ts
export type PortType = 'iq' | 'real' | 'spectrum' | 'scalar-stream' | 'event';

export interface GraphSpec {
  schema: 'rftk-dsp-graph/1';
  blocks: BlockSpec[];                       // the closed v1 set below (Q2); an unknown kind is InvalidGraph
  edges: Array<{ from: `${string}.${string}`; to: `${string}.${string}` }>;   // 'mix1.out' -> 'dec1.in'
  outputs: string[];                         // block ids whose results are published (section 4)
  options?: { blockSamples?: number; latency?: LatencyProfileName | LatencyProfile; allowExperimental?: boolean; limits?: Partial<ResourceLimits> };
  /** Section 3.2. Every random or generated input is named here so a run can be reproduced. */
  seeds?: Record<string, number>;           // keyed by block id; e.g. a noise or dither block
}
/** Gap handling is not configurable in v1: every stateful block resets on any discontinuity (section 2.4, R1). */

export type BlockSpec =
  | { id: string; kind: 'convert' }                                               // wire format -> cf32; auto-inserted
  | { id: string; kind: 'nco-mix'; freqHz: Hz; phaseRad?: number }               // freq relative to baseband, signed, f64
  | { id: string; kind: 'fir'; taps: number[] | Float64Array; decimation?: number; precision?: FirPrecision }
  | { id: string; kind: 'fir-design'; design: 'lowpass' | 'bandpass' | 'rrc'; cutoffHz?: Hz; transitionHz?: Hz; window?: WindowName; decimation?: number; precision?: FirPrecision }
  | { id: string; kind: 'fft'; size: number; window: WindowName; overlap?: number }
  | { id: string; kind: 'spectrum'; size: number; window: WindowName; averaging: Averaging; detector: Detector }
  | { id: string; kind: 'waterfall'; size: number; window: WindowName; rowsPerSecond: number }
  | { id: string; kind: 'channelizer'; channels: ChannelSpec[] }                  // N independent NCO + decimating FIR
  | { id: string; kind: 'demod'; demod: 'am' | 'fm' | 'ssb' | 'psk' | 'qam'; params: DemodParams }
  | { id: string; kind: 'measure'; measure: MeasureKind; params?: Record<string, number | string> };

/** Q9. 'standard': f32 accumulate on Rust backends (speed). 'high': f64 accumulate, output rounded once to f32, on every backend; for measurement paths. Default 'standard'. */
export type FirPrecision = 'standard' | 'high';
export type WindowName = 'rect' | 'hann' | 'blackman-harris-4';     // periodic forms; Harris 1978 constants as validated
export type Averaging = { mode: 'none' } | { mode: 'linear'; frames: number } | { mode: 'exp'; alpha: number } | { mode: 'peak-hold' };
export type Detector = 'power-average' | 'log-average' | 'sample' | 'peak';      // names match rftk NoiseDetector
export interface ChannelSpec { id: string; offsetHz: Hz; bandwidthHz: Hz; decimation: number; taps?: number[] }
```

Design points:

- **Typed ports, checked at compile time.** `compileGraph` rejects type mismatches, cycles, fan-in to a single input, a rate
  that is not an integer decimation of the source rate, and FFT sizes above the limit. Errors name the block id.
- **Block parameters, not code.** Algorithms are in the engine; the spec chooses and parameterises them. That is what lets
  one pipeline run unchanged on every backend and every source.
- **`fir-design` is TS-only design work** (taps in f64, from an authoritative formula), done once at compile on the main
  side; kernels only ever see taps. The same designed taps go to every backend.
- **Auto-insert `convert`.** The compiler places a `convert` block from `IqStreamInfo.format` at the head, so a graph does not
  mention `cu8` or `cs8`. A graph written for a file works for a radio.
- **Closed set (Q2).** The v1 block kinds above are the whole set. There is no `registerBlock`; everything that can run is covered by conformance, mutation testing and a matrix row (section 7.4). Third-party blocks are deferred (section 9).
- **Fan-out** is allowed, fan-in is not; buffers are shared read-only between consumers.
- **Block size and queue depth** come from a latency profile (section 6.6), not from the source. The `balanced` profile picks them from the stream rate;
  an adapter in the sink re-frames source frames to the block size. Never below the smallest no-loss block measured for that rate and backend (section 6.6).

### 3.1 Runtime configuration

Three classes of change, each with a defined effect on state:

```ts
export interface Pipeline {
  readonly id: string;
  readonly epoch: number;                               // increments on every applied reconfiguration
  attach(source: IqSource): Promise<void>;
  start(): Promise<void>; stop(): Promise<void>; dispose(): Promise<void>;
  /** Live-tunable parameters; applied at the next block boundary, no state loss. */
  setParam(blockId: string, patch: LiveParams): Promise<AppliedAt>;
  /** Structural change (taps, size, decimation, add/remove block). Builds the new plan off-thread, swaps at a block boundary. */
  reconfigure(next: GraphSpec, opts?: { state: 'carry' | 'reset' }): Promise<AppliedAt>;
  readonly outputs: AsyncIterable<OutputFrame>;         // plus subscribe(cb) for the Worker-free path
  readonly stats: PipelineStats;                        // section 6.5
  readonly info: PipelineInfo;                          // backend id, block size, memory in use, experimental flag
}
export interface AppliedAt { epoch: number; atSample: bigint }          // first sample the change affects

type LiveParams =
  | { freqHz?: Hz; phaseRad?: number }                                  // nco-mix: phase continuous, frequency changes at the boundary
  | { averaging?: Averaging; detector?: Detector }                      // spectrum
  | { offsetHz?: Hz }                                                   // channelizer channel (retune within the band)
  | { gain?: number };                                                  // scalar trim, f32 multiplier
```

Rules: (1) `setParam` never reallocates and never stalls the data path. NCO frequency changes keep phase continuous by
re-anchoring `(phase0, n0)` in f64 at the boundary. (2) `reconfigure` compiles the new plan on the side, with a
`state: 'carry'` option that copies FIR history, NCO phase and spectrum accumulators for blocks whose id and structural
parameters are unchanged. Changed blocks reset. (3) Output frames carry the `epoch`, so a consumer never mixes pre- and
post-change data. (4) If the new plan exceeds the preallocated memory budget the call rejects with `ResourceLimitExceeded`
and the old plan keeps running; growth after start is never attempted (a `memory.grow` detaches every view, measured in
`DESIGN.md` section 6).

### 3.2 Serialisation and reproducibility

A `GraphSpec` is JSON. Three documents make a run reproducible: the graph, the run manifest and the build record.

```ts
/** Canonical JSON (RFC 8785, sorted keys, shortest round-trip numbers). bigint as decimal string, Float64Array as number[]. NaN and Infinity are not representable and are rejected. */
export function serializeGraph(spec: GraphSpec): string;
export function parseGraph(json: string): GraphSpec;                 // validates schema and rejects unknown fields
export function graphHash(spec: GraphSpec): string;                  // SHA-256 of the canonical form, hex

export interface RunManifest {
  readonly schema: 'rftk-dsp-run/1';
  readonly graph: GraphSpec;                       // verbatim, including seeds
  readonly graphSha256: string;
  readonly apiLevel: number;                       // @rftk/dsp-types
  readonly packages: Record<string, string>;       // '@rftk/dsp': '1.0.0', '@rftk/dsp-wasm', ...
  readonly backend: {                              // what actually ran, not what was requested
    id: BackendId; abi: number; fftBackend: 'ts-radix2' | 'rustfft'; fftVersion?: string;   // '6.4.1'
    simd: boolean; precision: BackendCapabilities['precision']; artifactSha256?: string;     // wasm or addon file
    rustc?: string; target?: string;                // native and wasm builds
  };
  readonly engine: { blockSamples: number; ringSlots: number; transport: 'sab' | 'transfer' | 'inline'; profile: string; host: 'worker' | 'inline' };
  readonly source: { label?: string; format: IqFormat; sampleRateHz: Hz; centerFrequencyHz: Hz | null; sha256?: string; seed?: number };   // sha256 of file input
  readonly calibration: CalibrationInfo;
  readonly startedUtc: string;                     // informational; not an input to any result
  readonly epochs: Array<{ epoch: number; atSample: string; graphSha256: string }>;   // every applied reconfiguration
}
pipe.manifest(): RunManifest;                      // available at any time; frozen at stop()
```

Rules. (1) Every block that uses randomness (synthetic noise, dither, any test source) takes its seed from `GraphSpec.seeds` or `SyntheticSpec.seed`; a missing seed is `InvalidGraph`, never a clock-derived default. The generator is
PCG64 with the fixture seeding scheme (`SeedSequence([master, id])`), so a seed is the same across platforms. (2) The same graph document, the same input bytes, the same backend build, the same block size and the same transport give byte-identical outputs
(section 7.1). Across backends, outputs agree within the budgets, not bitwise. (3) `fir-design` taps are materialised into the manifest (f64, round-trip exact) so a different design library version cannot change a rerun. (4) `reconfigure` and `setParam` appear in `epochs`, so a manifest replays
the whole session, not only the first graph. (5) The manifest contains no personal or host identifiers: no user name, host name, path or IP; the file source records a content hash, not a path. (6) `parseGraph(serializeGraph(g))` is the identity and `graphHash` is stable across platforms; both are conformance properties.

## 4. Output and measurement types, and precision

```ts
export interface OutputBase {
  readonly blockId: string;
  readonly epoch: number;
  readonly firstSample: bigint; readonly lastSample: bigint;      // input sample range this output covers (inclusive)
  readonly sampleRateHz: Hz;
  readonly centerFrequencyHz: Hz | null;                          // of the block's output stream (after decimation and mixing); null if the source centre is unknown
  readonly centerFrequencyKnown: boolean;                         // === (centerFrequencyHz !== null); absolute RF frequencies are not produced when false
  readonly lostSamples: bigint;                                   // cumulative at this point
  readonly contiguous: boolean;                                   // no gap since the previous output of this block
  readonly validity: Validity;                                    // section 2.4 R3: coherent flag, segment number, reason, loss accounting
  readonly calibration: CalibrationStatus;                        // section 4.3: 'uncalibrated' unless a valid calibration applies
}
export interface IqOutput extends OutputBase   { kind: 'iq'; data: Float32Array; count: number }
export interface SpectrumFrame extends OutputBase {
  kind: 'spectrum';
  binCount: number; binWidthHz: Hz; enbwBins: number;              // enbw from the window, f64
  /** dBFS per bin (section 4.2: 10 log10 of |FFT(w x)|^2 / (sum w)^2), FFT order (DC at 0), converted to f32 only at this boundary. Always present. */
  dbfs: Float32Array;
  /** Present only when calibration.state === 'applied' (section 4.3). The field does not exist on uncalibrated frames; there is no NaN placeholder. */
  dbm?: Float32Array;
  window: WindowName; coherentGain: number; enbwHz: Hz;           // f64; so a consumer can convert to PSD (section 4.2) without guessing
  framesAveraged: number; framesDiscarded: number;                // framesDiscarded counts frames not produced because they would span a boundary (R1)
}
export interface WaterfallRows extends OutputBase { kind: 'waterfall'; binCount: number; rows: number; dbfs: Float32Array }
export interface MeasurementOutput extends OutputBase {
  kind: 'measurement'; measure: MeasureKind;
  values: Float64Array;                        // empty when quality.status === 'withheld'
  names: readonly string[]; units: readonly string[];    // units are 'dBFS', 'dBFS/Hz', 'Hz', 'rad', ... ; 'dBm' only when calibration.state === 'applied'
  quality: MeasurementQuality;                 // section 4.4
}
export interface DemodOutput extends OutputBase { kind: 'demod'; audio?: Float32Array; symbols?: Int8Array | Float32Array; bits?: Uint8Array }
export type OutputFrame = IqOutput | SpectrumFrame | WaterfallRows | MeasurementOutput | DemodOutput;
```

Measurement catalogue (v1). Names and units follow the fixture metric vocabulary in `reference/README.md`, so conformance
maps one-to-one (section 7):

| `MeasureKind` | Values (all f64, in this unit) | Fixtures that pin it |
|---|---|---|
| `tone-estimate` | `tone_freqs_hz[]`, `tone_powers_dbfs[]`, `snr_db` | `tone_single`, `tone_multi`, `ws_sep*` |
| `band-power` | `total_power_dbfs`, `band_power_dbfs[]`, `mean_psd_dbfs_hz` | `noise_white`, `noise_pink`, `noise_lorentz` |
| `dc-offset` | `dc_i`, `dc_q`, `tone_power_dbfs` | `dc_offset` |
| `clipping` | `clip_fraction`, `peak_component` (on wire data, before conversion) | `clip_tone`, `clip_noise` |
| `iq-imbalance` | `image_rejection_db`, `image_freq_hz`, `image_power_dbfs`, `signal_power_dbfs` | `iq_g*` |
| `am-metrics` / `fm-metrics` | `carrier_*`, `am_mod_index`, `sideband_dbc`, `fm_beta`, `fm_peak_deviation_hz`, `bessel_lines_dbfs_k_minus5_to_5` | `am`, `fm` |
| `discontinuity` | `discontinuity_indices[]`, `phase_jump_rad[]`, `dropped_samples_total`, `zero_runs[]` | `drop_*`, `phase_step` |
| `cfo-phase` | `freq_offset_hz`, `initial_phase_rad`, `phase_offset_mod_quarter_turn_rad` | `tone_cfo_phase`, `qpsk_cfo_phase` |
| `digital-receiver` | `evm_rms`, `ber`, `bit_errors`, `n_symbols`, `symbol_rate_hz` | `bpsk`, `qpsk`, `qam16` |

`clipping` is the one block that taps the wire-format data: it needs the raw integers, so `convert` exposes a `raw` output port
and the clipping block attaches there. That is a block-level fact in the spec, not a source-kind check.

### 4.1 Precision table (Q9)

Float32 is the default processing type. Float64 is used for oscillator phase, spectral accumulation and measurement estimators; FIR accumulation can be raised to Float64 per block.

| Quantity | Type | Where | Reason |
|---|---|---|---|
| Sample data, filter state, FIR and FFT arithmetic | f32 | all backends, default | speed and memory bandwidth |
| FIR accumulator, `precision: 'standard'` | f32 on Rust backends; the TS backend may accumulate in f64 (it is at least as accurate; the budget is an upper bound) | kernels | known difference (`comparison.md` section 1); budget per backend, section 7.3 |
| FIR accumulator, `precision: 'high'` | **f64 on every backend**, one rounding to f32 at the output; state in f32 or f64 per kernel documentation (history in f64 for `high`) | kernels | measurement paths where the filter has high dynamic range, long taps or cancellation; tens of percent slower, measured before release (section 7.3) |
| FFT twiddles | f32 tables from an f64 computation | init | rustfft default |
| NCO phase and increment | f64, with exact integer-rational reduction of `f * n` | kernels | long-run coherence; a 20 MS/s stream passes 2^53 samples in 14 years but f32 phase fails in under a second |
| Spectrum accumulator (linear power sum, exponential average, peak hold) | f64 | kernels | millions of frames; f32 sums lose small increments |
| Spectrum output dBFS | f32 | `SpectrumFrame.dbfs` | display and transport size; error 1e-6 dB |
| Measurement values, frequencies, powers in dB, EVM, phase | f64 | `MeasurementOutput.values`, all `Hz` | measurements are the precision path |
| Estimator internals (DTFT, interpolation, regression) | f64 | measurement blocks, fed from f32 data | removes estimator error from the budget; input quantisation is the floor |
| Sample index, counts | `bigint` / `u64` | everywhere | monotonic, never wraps in practice |

`DESIGN.md` Q3 (is f32 FFT error growth acceptable) is answered by this table: spectrum display is f32 end to end;
measurements run their own f64 estimators over the f32 stream, and the f32 FFT never feeds a measurement directly. A measurement path that needs a filter
selects `precision: 'high'`. The conformance numbers in section 7 decide whether that holds.

### 4.2 Conventions (exact definitions)

These are the definitions behind every number the engine reports. They match `reference/README.md` (fixtures generator 1.1.0), so a conformance run uses the same mapping as the data.

**Full scale.** After decoding (section 2.1.1) each real axis has full scale 1.0, so I and Q each lie in `[-1, 1]` (signed integers: `[-1, 1 - 1 LSB]`). `cf32` is not limited; 1.0 is still the reference.

**dBFS.** Power is the mean of `|x|^2 = I^2 + Q^2` over complex samples; `dBFS = 10 log10(power)`. A complex exponential of amplitude `A` is `20 log10(A)` dBFS; amplitude 1 is 0 dBFS. A real sine of amplitude 1 on one axis only is 0.5 in power, so -3.01 dBFS. The largest instantaneous complex magnitude is `sqrt 2` (both axes at the rail), +3.01 dB above a unit complex exponential. dBFS has no physical unit.
Powers are floored at `10 log10(1e-30) = -300` dBFS: `values` never contain `-Infinity` or NaN; a clamped value sets the quality flag `floor`.

**Spectrum bin (`SpectrumFrame.dbfs`).** For window `w` of length `N` (periodic forms), `P_k = |sum_n w[n] x[n] exp(-j 2 pi k n / N)|^2 / (sum_n w[n])^2`, in dBFS. A bin-centred complex exponential of amplitude `A` reads `20 log10(A)` exactly, with any window, because the coherent gain is divided out. An off-bin tone reads low by the window's scalloping loss (rect 3.92 dB, Hann 1.42 dB, 4-term Blackman-Harris 0.83 dB worst case); tone measurement blocks correct for it and the raw spectrum does not.

**Window constants** (periodic, `N = 65536`, computed independently, float64):

| Window | coherent gain `sum(w)/N` | ENBW (bins) `N sum(w^2)/(sum w)^2` |
|---|---|---|
| `rect` | 1 | 1.0000 |
| `hann` | 0.5 | 1.5000 |
| `blackman-harris-4` (a0..a3 = 0.35875, 0.48829, 0.14128, 0.01168) | 0.35875 | 2.00435 |

`enbwHz = enbwBins * fs / N` is on every `SpectrumFrame`.

**PSD.** Units dBFS/Hz: full-scale-squared per hertz, complex baseband, band `-fs/2 .. fs/2`. For noise-like signals `PSD_k = P_k / enbwHz`, i.e. `psd_dbfs_hz = dbfs_k - 10 log10(enbwHz)`. This divides the window's noise bandwidth out, so a white
complex noise of variance `s2` reads `10 log10(s2 / fs)` for every window. A tone is **not** a PSD: report it with `dbfs`. The `band-power` measurement's `mean_psd_dbfs_hz` is `10 log10(mean|x|^2 / fs)` (fixtures) and agrees with the above on white noise to within estimator noise. Total power equals the PSD integrated over `fs`.
Band power is the sum of `P_k` over the bin range `[lo, hi)` divided by the window's ENBW in bins (`sum_k P_k / enbwBins` for noise; for a tone inside the band use the tone power directly), so all bands of a rect-window DFT add to the total.

**Detectors.** `power-average` averages `P_k` in the linear power domain (f64) and converts once to dB: unbiased for noise power. `log-average` averages the dB values: biased low by 2.507 dB for exponentially distributed periodogram bins; the engine reports the raw detector value, and the bias constants live in rftk's `NoiseDetector` model, which conformance cross-checks. `sample` is the last `P_k`; `peak` is the maximum.

**Integer formats.** Section 2.1.1. cs8 `/128`, cs16 `/32768`, cu8 `(b - 127.5) / 127.5`.

### 4.3 Calibration metadata and absolute power

**Rule: uncalibrated absolute power is never exposed as measured dBm.** The engine speaks dBFS. A dBm number exists only as a second field, only when a valid calibration applies, and carries its provenance.

```ts
export type CalibrationInfo =
  | { state: 'uncalibrated' }                                              // default
  | { state: 'nominal'; note: string }                                     // vendor figures or gain tables; informational only, NEVER converted to dBm
  | { state: 'calibrated'; offsetDb: number; provenance: CalibrationProvenance; validity: CalibrationValidity };

export interface CalibrationProvenance {
  method: 'signal-generator' | 'power-meter' | 'calibrated-noise-source' | 'reference-receiver';
  instrument: { make?: string; model?: string; serial?: string; calibrationCertificate?: string };   // reference equipment, not the operator
  referencePlane: string;                  // where dBm is defined, e.g. 'receiver input connector' | 'antenna terminals (antenna factor applied)'
  performedUtc: string; expiresUtc?: string;
  uncertaintyDb: number;                   // expanded uncertainty, k = 2, of the offset at the validity point
  coverageFactor: 2;
  conditions: Record<string, number | string>;   // temperature, firmware, ...
  evidenceSha256?: string;                 // hash of the calibration record
}
export interface CalibrationValidity {
  centerFrequencyHz: { min: Hz; max: Hz };   // a calibration at one frequency does not hold elsewhere
  sampleRateHz?: { min: Hz; max: Hz };
  hardware: HardwareSettings;                // exact gain and tuner settings in effect during calibration; a 'gain-change' event outside this set revokes validity
}

export type CalibrationStatus =
  | { state: 'uncalibrated' }
  | { state: 'applied'; offsetDb: number; uncertaintyDb: number; provenance: CalibrationProvenance }
  | { state: 'out-of-validity'; reason: 'center-frequency' | 'center-unknown' | 'sample-rate' | 'gain-changed' | 'expired' };
```

`dbm = dbfs + offsetDb`, applied at output time in f64 (never baked into the kernels). The status on each output frame says which: `applied` (the `dbm` field exists, `values` may use unit `dBm`),
`uncalibrated` or `out-of-validity` (no dBm; dBFS only). A `retune` or `gain-change` event re-evaluates validity at the boundary; an unknown centre frequency always yields `out-of-validity: center-unknown`.
`uncertaintyDb` is carried through and added in quadrature to the estimator uncertainty in `MeasurementQuality.uncertainty`. Calibration data is supplied by the application (`createPipeline(..., { calibration })`, `IqStreamInfo.calibration`), measured by it with `rftk` and instruments;
the DSP verifies only validity and applies the offset. Two stages that the engine does not own are explicit non-goals: antenna factors and cable loss (application, rftk), and derivation of the offset from a gain table (a `nominal` table is recorded for provenance but cannot produce dBm).
Names are fixed: any output name or unit containing `dbm` implies `calibration.state === 'applied'`, enforced by a conformance property (section 7.3).

### 4.4 Measurement quality

```ts
export interface MeasurementQuality {
  /** 'ok': full window, one segment. 'degraded': usable but a flag is raised. 'withheld': no values (waiting for a full window after a reset, section 2.4 R4). */
  readonly status: 'ok' | 'degraded' | 'withheld';
  readonly flags: readonly QualityFlag[];
  readonly samplesUsed: bigint;
  readonly windowSamples: bigint;               // requested window; samplesUsed < windowSamples only when withheld or warming up
  /** 1-sigma estimator uncertainty for each entry of `values`, same order and units, where the estimator defines one (Cramer-Rao basis in reference/README.md). Where no uncertainty is defined the array is omitted, not zero-filled. */
  readonly uncertainty?: Float64Array;
  readonly clipFraction: number;                // of wire samples in the window, section 4.2 rails
  readonly quantisationFloorDbfs: number;       // 10 log10(2 step^2 / 12) from the wire format; -300 for cf32
  readonly snrDb?: number;                      // where the block can state it
  readonly zeroRunSamples: bigint;              // longest run of exact-zero I and Q in the window (a source that zero-fills shows up here)
}
export type QualityFlag =
  | 'clipping'           // clipFraction above 1e-4
  | 'near-floor'         // within 6 dB of the quantisation floor
  | 'zero-run'           // exact-zero run longer than 16 samples
  | 'not-coherent'       // validity.coherent === false
  | 'warming-up'         // first window after a reset
  | 'calibration-out-of-validity' | 'center-unknown'
  | 'saturated-adc'      // reported by the device adapter
  | 'floor';             // a dB value was clamped at -300 dBFS
```

Thresholds are constants in `@rftk/dsp-types`, recorded in the manifest, and verified by the conformance fixtures (`clip_*`, `drop_*`, `noise_white.cs8`). The status and flags exist so that a consumer cannot mistake a clipped, zero-filled, incoherent or uncalibrated number for a clean measurement.

## 5. Backend selection

```ts
export type BackendId = 'ts' | 'wasm' | 'wasm-simd' | 'native';

export interface BackendCapabilities {
  readonly id: BackendId;
  readonly abi: number;                       // checked at load; mismatch is BackendIncompatible
  readonly simd: boolean; readonly threads: boolean; readonly sharedMemory: boolean;
  readonly fftBackend: 'ts-radix2' | 'rustfft';
  readonly maxFftSize: number;
  /** fir: accumulator of FirPrecision 'standard'. firHigh is always 'f64' and every backend must offer it (Q9). */
  readonly precision: { fir: 'f32' | 'f64'; firHigh: 'f64'; fft: 'f32'; nco: 'f64'; accumulator: 'f64' };
}
export interface DspBackend {
  readonly capabilities: BackendCapabilities;
  /** Allocates all memory the plan needs and returns kernels bound to it. Throws ResourceLimitExceeded. */
  createKernels(plan: CompiledPlan): Promise<KernelSet>;
  dispose(): Promise<void>;
}
export interface KernelSet {
  /** One call per block per node. Never allocates. Returns complex samples written. */
  run(nodeId: number, input: BlockBuffers, output: BlockBuffers, ctx: RunContext): number;
  setParam(nodeId: number, patch: LiveParams): void;
  exportState?(nodeId: number): StateBlob;     // for 'carry' reconfiguration
  importState?(nodeId: number, s: StateBlob): void;
  readonly memory: { bytesInUse: number; bytesBudget: number };
  dispose(): void;
}

export interface BackendProbe { id: BackendId; available: boolean; reason?: string; capabilities?: BackendCapabilities }
export function detectBackends(): Promise<BackendProbe[]>;
export interface EngineOptions {
  backend?: 'auto' | BackendId | BackendId[];   // ordered preference; default 'auto'
  allowFallback?: boolean;                      // default true for 'auto'; default FALSE when a backend is named
  require?: Partial<Pick<BackendCapabilities, 'simd' | 'threads' | 'sharedMemory'>>;
  limits?: Partial<ResourceLimits>;
}
export function createEngine(opts?: EngineOptions): Promise<Engine>;
export interface Engine { readonly backend: BackendCapabilities; readonly probes: BackendProbe[]; dispose(): Promise<void> }
```

The pipeline calls kernels per node per block. Measured call overhead is 0.24 to 4.2 ns per raw wasm export
(`comparison.md` section 4), so the executor stays in TS and a fused whole-graph call is deferred (section 9).

**Detection** (never throws; each probe returns `available` and `reason`):

| Backend | Test |
|---|---|
| `ts` | always available |
| `wasm` | `typeof WebAssembly === 'object'` and `WebAssembly.validate` of a minimal module; fetch and compile of the scalar artifact; ABI check |
| `wasm-simd` | `WebAssembly.validate` of a tiny module containing a v128 op (`i8x16.splat`); then as `wasm` for the simd artifact |
| `native` | Node only; `require` of the napi-rs addon for this platform succeeds and its `abi` matches; `process.versions.node` present. The addon is the first native deployment (Q4); a standalone process is a later option behind `IqSource` (section 6.4) |

**Selection.** `'auto'` order: `native`, `wasm-simd`, `wasm`, `ts`, taking the first available that meets `require`. In a browser
`native` is never available. The chosen backend and every rejected probe with its reason are on `engine.probes` and in the
first log line, so "why is it on scalar" always has an answer.

**Forcing a backend (tests and debugging).** Any of these, in this precedence: the `backend` option; env `RFTK_DSP_BACKEND`
(Node) or `?rftk-dsp-backend=` (browser, only when `globalThis.__RFTK_TEST__` is set); a vitest helper `forEachBackend(fn)` that
iterates `detectBackends()` and skips with a recorded reason. Naming a backend sets `allowFallback: false`, so a CI run
that asked for `wasm-simd` and got `ts` fails with `BackendUnavailable { id, reason }` rather than passing on the wrong code.
`conformance` records the actual `capabilities.id` in the result JSON `backend` field and refuses a mismatch.

The `ts` backend is the reference: `KernelSet` over typed arrays, written to the definitions in `DESIGN.md` section 4. A new
backend is accepted when it passes section 7, not when it is fast.

## 6. Threading and transport

### 6.1 Where things run

Browser, isolated: source (WebUSB, main or worker) -> SAB input ring -> DSP Worker (wasm kernels) -> SAB output ring -> main.
Browser, not isolated (supported fallback): source -> transferable blocks with returned credits -> DSP Worker -> transferred output blocks.
Node: worker_thread or addon thread with the same SAB rings (SAB is always available in Node).

The Worker is where the pipeline runs: graph compile, kernel memory, ring consumers. The main thread holds a thin `PipelineProxy`
with the same `Pipeline` interface (`setParam`, `reconfigure`, `outputs`), so application code does not change between
in-thread (tests, tiny loads) and Worker execution: `createPipeline(engine, info, spec, { host: 'worker' | 'inline' | 'auto' })`.
`auto` picks Worker when `Worker` exists. The harness already used this model, and the slot copy into wasm memory is
inside every measured number (`comparison.md` section 1).

### 6.2 SAB ring (primary transport, Q8)

Layout (single producer, single consumer per ring; one ring per stream):

Header (Int32, Atomics): magic and version, slotCount, slotBytes, state (run, stop, error). Counters (BigInt64): writeSeq, readSeq,
producedSamples, droppedSamples, droppedFrames, highWater. Each slot: flags, count, startSample, lostBefore, event, then payload.

Producer: reserve slot at `writeSeq`, fill, set slot header, `Atomics.store(writeSeq+1)` then `Atomics.notify`. Consumer:
`Atomics.wait` (Worker only; on main thread use `waitAsync`) on `writeSeq`, process, `Atomics.store(readSeq)`.
Slot size equals the pipeline block size in wire bytes; the ring depth default is 4 slots (queue depth used in all
matrices), configurable up to the memory budget. All memory is allocated before `start()`.

### 6.3 Transferable fallback (no cross-origin isolation; supported, claims conditional on measurement)

A pool of N `ArrayBuffer`s circulates by credit: the Worker owns the pool, posts a `credit` message per free buffer, the
source fills one and `postMessage(buf, [buf])`s it back as a block, the Worker returns the buffer when processed. With no
free credit a live source drops and counts, a file source waits (`DspWorkerClient.pushWait`: parks until a buffer or slot is free, never counts loss, releases with `false` on abort or stop; `push` is the live path). Outputs use the same scheme in the other direction. Handoff is zero-copy by design and costs a message per block.
`engine.info.transport` reports `'sab'` or `'transfer'`; detection is `typeof SharedArrayBuffer !== 'undefined' && crossOriginIsolated === true` (browser) or Node.

Q8 decision: shared memory is the primary transport and the benchmark numbers in `comparison.md` are SAB numbers. The transferable path is supported (it passes the same conformance matrix, section 7.2, as a transport column), and
**any performance statement about it is conditional until it is measured**:

| Statement | Status |
|---|---|
| Transfer works at every rate and block size, results identical to SAB | **Required** (conformance cell `worker-transfer`); not a performance claim |
| Transfer keeps up at 2.4 MS/s and 8 MS/s | **Unmeasured**; documented as "expected"; becomes "supported" when the harness run on the transfer path shows zero loss and RTF under 0.5 |
| Transfer at 20 MS/s | **Unsupported claim** until measured; profiles show it as "reduced, unmeasured" |
| Message rate (about 305 per second at 20 MS/s and 65536 samples) | arithmetic, not a measurement of cost |
| Minimum block of 16384 samples on transfer | **provisional** design value, not derived from data; the measurement package sets it |

The harness work needed to turn these into measured claims (a transfer-path variant of `bench/worker.ts`) is listed in section 8.3 and is not part of this document's evidence.

### 6.4 Native (Q4: napi-rs addon first)

Node: a napi-rs addon running the same Rust kernels on its own thread, fed through a Node-side SAB ring (the addon maps
the same bytes), so the transport code is shared with the Worker path. Per-platform prebuilds (`win32-x64`, `linux-x64`, `darwin-arm64`; others by request) are published as optional dependencies of `@rftk/dsp-native`; no `postinstall` compile. A standalone native process (rusb plus a pipe or
socket carrying the section 6.2 slot format) is the later alternative for isolating driver faults; it speaks the same slot format,
so it can be added behind `IqSource` without touching the DSP. The addon's call overhead is unmeasured: measuring it is the first task of the native package.
Native has no WASM sandbox and can use more channels: eight at 20 MS/s were measured at RTF 0.84 (RustFFT not yet in that figure) and are experimental (section 8.3).

### 6.5 Backpressure and loss accounting

Policy by `capabilities.live`, applied in the sink, never in kernels:

| Source | Ring full behaviour | Counted as |
|---|---|---|
| file, synthetic, `realtime: false` | `pressure: 'slow'`, then `whenReady()` blocks the producer; nothing is dropped | none |
| live (`live: true`) | drop the **incoming** frame (matches the harness, exact counts), keep what is queued | `droppedSamples`, a `ring-overflow` event on the next accepted frame |
| output ring full (consumer UI slow) | spectrum and waterfall: overwrite oldest (latest wins); measurements and demod: drop newest | `outputsDropped` per block |

```ts
export interface PipelineStats {
  samplesIn: bigint;               // accepted from the source
  samplesProcessed: bigint;
  lostSamples: { device: bigint; transport: bigint; ring: bigint };   // by where the loss happened
  discontinuities: { known: number; unknown: number; seeks: number; retunes: number };   // events seen; the engine never inserts samples
  incoherentSamples: bigint;       // samples processed while Validity.coherent was false (section 2.4)
  framesLate: number;              // finished more than one block period after the block completed
  ringHighWater: number;           // slots
  blockTimeMs: { p50: number; p99: number; max: number };
  realTimeFactor: number;          // processing time / block period; above 1 means it cannot keep up
  outputsDropped: Record<string, bigint>;
  epoch: number;
}
```

Invariant tested in conformance and in soak runs: `samplesIn + lost.device + lost.transport + lost.ring = last startSample + count`
(every sample index is either processed or counted lost). The measured `samples lost` figures in `comparison.md` are exactly
this counter.

### 6.6 Latency profiles

Block size and queue depth decide the latency, the loss risk and the CPU cost. Named presets are derived from the sweeps in `comparison.md` section 7 (buffer size and queue depth) and section 8.4 (latency) so the choice is data, not folklore.
Figures below are **first-sample latency** (block fill plus ring wait plus processing, p99, `wf_chan`, queue 4, Brave `wasm-simd` and native rustfft) from a machine about 50 percent loaded. The 2026-12-14 idle package repeated the sweep with the CPU at 100 percent (mean 99.6, other sessions; `comparison.md` section 9.4), which is unusable for re-deriving the presets: native `wf_chan` at 20 MS/s read RTF 0.31 at block 1048576 against 0.14 in the idle-start matrix. The presets are therefore **unchanged and still unconfirmed**; the loaded repeat only bounds them (a block that loses samples under load is a floor that idle can only lower, a no-loss block under load is no-loss idle). The preset table is regenerated from the first sweep that starts idle, not hand-edited.

```ts
export type LatencyProfileName = 'low-latency' | 'balanced' | 'throughput';
export interface LatencyProfile { blockSamples: number; ringSlots: number; minBlockSamples?: number }   // blockSamples may be a function of rate in presets
export function latencyProfile(name: LatencyProfileName, rateHz: Hz, backend: BackendId): LatencyProfile;
```

| Profile | Intent | 2.4 MS/s | 8 MS/s | 20 MS/s | Queue |
|---|---|---|---|---|---|
| `low-latency` | interactive tuning, spectrum feel | block 4096; first-sample p99 about 2 ms (simd 1.96, native 1.87); 0 lost | block 4096; about 0.7 ms (simd 0.70, native 0.67); 0 lost (simd lost at 8192 in one run, see note) | block 65536; about 4.8 ms (simd 4.78, native 4.29); 0 lost; smaller blocks lost samples | 4 |
| `balanced` (default) | block fill of 13 to 16 ms; headroom for jitter | 32768 (fill 13.7 ms); first-sample p99 14.3 to 14.6 ms | 131072 (fill 16.4 ms); 18.4 to 19.4 ms | 262144 (fill 13.1 ms); 17.1 to 18.8 ms | 4 |
| `throughput` | recordings, offline analysis, the lowest CPU per sample | 262144 to 1048576 | 524288 to 1048576 | 1048576; first-sample p99 about 68 to 75 ms | 8 |

Rules. (1) `ts` has its own table: it held zero loss at 2.4 MS/s at every swept block, at 8 MS/s only at 8192, 131072 and 524288 (it lost samples at 4096 and 32768), and does not keep up at 20 MS/s at any block size, so a `ts` request above 8 MS/s fails
with `ExperimentalConfiguration` unless the profile is `throughput` with `allowExperimental`. (2) A profile never goes below the smallest no-loss block measured for that backend and rate (native: 4096 at 2.4 and 8 MS/s, 65536 at 20 MS/s; Brave `wasm-simd`: the same); `minBlockSamples`
is that floor and compile rejects a smaller explicit `blockSamples` with `InvalidParameter`. The smaller-block losses were producer lag on Windows (a 0.2 to 0.8 ms timer), not DSP cost, so on a lower-latency producer the floor can move down only with new data. (3) On the transfer transport the floor is the higher
of the SAB floor and the provisional transfer minimum (section 6.3). (4) The chosen profile and effective values are in `RunManifest.engine` (section 3.2). (5) The latency figures above are the measurements' definition: first-sample latency = block fill time plus ring wait plus processing.
Note: the `wasm-simd` row at 8 MS/s lost 32768 samples at block 8192 in one run and none at 4096; in the loaded repeat it lost 1.1M samples at 8192 and 3.7M at 4096 and none at 32768, so `low-latency` at 8 MS/s stays "loss-sensitive" until an idle run. In the loaded repeat the no-loss floors were: 2.4 MS/s block 8192 (`wasm-simd`) and 32768 (native); 8 MS/s 32768 (both); 20 MS/s 262144 (both). First-sample p99 at the `balanced` blocks read 16.5 and 19.7 ms (2.4), 22.2 and 23.5 ms (8), 33.6 and 26.7 ms (20) for `wasm-simd` and native, 2 to 15 ms above the table from load.

## 7. Determinism and conformance

### 7.1 What is promised

Bit equality across backends is a non-goal (`DESIGN.md` section 1). The promises are: (1) every backend meets the fixture
tolerances (section 7.2) and the kernel error budgets (7.3); (2) one backend, one block size, one input produces identical
bytes on repeat runs (no threads inside a kernel changing summation order; FMA and relaxed SIMD are not enabled in v1);
(3) the graph document, seeds and manifest (section 3.2) are sufficient to reproduce a run; (4) streaming in any block split gives the same measurement values to within the fixture tolerance and kernel output
identical for FIR, NCO and conversion, whose arithmetic does not depend on the split (the existing accuracy check
`fir-f32 chunked==oneshot`).

### 7.2 Mapping to the `check.py` output contract

`check.py` is API-agnostic: a backend reads each fixture, converts to complex, measures, and writes
`{"schema": "rftk-dsp-ref-result/1", "backend": "<name>", "results": {"<name>.<fmt>": {"<metric>": value-or-list}}}`.
`@rftk/dsp-conformance` provides the adapter that makes the production engine produce that file:

```
for each fixture id "<name>.<fmt>" in manifest.json:
    source  = createFileSource(data/<name>.<fmt>, { format: fmt, sampleRateHz: manifest.sample_rate_hz })   // or SigMF copy
    spec    = conformanceGraph(name)            // fixed table: fixture family -> GraphSpec of measure blocks
    engine  = createEngine({ backend: B })       // allowFallback: false
    pipe    = createPipeline(engine, source.info, spec, { host: H })
    outputs = run to end of file, collect the last MeasurementOutput per measure block
    results[id] = { names[i]: values[i] }        // MeasurementOutput.names are the manifest metric names, verbatim
write JSON with backend = engine.backend.id; run  python -I check.py out.json --require-all [--tight]
```

| `check.py` input | Production API element |
|---|---|
| fixture id `<name>.<fmt>` | one `createFileSource` with `format = fmt`; the same signal exists as cf32, cs16, cs8, cu8, so quantised formats exercise `convert` |
| `manifest.formats` scaling | `convert` kernel scaling (section 2.1.1: cs8 `/128`, cs16 `/32768`, cu8 midpoint); fixtures generator 1.1.0 writes the inverse; the tone_single 8-bit files are the least certain case per the README |
| metric names in `manifest[fixtures][name][expect][fmt]` | `MeasurementOutput.names`, verbatim; this is why section 4 uses the fixture vocabulary |
| scalar metric | `values[i]` where `names[i]` matches |
| list metric (ascending frequency, band order, symbol order) | consecutive entries `name[0..k]`, adapter folds into a list in the order the README states |
| tolerance (5 sigma Cramer-Rao basis, `tol`; `tol_tight` with `--tight`) | applied by `check.py`, never by the adapter; the adapter must not know tolerances |
| informational metrics (`tol: None`) | reported, not checked |
| missing metric | failure with `--require-all`; conformance always passes it |
| finite numeric values only | `MeasurementOutput.values` is Float64; NaN or Infinity is an engine bug caught at the adapter |
| `drop_*` fixtures | the file already contains the break (removed samples, or exact zeros): the adapter runs the `discontinuity` measure on it, with no event injected, and checks `discontinuity_indices`, `phase_jump_rad` and `zero_runs` against the exact known values; a separate test feeds the same removal as a `known` loss event and checks the reset behaviour of section 2.4 |
| `.symbols` side files | read by the adapter only to count errors for `ber`/`bit_errors`, as `numpy_backend.py` does; not part of the sample stream |

Matrix executed per release and in the pre-merge gate for the DSP packages: every available backend (`ts`, `wasm`, `wasm-simd`,
and `native` on a Node job) times block size in {65536, 4096, 1000} (1000 is deliberately not a power of two and not a
divisor) times transport in {inline, worker-sab, worker-transfer} times format in {cf32, cs16, cs8, cu8} (as the fixture provides) times FIR precision in {standard, high} for the fixtures that contain a `fir` block.
The SigMF reader has its own cells: one valid file per supported `core:datatype` and one rejection per row of the section 2.3 table. A result is one JSON per cell; the cell fails when
`check.py` exits non-zero. Failures that appear only in one cell are findings, not retries: rerun that cell alone and
record both outcomes.

The `ts` backend is checked against `numpy_backend.py`'s own passing run as a harness sanity step; if `ts` fails a tolerance
that NumPy passes, the defect is in the estimator, not the fixture. Per the README, tolerances are not loosened to pass.

### 7.3 Kernel level (not covered by `check.py`)

`check.py` judges measurements. Kernel error is judged separately against the float64 SciPy reference in `expected.rfxf`
(`DESIGN.md` section 10 and 13): FFT f32 relative to peak under 2e-7 up to N = 65536; FIR, decimation, NCO and conversion
about 4e-8 relative to peak; spectrum within 9e-6 dB. Budgets are per kernel and per backend in `conformance/budgets.json`.
rustfft is judged on the same budgets, which is what makes "pending Ted's freeze" a data question: the freeze needs these
numbers on all three Rust targets.

Properties (fast-check, every backend): Parseval, linearity, shift theorem, impulse responses, NCO identity at f=0 and under mix f then -f, block-split equality for stateful kernels, conversion endpoints
(cs8 `-128 -> -1`, `127 -> 127/128`; cs16 `-32768 -> -1`; cu8 `0 -> -1`, `255 -> 1`), and NCO phase after a known loss equal to phase after running and discarding the same count. Discontinuity properties (section 2.4): after any event every stateful block's output equals the output of a freshly constructed block on the
post-event samples; an unknown loss never yields `validity.coherent === true` until a full warm-up; no output ever contains samples the source did not deliver (zero-fill detector: feed a stream with a loss event and assert the output sample count and zero-run count). Calibration properties: no output has a `dbm` field or a unit `dBm` unless `calibration.state === 'applied'`; the offset equals `offsetDb` exactly; validity is revoked by a retune out of range, a gain change and an unknown centre.
Reproducibility properties: `parseGraph(serializeGraph(g))` is the identity, `graphHash` is stable, a rerun from a manifest is byte-identical on the same backend.

**Independent validation of both FIR precision modes (Q9).** Each mode is judged against references that share no code with the engine:

| Check | `standard` | `high` |
|---|---|---|
| float64 reference | `scipy.signal.lfilter(taps, [1], x)` on the exact f32 input, f64 throughout; budget about 4e-8 relative to peak, per backend, from measurement (this is the existing budget) | same reference; budget is the f32 output rounding only: 0.5 ulp of the exact result, about 6e-8 relative to each sample, plus negligible accumulation error. Stored in `budgets.json` after measurement |
| exact reference | a second reference with exact rational (`fractions.Fraction`) accumulation on 1000 sampled output indices, independent of NumPy summation order | same, with the stricter budget |
| adversarial input | a filter with alternating-sign taps and a large DC-cancelling pair, where f32 accumulation shows measurable error | `high` must be at least 10 times closer to the exact value than `standard` on the same input, or the mode is not delivering what it promises |
| chunking | output identical for any block split (fixed summation order per kernel) | identical for any block split |
| precision witness | Rust `standard` reports `precision.fir: 'f32'` in capabilities and the test asserts the error is not below the f64 floor (it is f32) | asserts `firHigh: 'f64'` and that a long-tap case (65535 taps, constant 1/65535 taps on a constant input) accumulates without the f32 loss |

Both modes run the fixture matrix (section 7.2); the `high` cells use the tight tolerance. A mode that exists on one backend and not another is `BackendIncompatible` at compile.

### 7.4 Validation matrix rows and mutation testing for production DSP

The rftk validation discipline (`docs/validation/README.md`: a row per export with source, evidence, tolerance, status; Verified only with named independent evidence) and the mutation policy (`docs/validation/MUTATION.md`, branch `research/mutation-pilot`; StrykerJS, per-file ratchet on raw, adjusted and
unresolved scores, equivalents with a one-line proof) extend to the new packages as follows. `MUTATION.md` is not in this branch's base, so the extension below is written here and moves into that file when the pilot merges.

**Matrix rows.** Every production DSP export gets a row in `docs/validation/matrix.json` (schema v2, `kind: 'export'`, `area: 'dsp'`): `createFileSource`, `createSyntheticSource`, `createSigmfSource`, `convert`, `nco-mix`, `fir`, `fir-design`, `fft`, `spectrum`, each measurement kind, `graphHash`, `serializeGraph`, `latencyProfile`, calibration application, and the backend selection function. A row's `evidence` entries are:

- `reference` evidence: fixture ids from `reference/fixtures/manifest.json` with the expectation basis (closed form or mpmath) and the `check.py` result at the tight tolerance, per backend;
- `test` evidence: a named test with `independent: true` and a published or analytical origin (SciPy float64 reference, Harris 1978 window constants, the SigMF schema for the reader, RFC 8785 vectors for canonical JSON);
- for kernels, the `budgets.json` entry and the measured error.

Rust kernels have rows too. New schema field (needs a `schemaVersion` bump to 3, additive): `implementations: [{ backend: 'ts' | 'wasm' | 'wasm-simd' | 'native', artifact: string, status }]`. The row's status is the **minimum** across implementations: a function is Verified only when `ts`, `wasm`, `wasm-simd` and `native` each pass the same fixtures and budgets. Rust-only symbols with no TS export (the raw wasm exports,
the crate API) are `internal` and carry no row, but the kernel they implement does. The gate checks that every exported kernel name in the TS registry has a row and that every row's `fixtures` ids exist in the manifest.

**Mutation testing, TypeScript.** The existing Stryker setup extends to `@rftk/dsp`, `@rftk/iq-sources` and the TS backend with the same scores and the same ratchet (90 percent adjusted now, 95 long term). Diagnostic-only classification is unchanged. Killing tests take expected values from the fixtures or SciPy, never from the code under test. Units that exist because of this design get named killers: cs8 `/128` versus `/127`, the asymmetric rail,
the `null` versus 0 centre frequency, `core:sample_start` versus `core:offset`, a known versus unknown loss, `coherent` set or cleared, `dbm` present only when calibrated, `standard` versus `high` accumulation.

**Mutation testing, Rust kernels (cargo-mutants).** `cargo mutants` runs per crate on `crates/rftk-dsp` with the kernel test suite and the golden fixtures as the oracle:

| Item | Rule |
|---|---|
| Command | `cargo mutants --package rftk-dsp --test-tool nextest --in-place --json` through `hq/tooling/run-bounded.mjs`; file-scoped `--file` runs per PR for changed kernel files |
| Oracle | the Rust unit tests plus a `cargo test` integration suite that loads the reference fixtures and checks the section 7.3 budgets; the same fixtures that judge the TS backend, so a Rust mutant that the TS fixtures would also catch is killed there too |
| Score | caught / (caught + missed), `unviable` and `timeout` handled as in Stryker (timeouts count as caught, unviable excluded); raw and adjusted as in `MUTATION.md`; ratchet file `docs/validation/mutation-scores-rust.json`, same `--update` rule (raise only) |
| Equivalents | `mutation-equivalents-rust.json` with file, mutant text, line and a one-line proof; not a blanket skip. Bit-exact-insensitive spots (a loop bound whose last iteration writes padding that the output never reads) need the proof |
| Excluded | generated bindings and the wasm-bindgen glue; `#[cfg(test)]`; `Debug` impls; benchmark code. A skip attribute needs a comment naming why |
| SIMD paths | cargo-mutants runs on the host target. The `simd128` code is mutated through a `wasm32` build run under a wasm test runner (`wasm-bindgen-test` in Node), because the native build compiles the scalar path; the `native` target mutates the `target-cpu` default code. Each target reports separately; a kernel is not counted covered by mutating only one target |
| Cost | whole-crate runs are scheduled nightly or weekly on Venus (no hosted CI), per-PR runs only on changed files, as in the TS policy |
| Finding rule | a surviving non-equivalent mutant in a Verified kernel is a finding: add a named test, prove equivalence, or downgrade the row |

**Release gate.** Nothing is promoted to Stable (section 9) until its matrix row is Verified for all implementations and both mutation ratchets hold for the files it touches.

## 8. Errors, lifecycle and resource limits

### 8.1 Errors

```ts
export type DspErrorCode =
  | 'InvalidGraph' | 'InvalidParameter' | 'UnsupportedFormat' | 'UnsupportedOperation'
  | 'BackendUnavailable' | 'BackendIncompatible' | 'ResourceLimitExceeded' | 'ExperimentalConfiguration'
  | 'ReconfigurationRequired' | 'SourceFailed' | 'DeviceError' | 'Overrun' | 'Disposed' | 'InternalError'
  | 'CalibrationInvalid';                      // calibration record malformed; an out-of-validity calibration is a status, not an error
export class DspError extends Error {
  readonly code: DspErrorCode; readonly blockId?: string; readonly recoverable: boolean; readonly cause?: unknown;
}
```

Rules: construction and `reconfigure` errors reject the promise (nothing started or the old plan keeps running); a
running-stream error goes to `pipe.errors` and sets state `'failed'`. Data loss is **not** an error: it is a counter and a
`discontinuity` marker. Rust code never panics across the boundary; sizes and pointers are validated in TS first (design choice in
`DESIGN.md` section 5) and the Rust side returns a status code that TS maps to `DspError`. Kernels do not throw in the hot
path.

### 8.2 Lifecycle

```
Source:   created -> started -> stopped -> disposed          (stop idempotent; dispose implies stop)
Pipeline: compiled -> attached -> running -> stopped -> disposed        failed reachable from attached/running
          stopped -> running again is allowed (resets stream position, keeps plan and memory)
Engine:   ready -> disposed       (disposing an engine disposes pipelines it created)
```

`start()` order: backend memory allocated and rings created (at compile), kernels warmed with one zero block, then source
started. `stop()` order: source stopped first, the ring drained (`drain: true` default, `false` to discard), kernels finished,
final outputs flushed, `stats` frozen. `dispose()` terminates the Worker, releases wasm memory and addon handles, rejects
pending calls with `Disposed`. Each object offers `[Symbol.asyncDispose]`. After dispose every method rejects with
`Disposed`; double dispose is a no-op. An `AbortSignal` option on `attach`, `start` and `reconfigure` is honoured.

### 8.3 Resource limits and release performance profiles (Q10)

```ts
export interface ResourceLimits {
  maxMemoryBytes: number;          // backend arena plus rings plus output pools; default 512 MiB browser, 2 GiB native
  maxFftSize: number;              // default 2^20
  maxBlockSamples: number;         // default 2^20
  maxChannels: number;             // default 3 browser, 7 native at 20 MS/s; the experimental threshold is the table below, not this field alone
  maxBlocks: number;               // default 64
  ringSlots: number;               // default 4, max 64
  maxOutputRateHz: number;         // spectrum and waterfall rows per second, default 60
}
```

All memory is computed at compile and allocated once. The compiler reports `info.memoryBytes` and rejects with
`ResourceLimitExceeded` before allocating. Wasm memory is created with a fixed `maximum` (no `grow`).

**Release performance profiles are defined by workload x backend x sample rate.** Not by a channel count alone and not by a single number.
A **workload** is a named graph (the benchmark scenarios `chain`, `full`, `wf_chan`, `ch4`, `ch8` are the starting set, and each release lists its workloads). A **cell** is one workload on one backend at one rate.
A cell is **Supported** only when all hold in a sustained run (10 minutes, queue 4), which is decision criterion 3 of `DESIGN.md`: real-time factor under 0.5, zero lost samples, zero late blocks, one thread. It is **Experimental** when it loses nothing but fails the headroom rule (RTF 0.5 up to 0.9). It is **Unsupported** when it loses samples or the RTF is 0.9 or more. The harness records no late-block counter; a late block is a block whose processing time exceeds its block period (`procMs.max` against `blockPeriodMs`), and every Supported cell within 15 percent of the RTF threshold is marked `confirm`.
The correction to revision 1: it said "more than 4 channelised outputs in a browser or more than 8 native"; the measured cells put **4 browser channels and 8 native channels at 20 MS/s on the experimental side** (browser `ch4` RTF 0.63 to 0.84, native `ch8` 0.84), so the thresholds are **at** four and **at** eight, not above.

Classification from the idle-machine package (2026-12-14, `results/comparison.md` section 9), rustfft 6.4.1 builds, Brave worker for `ts`/`wasm`/`wasm-simd`, native binary for `native`. **The package never got an idle machine for its main runs** (section 9.1): the figures are RTF from the `perf.mjs all` run, which started idle (CPU mean 5.5 percent, max 11.1) and covers `chain_u8`, `full`, `wf_chan` and `ch4` at 4 s per cell, with `chain_i8` and `ch8` (and a second reading of every other cell) from the full matrix at 10 s per cell on a machine at 62 to 100 percent CPU. Load can only raise RTF and loss, so a cell that passes under load passes idle; a cell that fails under load may pass idle. A late block is a block whose processing time exceeds its block period (`procMs.max` against `blockPeriodMs`); the harness records no separate counter, and every Supported cell below has p99 under the period. No cell has a 10 minute sustained run on an idle machine, so "Supported" here means the criteria hold in the matrix cell and the sustained run is still owed. A trailing `confirm` marks a cell that is within 15 percent of the RTF threshold (0.5, or 0.9 for Unsupported) or that fails only under load; it is decided by an idle run:

| Workload | Rate MS/s | `ts` | `wasm` | `wasm-simd` | `native` |
|---|---|---|---|---|---|
| `chain`, `full` | 2.4 and 8 | Supported | Supported | Supported | Supported |
| `chain` | 20 | Supported (0.49 confirm; `chain_i8` 0.61 loaded: Experimental confirm) | Supported (0.23) | Supported (0.18) | Supported (0.14) |
| `full` | 20 | Experimental (0.51 confirm) | Supported (0.14) | Supported (0.07) | Supported (0.04) |
| `wf_chan` | 2.4 and 8 | Supported (0.39 at 8) | Supported | Supported | Supported |
| `wf_chan` | 20 | Unsupported (0.94 confirm) | Supported (0.35) | Supported (0.22) | Supported (0.14) |
| `ch4` | 2.4 | Supported (0.25) | Supported | Supported | Supported |
| `ch4` | 8 | Experimental (0.75) | Supported (0.35) | Supported (0.24) | Supported (0.16) |
| `ch4` | 20 | Unsupported (loses 33M) | **Experimental** (0.83 confirm) | **Experimental** (0.57 confirm) | Supported (0.40) |
| `ch8` | 2.4 | Supported (0.48 loaded, confirm) | Supported (0.27) | Supported (0.15) | Supported (0.10) |
| `ch8` | 8 | Unsupported (loses 47M, loaded) | Experimental (0.68 loaded, confirm) | Experimental (0.57 loaded, confirm) | Supported (0.41 loaded) |
| `ch8` | 20 | Unsupported (loaded) | Unsupported (loses 77M, loaded) | Unsupported (loses 21M, loaded) | **Experimental** (0.89 loaded with 1M lost; 0.84 earlier with none; confirm) |

Changes from the previous table: native `ch4` at 20 MS/s is now Supported (0.40, it was 0.43 confirm; the loaded rerun read 0.55 and is not used because load only inflates), `wasm` `wf_chan` at 20 is Supported with the marker removed (0.35 idle-start, 0.40 loaded), `wasm-simd` `ch8` at 8 moves from Supported (0.49 confirm) to Experimental (0.57 loaded, confirm), `ts` `ch8` at 2.4 moves from Experimental (0.52) to Supported (0.48 confirm). Every other cell keeps its class and gets new numbers. The two cells Ted decided are unchanged: **4 browser channels and 8 native channels at 20 MS/s stay Experimental**. Browser `ch4` at 20 MS/s ran at RTF 0.57 (`wasm-simd`) and 0.83 (`wasm`); native `ch8` at 20 MS/s did not reach the promotion rule (RTF under 0.5, zero lost, zero late blocks) in any run.

Ted's decision, exactly: **four browser receivers and eight native receivers at 20 MS/s are experimental.** They compile only with `allowExperimental: true`, then set `info.experimental = true` and emit an `ExperimentalConfiguration` warning.
The profile table is the single source: `@rftk/dsp` ships it as data (`release-profiles.json`, regenerated from the benchmark run, never edited by hand), and the compiler looks up the cell for the graph's workload class (the compiler classifies a graph by its block set and channel count) and the chosen backend and rate; an unlisted combination is
Experimental by default, never silently Supported. Transfer transport cells are all "unmeasured" (section 6.3) until a transfer harness exists. The idle-machine package (section 9 of `comparison.md`) re-derived what the machine allowed; the table above is not frozen until a sustained idle run decides the remaining `confirm` cells.

## 9. Versioning, stability tiers and deferred work

Versioning. Packages follow semver and are released together with one `apiLevel` integer exported by `@rftk/dsp-types` and
checked by backends (`abi`) and by `GraphSpec.schema` (`rftk-dsp-graph/1`). Wasm artifacts and addon prebuilds carry the
`abi` they were built for; a mismatch is `BackendIncompatible`, not undefined behaviour. The TS API is the contract; the
Rust crate API and the raw wasm exports are internal and may change in any release. `rftk` (analytical) versions
independently and is never forced to bump by a DSP change.

| Tier | Contents | Promise |
|---|---|---|
| Stable (v1) | `IqSource`, `IqSink`, `IqFrame`, `StreamEvent`, `IqStreamInfo`, formats cf32/cs16/cs8/cu8 and their scaling (section 2.1.1); `GraphSpec` blocks `convert`, `nco-mix`, `fir` (both precisions), `fir-design` (lowpass), `fft`, `spectrum`; the graph document and `RunManifest`; `Validity`, `MeasurementQuality`, `CalibrationInfo`; output types; `Engine`, `DspBackend`, `detectBackends`; errors; `PipelineStats`; `ts`, `wasm`, `wasm-simd` backends; latency profiles; the fixture conformance contract; file, synthetic and SigMF (v1 reader) sources | semver; a break needs a major and a changelog |
| Experimental | `native` backend (the napi-rs addon is the first native deployment, Q4, and stays Experimental until its prebuilds pass the full matrix and `cargo-mutants` ratchet); `waterfall`, `channelizer`, `demod`, and the measurement kinds `digital-receiver`, `cfo-phase`, `iq-imbalance`, `am-metrics`, `fm-metrics`; hardware adapters; `reconfigure` with `carry`; the transferable transport (supported, performance claims unmeasured); every Experimental cell of section 8.3, including 4 browser and 8 native channels at 20 MS/s; `sdr-*` packages | may change in a minor with a changelog entry; marked in docs and `info.experimental`; promoted when conformance and (for hardware) a hardware test pass |
| Internal | Rust crate API, wasm exports, `KernelSet` details | no promise |

Promotion rule: a measurement or block moves to Stable when it has a fixture family in `check.py`, passes it on every
backend at the tight tolerance, has a Verified matrix row for every implementation, and meets the mutation ratchet for TS and Rust (section 7.4). This follows the rftk rule that nothing is Verified on
agreement with a consumer.

Deferred: fused whole-graph execution in one Rust call (call overhead is already nanoseconds); relaxed SIMD and FMA
(cross-engine rounding breaks repeatability); multi-thread kernels and several Workers per pipeline (needs a deterministic
reduction order); transmit support of any kind (no TX type exists, a change needs its own review); real-valued and audio
sources, SigMF `cf64`, SigMF writing, SigMF Collections and non-conforming datasets; auto-gain and DC-removal helpers; hardware testing (`HARDWARE-TEST-PLAN.md`); Safari and Firefox
hardware access; porting analytical functions to Rust; third-party block plugins (Q2: the graph is closed in v1 so conformance covers everything that can run; a later `registerBlock` must require an error budget, a matrix row and mutation testing).

## 10. Decisions and remaining open items

Revision 1 posed ten questions. Ted decided them; the answers are recorded here and applied in the sections named.

| Q | Decision | Where applied |
|---|---|---|
| Q1 | Separate packages in one monorepo (`rftk`, `@rftk/dsp*`, `@rftk/iq-sources`, each `@rftk/sdr-*`). The analytical toolkit installs with no WASM, USB or native prebuilds | section 1 rule 4 |
| Q2 | The graph is a fixed set of conformance-tested blocks in v1; no third-party registration | sections 3, 9 |
| Q3 | Reset stateful blocks on any discontinuity; preserve NCO phase only when the count is known and permits it; model unknown and known loss, retunes, seeks, several events at one boundary; never zero-fill; an unknown discontinuity never appears as a phase-coherent measurement; outputs carry a validity flag | section 2.4, 4.4 |
| Q4 | Native Node addon (napi-rs) first; standalone process later behind `IqSource` | section 6.4 |
| Q5 | RustFFT 6.4.1 on all Rust targets, confirmed 2026-12-14 (faster at every size on native, WASM scalar and WASM SIMD; accuracy equal within sampled-bin noise); keep the TS radix-2 and the naive DFT as independent references | sections 5, 7.3 |
| Q6 | Signed integers: cs8 `/128`, cs16 `/32768`; cu8 keeps `(b - 127.5) / 127.5`. Every full-scale and spectral-density convention is documented | sections 2.1.1, 4.2, `reference/README.md` |
| Q7 | SigMF reading in v1 (spec v1.2.6), with the corrected mapping; unknown centre frequency is `null` plus a flag, never 0 | section 2.3 |
| Q8 | Shared memory is primary; transferable buffers are a supported fallback; performance claims about it are conditional on measurement | section 6.3 |
| Q9 | Float32 default; Float64 for oscillator phase, spectral accumulation and measurement estimators; `fir` precision `high` with f64 accumulation; both modes validated independently | sections 4.1, 7.3 |
| Q10 | Release performance profiles by workload x backend x rate; 4 browser and 8 native channels at 20 MS/s are experimental | sections 6.6, 8.3 |

Remaining open items (none block writing code against this document):

1. **Idle-machine run still owed.** The 2026-12-14 package found no idle window for its FFT, matrix and latency runs (CPU 62 to 100 percent from other sessions; `comparison.md` section 9.1). The RustFFT choice (Q5) is settled by the size of the margin and by paired runs. The `confirm` cells of section 8.3, the latency presets of section 6.6 and the baseline noise band (`baselines/quick-rustfft-loaded.json` is not a usable gate, bands 92 to 195 percent) wait for a run that starts idle and is sampled during the run, with a 10 minute sustained run for each Supported cell.
2. **Experimental promotion.** Four browser and eight native channels at 20 MS/s stay Experimental: browser `ch4` read RTF 0.57 (`wasm-simd`) and 0.83 (`wasm`), native `ch8` 0.89 loaded (0.84 earlier); none reached RTF under 0.5 with zero lost and zero late blocks.
3. **Transferable path.** Needs a transfer variant of the benchmark worker before any rate other than "works" can be claimed; the provisional 16384-sample minimum block is unmeasured.
4. **Native addon overhead.** Unmeasured (section 6.4).
5. **cargo-mutants pilot** on `rftk-dsp` (section 7.4): the first run sets the baseline ratchet and may show that the SIMD wasm path needs a separate runner.
6. **Calibration source of truth.** Section 4.3 defines the record; whether the SDR adapters or the application supplies the first calibrations is for the `sdr-*` package designs.
7. **Bench generator.** Done 2026-12-14: `bench/fixture.ts` now writes `i8` as `round(128 x)` clamped to -128..127, matching section 2.1.1 and `reference/README.md`; the bench has no `cs16` quantiser (no 16-bit stream is generated), and the reference generator already uses `/32768`. Fixtures were regenerated; the `i8` cells now carry the new input.
