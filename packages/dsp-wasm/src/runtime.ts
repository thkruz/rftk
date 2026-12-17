import {
  ABI_VERSION,
  type BackendCapabilities,
  DspError,
  type DspErrorCode,
  type EndReport,
  type IqFormat,
  type StreamEvent,
} from '@rftk/dsp-types';
import {
  bitsToF64,
  COUNTER_WORDS,
  decodeCounters,
  decodeEnd,
  decodeSegment,
  END_WORDS,
  encodeEvents,
  SEGMENT_WORDS,
  SPECTRUM_META_WORDS,
  type WireCounters,
  type WireSegment,
  wordsOf,
} from './wire.js';

/**
 * Checked wrapper over the `rftk-dsp-wasm` exports. Offsets into WASM memory are private to this file: callers pass typed arrays
 * in and get copies out. Every length is checked here before it reaches the module, and the module checks it again against
 * its own registry of allocations (crates/rftk-dsp-wasm/src/lib.rs).
 */

const MAX_EVENT_BYTES = 64 * 32;
export type WasmVariant = 'wasm' | 'wasm-simd';

const FORMAT_CODE: Record<IqFormat, number> = { cf32: 0, cs16: 1, cs8: 2, cu8: 3 };
const WINDOW_CODE = { rect: 0, hann: 1, 'blackman-harris-4': 2 } as const;
const BYTES_PER_SAMPLE: Record<IqFormat, number> = { cf32: 8, cs16: 4, cs8: 2, cu8: 2 };
const COMPONENT_BYTES: Record<IqFormat, number> = { cf32: 4, cs16: 2, cs8: 1, cu8: 1 };
const ERROR_CODES: Record<number, DspErrorCode> = {
  [-1]: 'InvalidParameter',
  [-2]: 'ResourceLimitExceeded',
  [-3]: 'ResourceLimitExceeded',
  [-4]: 'Disposed',
  [-5]: 'UnsupportedFormat',
  [-6]: 'ResourceLimitExceeded',
  [-7]: 'MalformedFrame',
  [-8]: 'BackendIncompatible',
  [-9]: 'ReconfigurationRequired',
  [-10]: 'SourceFailed',
};

/** Smallest valid module that uses a v128 type: validates only when the engine supports WASM SIMD. */
const SIMD_PROBE = new Uint8Array([
  0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 0, 1, 123, 3, 2, 1, 0, 10, 10, 1, 8, 0, 65, 0, 253, 15, 253, 98, 11,
]);
export const engineSupportsSimd = (): boolean => {
  try {
    return WebAssembly.validate(SIMD_PROBE);
  } catch {
    return false;
  }
};

interface Exports {
  memory: WebAssembly.Memory;
  rfw_abi(): number;
  rfw_capabilities(): number;
  rfw_limit(w: number): number;
  rfw_check_abi(a: number): number;
  rfw_alloc(n: number): number;
  rfw_free(p: number): number;
  rfw_last_error(p: number, cap: number): number;
  rfw_build_info(p: number, cap: number): number;
  rfw_pipeline_new(cfg: number, taps: number, n: number): number;
  rfw_pipeline_free(h: number): number;
  rfw_process(h: number, p: number, n: number, start: bigint): number;
  rfw_push(h: number, p: number, n: number, start: bigint, ev: number, evLen: number): number;
  rfw_set_center(h: number, has: number, hz: number): number;
  rfw_segment_count(h: number): number;
  rfw_segment_get(h: number, idx: number, dst: number): number;
  rfw_counters(h: number, dst: number): number;
  rfw_end_report(h: number, dst: number): number;
  rfw_out_count(h: number): number;
  rfw_out_pop(h: number, dst: number, cap: number, meta: number): number;
  rfw_captured_len(h: number): number;
  rfw_captured_copy(h: number, dst: number, cap: number): number;
  rfw_captured_take(h: number, dst: number, cap: number): number;
  rfw_nco_phase(h: number): number;
  rfw_convert(fmt: number, src: number, n: number, dst: number, cap: number): number;
  /** Optional: absent in artifacts built before per-call formats existed. */
  rfw_set_format?(h: number, format: number): number;
  /** Optional: absent in artifacts built before the estimator existed. */
  rfw_estimate_tones?(src: number, n: number, count: number, dst: number, cap: number): number;
  /** Optional: absent in artifacts built before the measurement kernels existed. */
  rfw_measure?(kind: number, src: number, n: number, par: number, npar: number, dst: number, cap: number): number;
}
const REQUIRED: (keyof Exports)[] = [
  'memory',
  'rfw_abi',
  'rfw_capabilities',
  'rfw_limit',
  'rfw_check_abi',
  'rfw_alloc',
  'rfw_free',
  'rfw_last_error',
  'rfw_build_info',
  'rfw_pipeline_new',
  'rfw_pipeline_free',
  'rfw_process',
  'rfw_push',
  'rfw_set_center',
  'rfw_segment_count',
  'rfw_segment_get',
  'rfw_counters',
  'rfw_end_report',
  'rfw_out_count',
  'rfw_out_pop',
  'rfw_captured_len',
  'rfw_captured_copy',
  'rfw_captured_take',
  'rfw_nco_phase',
  'rfw_convert',
];

export interface WasmPipelineConfig {
  format: IqFormat;
  sampleRateHz: number;
  mixHz: number;
  mixPhaseCycles?: number;
  taps: ArrayLike<number>;
  decimation: number;
  highPrecisionFir?: boolean;
  fftSize: number;
  window: keyof typeof WINDOW_CODE;
  averages: number;
  blockSamples?: number;
  captureDecimated?: boolean;
  /** Largest wire frame `process` will accept, bytes. Default 4 MiB, hard cap 64 MiB. */
  maxFrameBytes?: number;
}

export interface WasmSpectrum {
  segment: bigint;
  firstSample: bigint;
  lastSample: bigint;
  framesAveraged: number;
  warmup?: boolean;
  centerFrequencyHz?: number | null;
  dbfs: Float32Array;
}

export interface LoadOptions {
  /** Hex sha256 the bytes must have; a mismatch throws before compilation. */
  expectedSha256?: string;
}

async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) throw new DspError('BackendUnavailable', 'crypto.subtle is not available, cannot verify the WASM hash');
  const d = new Uint8Array(await subtle.digest('SHA-256', bytes as Uint8Array<ArrayBuffer>));
  return Array.from(d, (b) => b.toString(16).padStart(2, '0')).join('');
}

export class WasmBackend {
  readonly capabilities: BackendCapabilities;
  readonly buildInfo: string;
  readonly sha256: string;
  private poisoned: string | null = null;

  private constructor(
    readonly variant: WasmVariant,
    private readonly x: Exports,
    buildInfo: string,
    sha256: string,
    readonly simd: boolean,
  ) {
    this.buildInfo = buildInfo;
    this.sha256 = sha256;
    this.capabilities = {
      id: variant,
      abi: x.rfw_abi(),
      fftBackend: 'rustfft',
      fftVersion: '6.4.1',
      fftSizes: 'any',
      maxFftSize: 1 << 20,
      precision: { nco: 'f64', fir: 'f32', firHigh: 'f64', fft: 'f32', accumulator: 'f64' },
    };
  }

  /**
   * Compiles and checks a module. Throws (never falls back) when: the hash differs, the engine lacks SIMD for the simd build,
   * the module has imports or lacks an export, the ABI differs from `@rftk/dsp-types`, or the simd flag the module reports
   * disagrees with the variant requested.
   */
  static async load(variant: WasmVariant, bytes: Uint8Array, opts: LoadOptions = {}): Promise<WasmBackend> {
    const sha = await sha256Hex(bytes);
    if (opts.expectedSha256 && opts.expectedSha256.toLowerCase() !== sha)
      throw new DspError('BackendIncompatible', `${variant} module hash ${sha} does not match the expected ${opts.expectedSha256}`);
    if (variant === 'wasm-simd' && !engineSupportsSimd())
      throw new DspError('BackendUnavailable', 'this engine does not support WASM SIMD');
    let mod: WebAssembly.Module;
    try {
      mod = await WebAssembly.compile(bytes as Uint8Array<ArrayBuffer>);
    } catch (e) {
      throw new DspError('BackendUnavailable', `${variant} module failed to compile: ${(e as Error).message}`);
    }
    const imports = WebAssembly.Module.imports(mod);
    if (imports.length > 0)
      throw new DspError(
        'BackendIncompatible',
        `${variant} module requests imports (${imports.map((i) => `${i.module}.${i.name}`).join(', ')}); the loader provides none`,
      );
    const names = new Set(WebAssembly.Module.exports(mod).map((e) => e.name));
    const missing = REQUIRED.filter((n) => !names.has(n));
    if (missing.length) throw new DspError('BackendIncompatible', `${variant} module lacks exports: ${missing.join(', ')}`);
    const inst = await WebAssembly.instantiate(mod, {});
    const x = inst.exports as unknown as Exports;
    const abi = x.rfw_abi();
    if (abi !== ABI_VERSION) throw new DspError('BackendIncompatible', `${variant} module has ABI ${abi}, host requires ${ABI_VERSION}`);
    const simd = (x.rfw_capabilities() & 1) === 1;
    if (simd !== (variant === 'wasm-simd'))
      throw new DspError('BackendIncompatible', `module reports simd128=${simd} but variant '${variant}' was requested`);
    const be = new WasmBackend(variant, x, '', sha, simd);
    const p = be.alloc(256);
    const n = x.rfw_build_info(p, 256);
    const info = new TextDecoder().decode(new Uint8Array(x.memory.buffer, p, Math.max(0, n)));
    be.free(p);
    return new WasmBackend(variant, x, info, sha, simd);
  }

  private alive(): Exports {
    if (this.poisoned) throw new DspError('InternalError', `wasm instance is unusable after a trap: ${this.poisoned}`);
    return this.x;
  }
  /** Runs a call; a trap (RuntimeError, e.g. a Rust panic under panic=abort) poisons the instance. */
  private call<T>(f: () => T): T {
    this.alive();
    try {
      return f();
    } catch (e) {
      if (e instanceof WebAssembly.RuntimeError) this.poisoned = e.message;
      throw e;
    }
  }
  private lastError(): string {
    const p = this.x.rfw_alloc(512);
    if (!p) return 'unknown error';
    const n = this.x.rfw_last_error(p, 512);
    const s = new TextDecoder().decode(new Uint8Array(this.x.memory.buffer, p, Math.max(0, n)));
    this.x.rfw_free(p);
    return s;
  }
  /** Throws the DspError for a negative status code; returns the value otherwise. */
  private ok(rc: number, what: string): number {
    if (rc >= 0) return rc;
    throw new DspError(ERROR_CODES[rc] ?? 'InternalError', `${what}: ${this.lastError()}`);
  }

  /** @internal used by WasmPipeline. */
  alloc(bytes: number): number {
    const p = this.call(() => this.x.rfw_alloc(bytes));
    if (p === 0) throw new DspError('ResourceLimitExceeded', this.lastError());
    return p;
  }
  /** @internal */
  free(p: number): void {
    this.call(() => this.x.rfw_free(p));
  }
  /** @internal */
  get ex(): Exports {
    return this.alive();
  }
  /** @internal */
  status(rc: number, what: string): number {
    return this.ok(rc, what);
  }
  /** @internal */
  guard<T>(f: () => T): T {
    return this.call(f);
  }
  /** @internal fresh view every time: memory.buffer is detached when the module grows memory. */
  bytes(p: number, n: number): Uint8Array {
    return new Uint8Array(this.x.memory.buffer, p, n);
  }

  /** Converts wire bytes to full-scale interleaved f32 inside the module (format tables, tests). */
  convert(format: IqFormat, wire: Uint8Array): Float32Array {
    if (wire.length === 0 || wire.length % COMPONENT_BYTES[format] !== 0)
      throw new DspError('MalformedFrame', `${wire.length} bytes is not a whole number of ${format} components`);
    const floats = wire.length / COMPONENT_BYTES[format];
    const src = this.alloc(wire.length);
    let dst = 0;
    try {
      dst = this.alloc(floats * 4);
      this.bytes(src, wire.length).set(wire);
      this.ok(
        this.call(() => this.x.rfw_convert(FORMAT_CODE[format], src, wire.length, dst, floats)),
        'convert',
      );
      return new Float32Array(this.x.memory.buffer.slice(dst, dst + floats * 4));
    } finally {
      this.free(src);
      if (dst) this.free(dst);
    }
  }

  /** Joint-ml tone frequency estimate over interleaved f32 IQ, computed inside the module (packed layout of ToneEstimate). */
  estimateTones(iq: Float32Array, count: number): Float64Array {
    const fn = this.x.rfw_estimate_tones;
    if (!fn) throw new DspError('UnsupportedOperation', 'this wasm artifact has no tone estimator');
    const n = iq.length / 2;
    const need = 3 * count + 2;
    const src = this.alloc(iq.length * 4);
    let dst = 0;
    try {
      dst = this.alloc(need * 8);
      new Float32Array(this.x.memory.buffer, src, iq.length).set(iq);
      this.ok(
        this.call(() => fn.call(this.x, src, n, count, dst, need)),
        'estimateTones',
      );
      return new Float64Array(this.x.memory.buffer.slice(dst, dst + need * 8));
    } finally {
      this.free(src);
      if (dst) this.free(dst);
    }
  }

  /** Signal measurement computed inside the module: see crates/rftk-dsp/src/measure.rs for kinds and result layouts. */
  measure(kind: number, iq: Float32Array, params: Float64Array): Float64Array {
    const fn = this.x.rfw_measure;
    if (!fn) throw new DspError('UnsupportedOperation', 'this wasm artifact has no measurement kernels');
    const cap = 2049;
    const n = iq.length / 2;
    const src = this.alloc(Math.max(8, iq.length * 4));
    let par = 0;
    let dst = 0;
    try {
      par = this.alloc(Math.max(8, params.length * 8));
      dst = this.alloc(cap * 8);
      new Float32Array(this.x.memory.buffer, src, iq.length).set(iq);
      new Float64Array(this.x.memory.buffer, par, params.length).set(params);
      const count = this.ok(
        this.call(() => fn.call(this.x, kind, src, n, par, params.length, dst, cap)),
        'measure',
      );
      return new Float64Array(this.x.memory.buffer.slice(dst, dst + count * 8));
    } finally {
      this.free(src);
      if (par) this.free(par);
      if (dst) this.free(dst);
    }
  }

  createPipeline(cfg: WasmPipelineConfig): WasmPipeline {
    return new WasmPipeline(this, cfg);
  }
  checkAbi(host: number): void {
    this.ok(
      this.call(() => this.x.rfw_check_abi(host)),
      'abi',
    );
  }
}

export class WasmPipeline {
  private h = 0;
  private readonly inP: number;
  private readonly inCap: number;
  private readonly outP: number;
  private readonly outCap: number;
  private readonly metaP: number;
  private readonly evP: number;
  private readonly auxP: number;
  private bps: number;
  private captureOn: boolean;
  private takeP = 0;
  private takeCap = 0;

  constructor(
    private readonly be: WasmBackend,
    cfg: WasmPipelineConfig,
  ) {
    const fftSize = cfg.fftSize;
    if (!Number.isInteger(fftSize) || fftSize < 2 || fftSize > 1 << 20)
      throw new DspError('InvalidParameter', `FFT size ${fftSize} out of range`);
    if (!(cfg.format in FORMAT_CODE) || !(cfg.window in WINDOW_CODE)) throw new DspError('InvalidParameter', 'unknown format or window');
    this.bps = BYTES_PER_SAMPLE[cfg.format];
    this.captureOn = !!cfg.captureDecimated;
    this.inCap = Math.min(cfg.maxFrameBytes ?? 4 << 20, 64 << 20);
    this.outCap = fftSize;
    const allocated: number[] = [];
    const take = (n: number) => {
      const p = be.alloc(n);
      allocated.push(p);
      return p;
    };
    try {
      const cfgP = take(11 * 8);
      const tapsP = take(Math.max(8, cfg.taps.length * 8));
      this.inP = take(this.inCap);
      this.outP = take(this.outCap * 4);
      this.metaP = take(SPECTRUM_META_WORDS * 8);
      this.evP = take(MAX_EVENT_BYTES);
      this.auxP = take(SEGMENT_WORDS * 8);
      const c = new Float64Array(be.ex.memory.buffer, cfgP, 11);
      c.set([
        FORMAT_CODE[cfg.format],
        cfg.sampleRateHz,
        cfg.mixHz,
        cfg.mixPhaseCycles ?? 0,
        cfg.decimation,
        cfg.highPrecisionFir ? 1 : 0,
        fftSize,
        WINDOW_CODE[cfg.window],
        cfg.averages,
        cfg.blockSamples ?? 4096,
        this.captureOn ? 1 : 0,
      ]);
      new Float64Array(be.ex.memory.buffer, tapsP, cfg.taps.length).set(Array.from(cfg.taps));
      this.h = be.status(
        be.guard(() => be.ex.rfw_pipeline_new(cfgP, tapsP, cfg.taps.length)),
        'pipeline',
      );
      be.free(cfgP);
      be.free(tapsP);
    } catch (e) {
      for (const p of allocated) be.free(p);
      throw e;
    }
  }

  /** Feeds one wire frame; returns the spectrum frames now waiting. The input is copied: the caller may reuse it at once. */
  process(wire: Uint8Array, startSample: bigint): number {
    if (!this.h) throw new DspError('Disposed', 'pipeline is disposed');
    if (wire.length === 0 || wire.length % this.bps !== 0)
      throw new DspError('MalformedFrame', `${wire.length} bytes is not a whole number of ${this.bps}-byte IQ pairs`);
    if (wire.length > this.inCap)
      throw new DspError('ResourceLimitExceeded', `frame of ${wire.length} bytes exceeds the pipeline limit ${this.inCap}`);
    if (startSample < 0n || startSample > 0xffff_ffff_ffff_ffffn) throw new DspError('MalformedFrame', 'start sample outside u64');
    const be = this.be;
    be.bytes(this.inP, wire.length).set(wire);
    return be.status(
      be.guard(() => be.ex.rfw_process(this.h, this.inP, wire.length, startSample)),
      'process',
    );
  }

  /**
   * Feeds one frame with the stream events that happened immediately before it. An end-of-stream frame has an empty `wire`
   * and exactly one `end` event. Returns the spectrum frames now waiting.
   */
  push(wire: Uint8Array, startSample: bigint, events: readonly StreamEvent[] = []): number {
    if (!this.h) throw new DspError('Disposed', 'pipeline is disposed');
    const endOnly = wire.length === 0 && events.length === 1 && events[0]!.kind === 'end';
    if (!endOnly && (wire.length === 0 || wire.length % this.bps !== 0))
      throw new DspError('MalformedFrame', `${wire.length} bytes is not a whole number of ${this.bps}-byte IQ pairs`);
    if (wire.length > this.inCap)
      throw new DspError('ResourceLimitExceeded', `frame of ${wire.length} bytes exceeds the pipeline limit ${this.inCap}`);
    if (startSample < 0n || startSample > 0xffff_ffff_ffff_ffffn) throw new DspError('MalformedFrame', 'start sample outside u64');
    const ev = encodeEvents(events);
    const be = this.be;
    be.bytes(this.inP, wire.length).set(wire);
    be.bytes(this.evP, ev.byteLength).set(new Uint8Array(ev.buffer, ev.byteOffset, ev.byteLength));
    return be.status(
      be.guard(() => be.ex.rfw_push(this.h, this.inP, wire.length, startSample, this.evP, ev.byteLength)),
      'push',
    );
  }

  private words(n: number, read: (dst: number) => number, what: string): BigUint64Array | null {
    const be = this.be;
    const rc = be.status(
      be.guard(() => read(this.auxP)),
      what,
    );
    return rc === 0 ? null : wordsOf(new Uint8Array(be.ex.memory.buffer.slice(this.auxP, this.auxP + n * 8)));
  }
  /**
   * Sets the wire format of the frames that follow; filter, decimation, NCO and spectrum state carry on. Call between frames.
   * `maxFrameBytes` stays a byte limit, so the largest frame holds fewer samples in a wider format.
   */
  setFormat(format: IqFormat): void {
    if (!this.h) throw new DspError('Disposed', 'pipeline is disposed');
    if (!Object.hasOwn(FORMAT_CODE, format)) throw new DspError('InvalidParameter', `unknown format ${String(format)}`);
    const set = this.be.ex.rfw_set_format;
    if (!set) throw new DspError('BackendIncompatible', 'this wasm build predates setFormat; rebuild dsp-wasm');
    this.be.status(
      this.be.guard(() => set(this.h, FORMAT_CODE[format])),
      'set format',
    );
    this.bps = BYTES_PER_SAMPLE[format];
  }
  /** Sets the RF centre before the first frame; null = unknown. */
  setCenterFrequencyHz(hz: number | null): void {
    this.be.status(
      this.be.guard(() => this.be.ex.rfw_set_center(this.h, hz === null ? 0 : 1, hz ?? 0)),
      'set centre',
    );
  }
  segments(): WireSegment[] {
    const be = this.be;
    const n = be.status(
      be.guard(() => be.ex.rfw_segment_count(this.h)),
      'segment count',
    );
    const out: WireSegment[] = [];
    for (let i = 0; i < n; i++) out.push(decodeSegment(this.words(SEGMENT_WORDS, (d) => be.ex.rfw_segment_get(this.h, i, d), 'segment')!));
    return out;
  }
  counters(): WireCounters {
    return decodeCounters(this.words(COUNTER_WORDS, (d) => this.be.ex.rfw_counters(this.h, d), 'counters')!);
  }
  endReport(): EndReport | null {
    return decodeEnd(this.words(END_WORDS, (d) => this.be.ex.rfw_end_report(this.h, d), 'end report')!);
  }

  pending(): number {
    return this.be.status(
      this.be.guard(() => this.be.ex.rfw_out_count(this.h)),
      'pending',
    );
  }

  /** Oldest queued spectrum frame, or null. */
  pop(): WasmSpectrum | null {
    const be = this.be;
    const n = be.status(
      be.guard(() => be.ex.rfw_out_pop(this.h, this.outP, this.outCap, this.metaP)),
      'pop',
    );
    if (n === 0) return null;
    const m = new BigUint64Array(be.ex.memory.buffer.slice(this.metaP, this.metaP + SPECTRUM_META_WORDS * 8));
    return {
      segment: m[0]!,
      firstSample: m[1]!,
      lastSample: m[2]!,
      framesAveraged: Number(m[3]!),
      warmup: m[5] === 1n,
      centerFrequencyHz: m[6] === 1n ? bitsToF64(m[7]!) : null,
      dbfs: new Float32Array(be.ex.memory.buffer.slice(this.outP, this.outP + n * 4)),
    };
  }
  drain(): WasmSpectrum[] {
    const out: WasmSpectrum[] = [];
    for (let f = this.pop(); f; f = this.pop()) out.push(f);
    return out;
  }

  /**
   * Decimated IQ that arrived since the last call (interleaved I, Q), then forgets it; needs `captureDecimated`. For
   * streaming: memory stays bounded by one call's worth. The returned array is a copy the caller owns.
   */
  takeDecimated(): Float32Array {
    if (!this.captureOn) return new Float32Array(0);
    const be = this.be;
    const n = be.status(
      be.guard(() => be.ex.rfw_captured_len(this.h)),
      'captured length',
    );
    if (n === 0) return new Float32Array(0);
    if (n > this.takeCap) {
      if (this.takeP) be.free(this.takeP);
      this.takeCap = Math.max(n, 2 * this.takeCap);
      this.takeP = be.alloc(this.takeCap * 4);
    }
    const got = be.status(
      be.guard(() => be.ex.rfw_captured_take(this.h, this.takeP, this.takeCap)),
      'captured take',
    );
    return new Float32Array(be.ex.memory.buffer.slice(this.takeP, this.takeP + got * 4));
  }

  /** Decimated IQ so far; needs `captureDecimated`. */
  decimated(): Float32Array {
    if (!this.captureOn) return new Float32Array(0);
    const be = this.be;
    const n = be.status(
      be.guard(() => be.ex.rfw_captured_len(this.h)),
      'captured length',
    );
    if (n === 0) return new Float32Array(0);
    const p = be.alloc(n * 4);
    try {
      be.status(
        be.guard(() => be.ex.rfw_captured_copy(this.h, p, n)),
        'captured copy',
      );
      return new Float32Array(be.ex.memory.buffer.slice(p, p + n * 4));
    } finally {
      be.free(p);
    }
  }
  get ncoPhaseCycles(): number {
    return this.be.guard(() => this.be.ex.rfw_nco_phase(this.h));
  }

  dispose(): void {
    if (!this.h) return;
    const h = this.h;
    this.h = 0;
    const be = this.be;
    be.guard(() => be.ex.rfw_pipeline_free(h));
    for (const p of [this.inP, this.outP, this.metaP, this.evP, this.auxP]) be.free(p);
    if (this.takeP) be.free(this.takeP);
    this.takeP = 0;
    this.takeCap = 0;
  }
}
