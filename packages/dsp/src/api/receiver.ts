import {
  type BackendId,
  type CalibrationInfo,
  type CalibrationStatus,
  DspError,
  type GraphSpec,
  type HardwareSettings,
  type Hz,
  type IqFrame,
  type IqStreamInfo,
  type RunManifest,
  type SpectrumFrame,
  type StreamEvent,
} from '@rftk/dsp-types';
import { selectBackend } from '../backend.js';
import { compileGraph } from '../compile.js';
import { parseGraph, serializeGraph } from '../graph.js';
import { Pipeline } from '../pipeline.js';
import { evaluateCalibration, validateCalibration } from './calibration.js';
import type { Source, SourceIdentity } from './source.js';

export const RECEIVER_BUILD = { package: '@rftk/dsp', implementation: 'ts-reference', version: '0.0.0' } as const;

export type ReceiverState = 'compiled' | 'running' | 'stopped' | 'disposed';
export type RunStatus = 'completed' | 'stopped' | 'aborted' | 'failed';
export type DiscontinuityCause = 'known-loss' | 'unknown-loss' | 'seek' | 'gain-change' | 'retune' | 'inferred-gap';

export interface ReceiverOptions {
  /** 'auto' walks native, wasm-simd, wasm, ts and records why earlier ones were skipped. A forced id runs or throws. */
  readonly backend?: 'auto' | BackendId | BackendId[];
  /** Supplied by the application. Without a record every output is dBFS only. */
  readonly calibration?: CalibrationInfo;
  /** Clock used only to test calibration expiry. Defaults to the system clock; no timestamp is ever written to an output. */
  readonly now?: () => Date;
}
export interface StartOptions {
  readonly signal?: AbortSignal;
}

/** Everything that says what actually ran. Identical for every output of a run. */
export interface Provenance {
  readonly backend: {
    readonly id: BackendId;
    readonly abi: number;
    /** What was asked for; 'forced' means the request named one backend and that backend ran. */
    readonly requested: string;
    readonly selectionReason: string;
    /** Non-null only when an earlier candidate was skipped; says why. A fallback never counts as the skipped backend. */
    readonly fallbackReason: string | null;
  };
  readonly precision: RunManifest['backend']['precision'] & { readonly firFilter: 'standard' | 'high' };
  readonly fft: { readonly implementation: 'ts-radix2' | 'rustfft'; readonly version?: string };
  readonly build: { readonly package: string; readonly implementation: string; readonly version: string; readonly abi: number };
  /** SHA-256 of the wire bytes the source delivers; null when the source cannot state it. */
  readonly inputSha256: string | null;
  readonly graphSha256: string;
  readonly transport: 'in-process';
  readonly source: {
    readonly identity: SourceIdentity;
    readonly format: IqStreamInfo['format'];
    readonly sampleRateHz: Hz;
    readonly label?: string;
  };
}

export interface ReceiverCounters {
  /** IQ frames accepted from the source. */
  readonly framesIn: bigint;
  /** Complex input samples accepted (wire rate). */
  readonly samplesIn: bigint;
  /** Decimated samples consumed by emitted spectra. */
  readonly samplesOut: bigint;
  /** Decimated samples dropped because a discontinuity cut a partly filled window. */
  readonly samplesDiscarded: bigint;
  /** FFT frames dropped for the same reason (a partly filled frame counts as one). */
  readonly framesDiscarded: bigint;
  /** Averaged-spectrum windows abandoned at a discontinuity. */
  readonly windowsDiscarded: bigint;
  readonly spectraEmitted: bigint;
  readonly discontinuities: bigint;
  /** Sum of reported loss sizes. Says nothing about unreported or unknown-size loss. */
  readonly lostSamplesKnown: bigint;
  readonly unknownLossEvents: bigint;
  /** Decimated samples and FFT frames still in a partly filled window when the run ended (not a discontinuity). */
  readonly tailSamples: bigint;
  readonly tailFrames: bigint;
}

export interface DiscontinuityRecord {
  /** The segment that begins here (the pipeline restarts its filter, mixer and averaging). */
  readonly segment: number;
  readonly cause: DiscontinuityCause;
  /** Stream index of the first sample after the discontinuity. */
  readonly atStreamSample: bigint;
  /** Observed stream-index jump relative to the contiguous position; a fact about the stream, not a loss count. */
  readonly jumpSamples: bigint | null;
  /** Reported loss size; null when nobody reported one. Never filled in by guesswork. */
  readonly lostSamples: bigint | null;
  readonly samplesDiscarded: bigint;
  readonly framesDiscarded: bigint;
  /** firstSample of the first spectrum after the discontinuity; null if the run ended before one completed. */
  readonly firstValidOutputSample: bigint | null;
}

export interface OutputValidity {
  readonly coherent: true;
  readonly segment: number;
  /** Always false: no emitted spectrum contains samples from both sides of a discontinuity. */
  readonly spansDiscontinuity: false;
  /** True for the first spectrum of a segment (the first valid output after a discontinuity, or the first of the run). */
  readonly firstInSegment: boolean;
  /** The discontinuity that started this segment, on its first output only. */
  readonly afterDiscontinuity: DiscontinuityRecord | null;
}

interface OutputBase {
  readonly kind: 'spectrum';
  readonly runId: number;
  /** Zero-based position among this run's outputs. */
  readonly sequence: bigint;
  readonly frame: SpectrumFrame;
  readonly unit: 'dBFS';
  /** dBFS per bin in FFT order; the same array as frame.dbfs. */
  readonly values: Float32Array;
  /** Tuned centre as the source reports it at this output; null = unknown. Never defaulted. */
  readonly centerFrequencyHz: Hz | null;
  readonly provenance: Provenance;
  readonly counters: ReceiverCounters;
  readonly validity: OutputValidity;
}
/** No dBm field exists on this shape. */
export interface DbfsOutput extends OutputBase {
  readonly calibration: Exclude<CalibrationStatus, { state: 'applied' }>;
  readonly dbm?: never;
}
/** dBm exists only here, next to the record that justifies it. */
export interface DbmOutput extends OutputBase {
  readonly calibration: Extract<CalibrationStatus, { state: 'applied' }>;
  readonly dbm: Float64Array;
}
export type ReceiverOutput = DbfsOutput | DbmOutput;

export interface RunResult {
  readonly runId: number;
  readonly status: RunStatus;
  readonly error?: { readonly code: string; readonly message: string };
  readonly provenance: Provenance;
  readonly counters: ReceiverCounters;
  readonly discontinuities: readonly DiscontinuityRecord[];
  /** Calibration state at the end of the run. */
  readonly calibration: CalibrationStatus;
  readonly manifest: RunManifest;
}

export interface RunHandle extends AsyncIterable<ReceiverOutput> {
  readonly runId: number;
  /** Resolves, never rejects, when the run ends for any reason. */
  readonly result: Promise<RunResult>;
  /** Ends the run at the next frame boundary. Safe to call twice. */
  stop(): Promise<RunResult>;
  /** Drains the run and returns every output with the result. */
  collect(): Promise<{ outputs: ReceiverOutput[]; result: RunResult }>;
}

const sameInfo = (a: IqStreamInfo, b: IqStreamInfo): boolean => a.format === b.format && a.sampleRateHz === b.sampleRateHz;

/** Compile: validate the graph and calibration record, select the backend (forced ids run or throw), allocate nothing that outlives the call. */
export function compileReceiver(graph: GraphSpec, info: IqStreamInfo, options: ReceiverOptions = {}): Receiver {
  return new Receiver(graph, info, options);
}

export class Receiver {
  readonly graph: GraphSpec;
  readonly info: IqStreamInfo;
  /** Canonical serialisation of the graph; two receivers with equal text run the same graph. */
  readonly graphJson: string;
  readonly graphSha256: string;
  private readonly calibration: CalibrationInfo;
  private readonly now: () => Date;
  private runs = 0;
  private current: RunCore | null = null;
  private _state: ReceiverState = 'compiled';

  constructor(
    graph: GraphSpec,
    info: IqStreamInfo,
    private readonly options: ReceiverOptions = {},
  ) {
    // The block set is closed: strict structural parse first (unknown kinds and fields are InvalidGraph), then full compile.
    this.graphJson = serializeGraph(graph);
    parseGraph(this.graphJson);
    const sel = selectBackend(options.backend ?? 'auto');
    const plan = compileGraph(graph, info, { fftSizes: sel.capabilities.fftSizes });
    new Pipeline(graph, info, options.backend === undefined ? {} : { backend: options.backend }).dispose(); // throws BackendUnavailable for a backend with no implementation here
    this.graph = graph;
    this.info = info;
    this.graphSha256 = plan.graphSha256;
    this.calibration = validateCalibration(options.calibration ?? { state: 'uncalibrated' });
    this.now = options.now ?? (() => new Date());
  }

  get state(): ReceiverState {
    return this._state;
  }

  /** Starts a fresh run; every call begins with new filter, mixer and averaging state. Only one run is active at a time. */
  start(source: Source, opts: StartOptions = {}): RunHandle {
    if (this._state === 'disposed') throw new DspError('Disposed', 'receiver is disposed');
    if (this.current) throw new DspError('ReconfigurationRequired', 'a run is already active; stop it first');
    if (!sameInfo(source.info, this.info))
      throw new DspError(
        'ReconfigurationRequired',
        `source is ${source.info.format} at ${source.info.sampleRateHz} Hz but the receiver was compiled for ${this.info.format} at ${this.info.sampleRateHz} Hz`,
      );
    const core = new RunCore(++this.runs, this, source, opts.signal, this.options, this.calibration, this.now, () => {
      this.current = null;
      if (this._state === 'running') this._state = 'stopped';
    });
    this.current = core;
    this._state = 'running';
    return core.handle;
  }

  /** Convenience: start, drain, return. */
  async run(source: Source, opts: StartOptions = {}): Promise<{ outputs: ReceiverOutput[]; result: RunResult }> {
    return this.start(source, opts).collect();
  }

  /** Stops any active run and refuses further use. Idempotent. */
  async dispose(): Promise<void> {
    if (this._state === 'disposed') return;
    const cur = this.current;
    this._state = 'disposed';
    if (cur) await cur.handle.stop();
    this.current = null;
  }
}

const ceilDiv = (a: bigint, b: bigint): bigint => (a + b - 1n) / b;

class RunCore {
  readonly handle: RunHandle;
  private readonly stopCtl = new AbortController();
  private readonly pipeline: Pipeline;
  private readonly provenance: Provenance;
  private readonly info: IqStreamInfo;
  private resolveResult!: (r: RunResult) => void;
  private readonly resultPromise: Promise<RunResult>;
  private started = false;
  private ended = false;
  private status: RunStatus = 'stopped';
  private error: RunResult['error'];
  private final: RunResult | null = null;
  private userAborted = false;
  private atYield = false;
  private it: AsyncIterator<IqFrame> | null = null;

  // context for calibration
  private center: Hz | null;
  private hardware: HardwareSettings | undefined;

  // counters
  private framesIn = 0n;
  private samplesIn = 0n;
  private samplesOut = 0n;
  private samplesDiscarded = 0n;
  private framesDiscarded = 0n;
  private windowsDiscarded = 0n;
  private emitted = 0n;

  // segment bookkeeping
  private segment = 0;
  private segStart = 0n;
  private segInput = 0n;
  private segFirstOut: bigint | null = null;
  private segEmitted = 0n;
  private nextStream: bigint | null = null;
  private readonly records: DiscontinuityRecord[] = [];
  private sequence = 0n;
  private readonly D: bigint;
  private readonly winSamples: bigint;
  private readonly fft: bigint;
  private readonly spectrumFirstInSegment = new Set<number>();

  constructor(
    readonly runId: number,
    rx: Receiver,
    private readonly source: Source,
    userSignal: AbortSignal | undefined,
    options: ReceiverOptions,
    private readonly calibration: CalibrationInfo,
    private readonly now: () => Date,
    private readonly release: () => void,
  ) {
    this.info = {
      ...rx.info,
      centerFrequencyHz: source.info.centerFrequencyHz,
      ...(source.info.label !== undefined ? { label: source.info.label } : {}),
    };
    this.pipeline = new Pipeline(rx.graph, this.info, {
      ...(options.backend === undefined ? {} : { backend: options.backend }),
      ...(source.inputSha256 ? { inputSha256: source.inputSha256 } : {}),
    });
    const m = this.pipeline.manifest();
    const plan = this.pipeline.plan;
    this.D = BigInt(plan.decimation);
    this.fft = BigInt(plan.fftSize);
    this.winSamples = BigInt(plan.averages) * this.fft;
    this.center = source.info.centerFrequencyHz;
    this.hardware = source.identity.hardware ? { ...source.identity.hardware } : undefined;
    const reason = m.backend.selection.reason;
    this.provenance = {
      backend: {
        id: m.backend.id,
        abi: m.backend.abi,
        requested: m.backend.selection.requested,
        selectionReason: reason,
        fallbackReason: reason.startsWith('fallback') ? reason : null,
      },
      precision: { ...m.backend.precision, firFilter: plan.highPrecisionFir ? 'high' : 'standard' },
      fft: { implementation: m.backend.fftBackend, ...(m.backend.fftVersion ? { version: m.backend.fftVersion } : {}) },
      build: { ...RECEIVER_BUILD, abi: m.backend.abi },
      inputSha256: source.inputSha256 ?? null,
      graphSha256: plan.graphSha256,
      transport: 'in-process',
      source: {
        identity: source.identity,
        format: this.info.format,
        sampleRateHz: this.info.sampleRateHz,
        ...(this.info.label !== undefined ? { label: this.info.label } : {}),
      },
    };
    this.resultPromise = new Promise((res) => {
      this.resolveResult = res;
    });
    if (userSignal) {
      if (userSignal.aborted) this.abort(true);
      else userSignal.addEventListener('abort', () => this.abort(true), { once: true });
    }
    this.handle = {
      runId,
      result: this.resultPromise,
      stop: () => this.stop(),
      collect: async () => {
        const outputs: ReceiverOutput[] = [];
        for await (const o of this.handle) outputs.push(o);
        return { outputs, result: await this.resultPromise };
      },
      [Symbol.asyncIterator]: () => this.iterate(),
    };
  }

  private abort(user: boolean): void {
    if (user) this.userAborted = true;
    this.stopCtl.abort();
  }

  async stop(): Promise<RunResult> {
    this.abort(false);
    // Not reading right now (never iterated, or the consumer holds an output): finalise here, because the generator cannot
    // unwind until the consumer asks for the next value, and a consumer that awaits stop() inside its loop would deadlock.
    if (!this.started || this.atYield) {
      try {
        await this.it?.return?.();
      } finally {
        this.finish();
      }
    }
    return this.resultPromise;
  }

  /**
   * Decimated outputs of the current segment, counted on the grid R1 keeps ((index - anchor) modulo M, anchor as in API.md 2.4), not as
   * ceil(input / M): a segment that starts off the grid skips its first samples. `segFirstOut` is read from the pipeline when
   * the segment opens, so this works after the pipeline is disposed.
   */
  private segDecimated(): bigint {
    if (this.segFirstOut === null) return ceilDiv(this.segInput, this.D);
    const end = this.segStart + this.segInput;
    return end > this.segFirstOut ? ceilDiv(end - this.segFirstOut, this.D) : 0n;
  }

  private counters(): ReceiverCounters {
    const segDec = this.segInput === 0n ? 0n : this.segDecimated();
    const tail = segDec - this.segEmitted * this.winSamples;
    return {
      framesIn: this.framesIn,
      samplesIn: this.samplesIn,
      samplesOut: this.samplesOut,
      samplesDiscarded: this.samplesDiscarded,
      framesDiscarded: this.framesDiscarded,
      windowsDiscarded: this.windowsDiscarded,
      spectraEmitted: this.emitted,
      discontinuities: BigInt(this.records.length),
      lostSamplesKnown: this.pipeline.manifest().counters.lostSamplesKnown,
      unknownLossEvents: this.pipeline.manifest().counters.unknownLossEvents,
      tailSamples: tail,
      tailFrames: ceilDiv(tail, this.fft),
    };
  }

  private calibrationNow(): CalibrationStatus {
    return evaluateCalibration(this.calibration, {
      centerFrequencyHz: this.center,
      sampleRateHz: this.info.sampleRateHz,
      hardware: this.hardware,
      now: this.now(),
    });
  }

  private finish(): void {
    if (this.ended) return;
    this.ended = true;
    if (this.stopCtl.signal.aborted && this.status !== 'failed' && this.status !== 'completed')
      this.status = this.userAborted ? 'aborted' : 'stopped';
    // Read counters and the manifest before dispose: an engine-backed pipeline cannot be queried afterwards.
    this.final = {
      runId: this.runId,
      status: this.status,
      ...(this.error ? { error: this.error } : {}),
      provenance: this.provenance,
      counters: this.counters(),
      discontinuities: this.records.slice(),
      calibration: this.calibrationNow(),
      manifest: this.pipeline.manifest(),
    };
    this.pipeline.dispose();
    this.release();
    this.resolveResult(this.final);
  }

  private analyse(frame: IqFrame): { cause: DiscontinuityCause | null; lost: bigint | null; applied: StreamEvent[] } {
    const events = Array.isArray(frame.events) ? (frame.events as StreamEvent[]) : [];
    let known = 0n;
    let hasKnown = false;
    let hasUnknown = false;
    let seek = false;
    let gain = false;
    let retune = false;
    for (const e of events) {
      if (e.kind === 'loss') {
        if (e.count === 'known') {
          hasKnown = true;
          known += e.lostSamples;
        } else hasUnknown = true;
      } else if (e.kind === 'seek') seek = true;
      else if (e.kind === 'gain-change') {
        gain = true;
        this.hardware = { ...(this.hardware ?? {}), ...e.hardware };
      } else if (e.kind === 'retune') {
        retune = true;
        this.center = e.centerFrequencyHz;
      }
    }
    const jump = this.nextStream !== null && frame.startSample !== this.nextStream;
    const cause: DiscontinuityCause | null = hasKnown
      ? 'known-loss'
      : hasUnknown
        ? 'unknown-loss'
        : seek
          ? 'seek'
          : gain
            ? 'gain-change'
            : retune
              ? 'retune'
              : jump
                ? 'inferred-gap'
                : null;
    return { cause, lost: hasKnown ? known : null, applied: events };
  }

  private async *iterate(): AsyncGenerator<ReceiverOutput> {
    if (this.started) throw new DspError('ReconfigurationRequired', 'a run can be iterated once; call start() again for a new run');
    this.started = true;
    const sig = this.stopCtl.signal;
    let it: AsyncIterator<IqFrame> | null = null;
    try {
      if (sig.aborted) return;
      it = this.it = this.source.frames(sig)[Symbol.asyncIterator]();
      for (;;) {
        if (sig.aborted) return;
        let r: IteratorResult<IqFrame>;
        try {
          r = await it.next();
        } catch (e) {
          throw e instanceof DspError ? e : new DspError('SourceFailed', (e as Error).message);
        }
        if (r.done) {
          if (!sig.aborted) this.status = 'completed';
          return;
        }
        if (sig.aborted) return; // fetched but the run was cancelled: do not process it
        const frame = r.value;
        const a = this.analyse(frame);
        const countBefore = this.pipeline.manifest().counters.discontinuities;
        const out = this.pipeline.push(frame);
        const count = BigInt(frame.count);
        const reset = this.pipeline.manifest().counters.discontinuities > countBefore && this.nextStream !== null;
        let rec: DiscontinuityRecord | null = null;
        if (reset) {
          const segDec = this.segDecimated();
          const dropped = segDec - this.segEmitted * this.winSamples;
          this.samplesDiscarded += dropped;
          this.framesDiscarded += ceilDiv(dropped, this.fft);
          if (dropped > 0n) this.windowsDiscarded += 1n;
          this.segment++;
          this.segStart = frame.startSample;
          this.segFirstOut = this.pipeline.segments.at(-1)?.firstOutputSample ?? null;
          this.segInput = 0n;
          this.segEmitted = 0n;
          rec = {
            segment: this.segment,
            cause: a.cause ?? 'inferred-gap',
            atStreamSample: frame.startSample,
            jumpSamples: this.nextStream === null ? null : frame.startSample - this.nextStream,
            lostSamples: a.lost,
            samplesDiscarded: dropped,
            framesDiscarded: ceilDiv(dropped, this.fft),
            firstValidOutputSample: null,
          };
          this.records.push(rec);
        } else if (this.nextStream === null) {
          this.segStart = frame.startSample;
          this.segFirstOut = this.pipeline.segments.at(-1)?.firstOutputSample ?? null;
        }
        this.framesIn++;
        this.samplesIn += count;
        this.segInput += count;
        this.nextStream = frame.startSample + count;
        for (const s of out) {
          if (s.segment !== this.segment || s.firstSample < this.segStart)
            throw new DspError('InternalError', 'a spectrum spans a discontinuity');
          this.segEmitted++;
          this.emitted++;
          this.samplesOut += this.winSamples;
          const first = !this.spectrumFirstInSegment.has(s.segment);
          this.spectrumFirstInSegment.add(s.segment);
          let after: DiscontinuityRecord | null = null;
          if (first && s.segment > 0) {
            const idx = this.records.findIndex((x) => x.segment === s.segment);
            const base = this.records[idx] as DiscontinuityRecord;
            after = { ...base, firstValidOutputSample: s.firstSample };
            this.records[idx] = after;
          }
          this.atYield = true;
          yield this.wrap(s, first, after);
          this.atYield = false;
          if (sig.aborted) return;
        }
        this.lastDisc = this.pipeline.manifest().counters.discontinuities;
      }
    } catch (e) {
      this.status = 'failed';
      const err = e instanceof DspError ? e : new DspError('InternalError', (e as Error).message);
      this.error = { code: err.code, message: err.message };
      throw err;
    } finally {
      try {
        await it?.return?.();
      } finally {
        this.finish();
      }
    }
  }

  private wrap(s: SpectrumFrame, first: boolean, after: DiscontinuityRecord | null): ReceiverOutput {
    const cal = this.calibrationNow();
    const base = {
      kind: 'spectrum' as const,
      runId: this.runId,
      sequence: this.sequence++,
      frame: s,
      unit: 'dBFS' as const,
      values: s.dbfs,
      centerFrequencyHz: this.center,
      provenance: this.provenance,
      counters: this.counters(),
      validity: {
        coherent: true as const,
        segment: s.segment,
        spansDiscontinuity: false as const,
        firstInSegment: first,
        afterDiscontinuity: after,
      },
    };
    if (cal.state === 'applied') {
      const dbm = new Float64Array(s.dbfs.length);
      for (let i = 0; i < dbm.length; i++) dbm[i] = (s.dbfs[i] as number) + cal.offsetDb;
      return { ...base, calibration: cal, dbm };
    }
    return { ...base, calibration: cal };
  }
}
