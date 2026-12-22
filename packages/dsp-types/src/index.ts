/** @rftk/dsp-types: contract types for the rftk DSP engine (API.md revision 2, phase 1 subset). Experimental. */

/** Binary interface version shared with the Rust crate (`rftk_dsp::ABI_VERSION`). A mismatch is `BackendIncompatible`. */
export const ABI_VERSION = 1;
export const GRAPH_SCHEMA = 'rftk-dsp-graph/1';
export const RUN_SCHEMA = 'rftk-dsp-run/1';

export type IqFormat = 'cf32' | 'cs16' | 'cs8' | 'cu8';
export const IQ_FORMATS: readonly IqFormat[] = ['cf32', 'cs16', 'cs8', 'cu8'];
export type Hz = number;
export type WindowName = 'rect' | 'hann' | 'blackman-harris-4';
export type FirPrecision = 'standard' | 'high';
export type Averaging = { mode: 'none' } | { mode: 'linear'; frames: number } | { mode: 'exp'; alpha: number } | { mode: 'peak-hold' };
export type Detector = 'power-average' | 'log-average' | 'sample' | 'peak';

export type IqData = Float32Array | Int16Array | Int8Array | Uint8Array;

export interface IqStreamInfo {
  readonly format: IqFormat;
  readonly sampleRateHz: Hz;
  readonly centerFrequencyHz: Hz | null;
  readonly label?: string;
}

export type HardwareSettings = Readonly<Record<string, number | string | boolean>>;

export type StreamEvent =
  | { kind: 'loss'; count: 'known'; lostSamples: bigint; cause: 'overrun' | 'usb-drop' | 'file-gap' | 'ring-overflow' }
  | { kind: 'loss'; count: 'unknown'; minLostSamples?: bigint; cause: 'overrun' | 'usb-drop' | 'ring-overflow' | 'unknown' }
  | { kind: 'seek'; toSample: bigint; indexAuthoritative: boolean }
  | { kind: 'retune'; centerFrequencyHz: Hz | null }
  | { kind: 'gain-change'; hardware: HardwareSettings }
  | { kind: 'rate-change'; sampleRateHz: Hz }
  | { kind: 'end' };

export interface IqFrame {
  readonly data: IqData;
  /** Complex samples; must equal data.length / 2. */
  readonly count: number;
  /** Stream sample index of the first sample; a bigint, never a number. */
  readonly startSample: bigint;
  readonly arrivalNs?: bigint;
  readonly events?: readonly StreamEvent[];
  release?(): void;
}

// ---- graph -----------------------------------------------------------------------------------------------------------
export type BlockSpec =
  | { id: string; kind: 'convert' }
  | { id: string; kind: 'nco-mix'; freqHz: Hz; phaseRad?: number }
  | { id: string; kind: 'fir'; taps: number[]; decimation?: number; precision?: FirPrecision }
  | { id: string; kind: 'spectrum'; size: number; window: WindowName; averaging: Averaging; detector: Detector };

export interface ResourceLimits {
  maxMemoryBytes: number;
  maxFftSize: number;
  maxBlockSamples: number;
  maxBlocks: number;
  maxTaps: number;
  maxDecimation: number;
  maxSampleRateHz: number;
}
export const DEFAULT_LIMITS: ResourceLimits = {
  maxMemoryBytes: 512 * 1024 * 1024,
  maxFftSize: 1 << 20,
  maxBlockSamples: 1 << 20,
  maxBlocks: 64,
  maxTaps: 1 << 16,
  maxDecimation: 1 << 16,
  maxSampleRateHz: 1e9,
};

export interface GraphSpec {
  schema: typeof GRAPH_SCHEMA;
  blocks: BlockSpec[];
  edges: Array<{ from: string; to: string }>;
  outputs: string[];
  options?: { blockSamples?: number; limits?: Partial<ResourceLimits> };
  seeds?: Record<string, number>;
}

// ---- backends and manifest -------------------------------------------------------------------------------------------
export type BackendId = 'ts' | 'wasm' | 'wasm-simd' | 'native';
export interface BackendCapabilities {
  readonly id: BackendId;
  readonly abi: number;
  readonly fftBackend: 'ts-radix2' | 'rustfft';
  readonly fftVersion?: string;
  /** 'pow2' = only power-of-two FFT sizes (explicitly rejected otherwise); 'any' = every size >= 2. */
  readonly fftSizes: 'pow2' | 'any';
  readonly maxFftSize: number;
  readonly precision: { nco: 'f64'; fir: 'f32'; firHigh: 'f64'; fft: 'f32'; accumulator: 'f64' };
}

/** Section 3.2: what actually ran. Sample counters are serialised with the bigint tag (see `stringifyJson`). */
export interface RunManifest {
  readonly schema: typeof RUN_SCHEMA;
  readonly graph: GraphSpec;
  readonly graphSha256: string;
  readonly apiLevel: number;
  readonly backend: {
    readonly id: BackendId;
    readonly abi: number;
    readonly fftBackend: 'ts-radix2' | 'rustfft';
    readonly fftVersion?: string;
    readonly precision: BackendCapabilities['precision'];
    /** Why this backend ran: 'forced' or the fallback chain that led here. */
    readonly selection: { requested: string; reason: string };
  };
  readonly source: { label?: string; format: IqFormat; sampleRateHz: Hz; centerFrequencyHz: Hz | null; inputSha256?: string };
  readonly calibration: { state: 'uncalibrated' };
  readonly counters: {
    readonly framesProcessed: bigint;
    readonly samplesProcessed: bigint;
    readonly firstSample: bigint | null;
    readonly nextSample: bigint | null;
    readonly discontinuities: bigint;
    readonly lostSamplesKnown: bigint;
    readonly unknownLossEvents: bigint;
    readonly spectraEmitted: bigint;
  };
}

export interface SpectrumFrame {
  readonly kind: 'spectrum';
  readonly blockId: string;
  readonly segment: number;
  /** Input sample indices of the first and last decimated sample used (inclusive). */
  readonly firstSample: bigint;
  readonly lastSample: bigint;
  readonly sampleRateHz: Hz;
  readonly binCount: number;
  readonly binWidthHz: Hz;
  readonly enbwBins: number;
  readonly window: WindowName;
  /** dBFS per bin, FFT order (DC at index 0). */
  readonly dbfs: Float32Array;
  readonly framesAveraged: number;
  readonly contiguous: boolean;
  readonly validity: { coherent: true; segment: number };
  readonly calibration: { state: 'uncalibrated' };
  /** True when any decimated sample in this spectrum was produced while the FIR still held zero history from a reset. */
  readonly warmup?: boolean;
  /** RF centre of the segment this spectrum belongs to; null = unknown. Spectra of different centres are never combined. */
  readonly centerFrequencyHz?: Hz | null;
}

/** Why a segment began (a subset of the API 2.4 Validity.reason, plus 'unexplained-gap' for an inferred unknown loss). */
export type SegmentReason = 'start' | 'known-loss' | 'unknown-loss' | 'seek' | 'retune' | 'gain-change';

/** One processing segment: a run of samples between two resets. Everything a consumer needs to find the first valid output. */
export interface SegmentRecord {
  readonly segment: number;
  readonly reason: SegmentReason;
  /** Every event at the opening boundary, in order (several can share one boundary; the reset happens once). */
  readonly events: readonly StreamEvent[];
  readonly startSample: bigint;
  /** 'phase0': NCO re-anchored at the first sample. 'index': phase is the exact function of the stream index (R2). */
  readonly ncoAnchor: 'phase0' | 'index';
  readonly centerFrequencyHz: Hz | null;
  /** Input index of the first decimated output of this segment (decimation grid resynchronised). */
  readonly firstOutputSample: bigint;
  /** Input index of the first output computed from a full FIR history (no zero-history warmup). */
  readonly firstValidOutputSample: bigint;
  /** firstSample of the first non-warmup spectrum; null until one is emitted. */
  firstValidSpectrumSample: bigint | null;
  /** What the opening boundary threw away from the previous segment. */
  readonly discarded: { spectra: number; fftFrames: number; windowSamples: number; inputSamples: bigint };
}

/** Result of the end-of-stream event: the declared partial-frame policy is 'discard' (nothing is invented or zero-padded). */
export interface EndReport {
  readonly policy: 'discard';
  readonly discardedFftFrames: number;
  readonly discardedWindowSamples: number;
  /** Input samples whose only possible use was the unfinished spectrum. */
  readonly discardedInputSamples: bigint;
}

// ---- errors ----------------------------------------------------------------------------------------------------------
export type DspErrorCode =
  | 'InvalidGraph'
  | 'InvalidParameter'
  | 'UnsupportedFormat'
  | 'UnsupportedOperation'
  | 'MalformedFrame'
  | 'BackendUnavailable'
  | 'BackendIncompatible'
  | 'ResourceLimitExceeded'
  | 'ExperimentalConfiguration'
  | 'ReconfigurationRequired'
  | 'SourceFailed'
  | 'Disposed'
  | 'InternalError';

export class DspError extends Error {
  readonly code: DspErrorCode;
  readonly blockId?: string;
  constructor(code: DspErrorCode, message: string, blockId?: string) {
    super(`${code}: ${message}`);
    this.name = 'DspError';
    this.code = code;
    if (blockId !== undefined) this.blockId = blockId;
  }
}

// ---- reversible bigint serialisation ---------------------------------------------------------------------------------
/** A bigint is written as `{"$bigint":"<decimal>"}`: an object, so it cannot collide with any plain string value. */
export interface TaggedBigint {
  $bigint: string;
}

export function tagBigint(v: bigint): TaggedBigint {
  return { $bigint: v.toString(10) };
}
export function untagBigint(v: unknown): bigint {
  if (typeof v === 'object' && v !== null && Object.keys(v).length === 1 && typeof (v as TaggedBigint).$bigint === 'string') {
    const s = (v as TaggedBigint).$bigint;
    if (/^-?(0|[1-9][0-9]*)$/.test(s)) return BigInt(s);
  }
  throw new DspError('InvalidParameter', 'not a tagged bigint');
}

/** JSON.stringify that tags every bigint and rejects NaN and Infinity (not representable in JSON). */
export function stringifyJson(value: unknown, space?: number): string {
  return JSON.stringify(
    value,
    (_k, v: unknown) => {
      if (typeof v === 'bigint') return tagBigint(v);
      if (typeof v === 'number' && !Number.isFinite(v)) throw new DspError('InvalidParameter', 'NaN and Infinity cannot be serialised');
      return v;
    },
    space,
  );
}
/** Inverse of `stringifyJson`: restores every tagged bigint. */
export function parseJson<T = unknown>(text: string): T {
  return JSON.parse(text, (_k, v: unknown) => {
    if (typeof v === 'object' && v !== null && !Array.isArray(v)) {
      const keys = Object.keys(v);
      if (keys.length === 1 && keys[0] === '$bigint') return untagBigint(v);
    }
    return v;
  }) as T;
}

export * from './calibration.js';
