import type { GraphSpec, IqStreamInfo } from '@rftk/dsp-types';
import {
  ABI_VERSION,
  type BackendId,
  DspError,
  type EndReport,
  type Hz,
  type IqFrame,
  RUN_SCHEMA,
  type RunManifest,
  type SegmentReason,
  type SegmentRecord,
  type SpectrumFrame,
  type StreamEvent,
} from '@rftk/dsp-types';
import type { WasmPipelineConfig, WireCounters, WireSegment } from '@rftk/dsp-wasm';
import { selectBackend } from './backend.js';
import { registeredBackend } from './backends/registry.js';
import { getWasmBackend } from './backends/wasm.js';
import { type CompiledPlan, compileGraph } from './compile.js';
import { validateFrame } from './frame.js';
import { convertIq, enbwBins, Fir, Nco, Spectrum, windowCoefficients } from './kernels.js';

/** What a non-TS backend (a WASM instance or the napi addon) offers a `Pipeline`: the same kernels behind one handle. */
export interface BackendEngine {
  push(wire: Uint8Array, startSample: bigint, events?: readonly StreamEvent[]): unknown;
  drain(): Array<{
    segment: bigint;
    firstSample: bigint;
    lastSample: bigint;
    framesAveraged: number;
    warmup?: boolean;
    centerFrequencyHz?: number | null;
    dbfs: Float32Array;
  }>;
  decimated(): Float32Array;
  setCenterFrequencyHz(hz: number | null): void;
  segments(): WireSegment[];
  counters(): WireCounters;
  endReport(): EndReport | null;
  readonly ncoPhaseCycles: number;
  dispose(): void;
}
/** A registered backend implementation that can create engines (WasmBackend and NativeBackend both do). */
export interface EngineFactory {
  createPipeline(cfg: WasmPipelineConfig): BackendEngine;
}

export interface PipelineOptions {
  backend?: 'auto' | BackendId | BackendId[];
  /** Keep every decimated sample (tests and debugging). */
  captureDecimated?: boolean;
  inputSha256?: string;
}

/**
 * Phase 1 pipeline on the TypeScript reference backend. All buffers are allocated in the constructor and freed by GC after
 * `dispose()`; `push` allocates only the output frames it returns. Ownership: the caller owns frame.data and may reuse it as
 * soon as `push` returns; the pipeline never keeps a reference to it. `release()` on a frame is called after processing,
 * on success and on failure.
 */
export class Pipeline {
  readonly plan: CompiledPlan;
  private readonly selection: ReturnType<typeof selectBackend>;
  private readonly scratch: Float32Array;
  private readonly decBuf: Float32Array;
  private readonly nco: Nco;
  private readonly fir: Fir;
  /** TS-path kernel only: engine backends may support FFT sizes the radix-2 kernel cannot (fftSizes 'any'). */
  private readonly spectrum!: Spectrum;
  private readonly binWidthHz: number;
  private readonly enbw: number;
  private readonly captured: number[] | null;
  private disposed = false;
  private readonly engine: BackendEngine | null = null;
  private readonly engineEvents: StreamEvent[][] = [];
  private engineDiscontinuities = 0n;
  private expectedNext: bigint | null = null;
  private segment = 0;
  private decIndex = 0n;
  private frames = 0n;
  private samples = 0n;
  private firstSample: bigint | null = null;
  private discontinuities = 0n;
  private lostKnown = 0n;
  private unknownLoss = 0n;
  private emitted = 0n;
  private lastContiguous = true;
  private anchor = 0n;
  private centre: Hz | null;
  private ended: EndReport | null = null;
  private readonly segLog: SegmentRecord[] = [];

  constructor(
    spec: GraphSpec,
    private readonly info: IqStreamInfo,
    private readonly options: PipelineOptions = {},
  ) {
    this.selection = selectBackend(options.backend ?? 'auto');
    const id = this.selection.capabilities.id;
    this.plan = compileGraph(spec, info, { fftSizes: this.selection.capabilities.fftSizes });
    const p = this.plan;
    if (id !== 'ts') {
      const factory: EngineFactory | undefined =
        id === 'wasm' || id === 'wasm-simd' ? getWasmBackend(id) : (registeredBackend(id)?.impl as EngineFactory | undefined);
      if (!factory || typeof factory.createPipeline !== 'function')
        throw new DspError('BackendUnavailable', `backend '${id}' is registered without an engine factory`);
      this.engine = factory.createPipeline({
        format: info.format,
        sampleRateHz: info.sampleRateHz,
        mixHz: p.mixHz,
        mixPhaseCycles: p.mixPhaseCycles,
        taps: p.taps,
        decimation: p.decimation,
        highPrecisionFir: p.highPrecisionFir,
        fftSize: p.fftSize,
        window: p.window,
        averages: p.averages,
        blockSamples: p.blockSamples,
        captureDecimated: !!options.captureDecimated,
        maxFrameBytes: 32 << 20,
      });
      this.engine.setCenterFrequencyHz(info.centerFrequencyHz);
    }
    this.scratch = new Float32Array(2 * p.blockSamples);
    this.decBuf = new Float32Array(2 * (Math.floor(p.blockSamples / p.decimation) + 1));
    this.nco = new Nco(p.mixHz / info.sampleRateHz, p.mixPhaseCycles);
    this.fir = new Fir(p.taps, p.decimation, p.highPrecisionFir, p.blockSamples);
    if (!this.engine) this.spectrum = new Spectrum(p.fftSize, p.window, p.averages);
    this.binWidthHz = p.outputRateHz / p.fftSize;
    this.enbw = enbwBins(windowCoefficients(p.window, p.fftSize));
    this.captured = options.captureDecimated ? [] : null;
    this.centre = info.centerFrequencyHz;
  }

  get ncoPhaseCycles(): number {
    return this.engine ? this.engine.ncoPhaseCycles : this.nco.phaseCycles;
  }
  get decimated(): Float32Array {
    return this.engine ? this.engine.decimated() : Float32Array.from(this.captured ?? []);
  }

  /** Segment log: one record per reset, in order. */
  get segments(): readonly SegmentRecord[] {
    if (!this.engine) return this.segLog;
    // engineEvents holds one entry per boundary (segment k+1), including boundaries inferred without any event.
    return this.engine.segments().map((w, i): SegmentRecord => {
      const { eventKinds, ...rest } = w;
      return { ...rest, events: eventKinds.length > 0 ? (this.engineEvents[i - 1] ?? []) : [] };
    });
  }
  /** Set once an 'end' event has been processed. */
  get endReport(): EndReport | null {
    return this.engine ? this.engine.endReport() : this.ended;
  }

  /** Feeds one frame; returns the spectrum frames completed by it. Never returns a frame that spans a discontinuity. */
  push(frame: IqFrame): SpectrumFrame[] {
    if (this.engine) return this.pushEngine(this.engine, frame);
    try {
      if (this.disposed) throw new DspError('Disposed', 'pipeline is disposed');
      if (this.ended) throw new DspError('SourceFailed', 'frame after the end event');
      const events = frame.events ?? [];
      const endOnly = events.length === 1 && events[0]?.kind === 'end' && frame.data?.length === 0 && frame.count === 0;
      const count = endOnly ? 0 : validateFrame(this.info.format, frame);
      let reanchor = false;
      let reason = null as SegmentReason | null;
      let lostNow = 0n;
      let unknownNow = 0n;
      let centre = this.centre;
      const want = (r: SegmentReason): void => {
        const rank: SegmentReason[] = ['gain-change', 'known-loss', 'seek', 'retune', 'unknown-loss'];
        if (reason === null || rank.indexOf(r) > rank.indexOf(reason)) reason = r;
      };
      for (const e of events) {
        if (e.kind === 'rate-change') throw new DspError('ReconfigurationRequired', 'sample rate changed; compile a new pipeline');
        if (e.kind === 'end') continue;
        if (e.kind === 'loss') {
          if (e.count === 'known') {
            if (this.expectedNext !== null && frame.startSample - this.expectedNext !== e.lostSamples)
              throw new DspError('MalformedFrame', 'known loss count disagrees with the frame start index');
            lostNow += e.lostSamples;
            want('known-loss');
          } else {
            unknownNow += 1n;
            reanchor = true;
            want('unknown-loss');
          }
        } else if (e.kind === 'seek') {
          if (e.toSample !== frame.startSample) throw new DspError('MalformedFrame', 'seek toSample must equal the frame startSample');
          if (!e.indexAuthoritative) reanchor = true;
          want('seek');
        } else if (e.kind === 'retune') {
          reanchor = true;
          centre = e.centerFrequencyHz;
          want('retune');
        } else {
          want('gain-change');
        }
      }
      if (endOnly) return this.finish();
      const explained = reason !== null;
      if (this.expectedNext !== null && frame.startSample !== this.expectedNext && !explained) {
        unknownNow += 1n; // inferred: nobody explained the jump (API.md 2.4); also a backward jump without a seek
        reanchor = true;
        want('unknown-loss');
      }
      const boundary = this.expectedNext !== null && reason !== null;
      if (this.expectedNext === null) {
        this.openSegment('start', [], frame.startSample, true, centre, { spectra: 0, fftFrames: 0, windowSamples: 0, inputSamples: 0n });
        this.firstSample = frame.startSample;
      } else if (boundary) {
        const d = this.discardPending();
        this.lostKnown += lostNow;
        this.unknownLoss += unknownNow;
        this.centre = centre;
        this.discontinuities++;
        this.openSegment(reason as SegmentReason, events, frame.startSample, reanchor, centre, d);
      }
      this.lastContiguous = !boundary;
      this.expectedNext = frame.startSample + BigInt(count);
      this.frames++;
      this.samples += BigInt(count);

      const out: SpectrumFrame[] = [];
      const p = this.plan;
      const D = BigInt(p.decimation);
      for (let done = 0; done < count; ) {
        const n = Math.min(count - done, p.blockSamples);
        convertIq(this.info.format, frame.data.subarray(2 * done, 2 * (done + n)), this.scratch);
        this.nco.mix(this.scratch, n);
        const m = this.fir.process(this.scratch, n, this.decBuf);
        if (this.captured) for (let i = 0; i < 2 * m; i++) this.captured.push(this.decBuf[i] as number);
        this.spectrum.push(this.decBuf, m, this.decIndex, (s) => {
          this.emitted++;
          const seg = this.segLog[this.segLog.length - 1] as SegmentRecord;
          const first = seg.firstOutputSample + s.firstIndex * D;
          const warmup = first < seg.firstValidOutputSample;
          if (!warmup && seg.firstValidSpectrumSample === null) seg.firstValidSpectrumSample = first;
          out.push({
            kind: 'spectrum',
            blockId: p.spectrumBlockId,
            segment: this.segment,
            firstSample: first,
            lastSample: seg.firstOutputSample + s.lastIndex * D,
            sampleRateHz: p.outputRateHz,
            binCount: p.fftSize,
            binWidthHz: this.binWidthHz,
            enbwBins: this.enbw,
            window: p.window,
            dbfs: s.dbfs,
            framesAveraged: s.framesAveraged,
            contiguous: this.lastContiguous,
            validity: { coherent: true, segment: this.segment },
            calibration: { state: 'uncalibrated' },
            warmup,
            centerFrequencyHz: this.centre,
          });
        });
        this.decIndex += BigInt(m);
        done += n;
      }
      return out;
    } finally {
      frame?.release?.();
    }
  }

  /** The same contract as the TS path, with the kernels running in the WASM module or the addon. */
  private pushEngine(engine: BackendEngine, frame: IqFrame): SpectrumFrame[] {
    try {
      if (this.disposed) throw new DspError('Disposed', 'pipeline is disposed');
      const events = frame.events ?? [];
      const endOnly = events.length === 1 && events[0]?.kind === 'end' && frame.data?.length === 0 && frame.count === 0;
      if (!endOnly) validateFrame(this.info.format, frame);
      const wire = endOnly ? new Uint8Array(0) : new Uint8Array(frame.data.buffer, frame.data.byteOffset, frame.data.byteLength);
      engine.push(wire, frame.startSample, events);
      const c = engine.counters();
      const boundary = c.discontinuities > this.engineDiscontinuities;
      if (boundary) {
        this.engineDiscontinuities = c.discontinuities;
        this.engineEvents.push([...events]);
      }
      const p = this.plan;
      return engine.drain().map(
        (s): SpectrumFrame => ({
          kind: 'spectrum',
          blockId: p.spectrumBlockId,
          segment: Number(s.segment),
          firstSample: s.firstSample,
          lastSample: s.lastSample,
          sampleRateHz: p.outputRateHz,
          binCount: p.fftSize,
          binWidthHz: this.binWidthHz,
          enbwBins: this.enbw,
          window: p.window,
          dbfs: s.dbfs,
          framesAveraged: s.framesAveraged,
          contiguous: !boundary,
          validity: { coherent: true, segment: Number(s.segment) },
          calibration: { state: 'uncalibrated' },
          warmup: s.warmup ?? false,
          centerFrequencyHz: s.centerFrequencyHz ?? null,
        }),
      );
    } finally {
      frame?.release?.();
    }
  }

  /** What a reset throws away right now. */
  private discardPending(): SegmentRecord['discarded'] {
    const seg = this.segLog[this.segLog.length - 1];
    // A stream that ends before its first sample has no open segment and nothing to discard.
    if (seg === undefined) return { spectra: 0, fftFrames: 0, windowSamples: 0, inputSamples: 0n };
    const pend = this.spectrum.pending();
    const open = pend.fftFrames > 0 || pend.windowSamples > 0;
    const D = BigInt(this.plan.decimation);
    // The unfinished average started at the decimated index decIndex - (frames * N + fill).
    const pendDec = BigInt(pend.fftFrames * this.plan.fftSize + pend.windowSamples);
    const firstInput = seg.firstOutputSample + (this.decIndex - pendDec) * D;
    return {
      spectra: open ? 1 : 0,
      fftFrames: pend.fftFrames,
      windowSamples: pend.windowSamples,
      inputSamples: open && this.expectedNext !== null ? this.expectedNext - firstInput : 0n,
    };
  }

  private openSegment(
    reason: SegmentReason,
    events: readonly StreamEvent[],
    start: bigint,
    reanchor: boolean,
    centre: Hz | null,
    d: SegmentRecord['discarded'],
  ): void {
    const p = this.plan;
    const D = BigInt(p.decimation);
    if (reason !== 'start') this.segment++;
    if (reanchor) this.anchor = start;
    // R2: phase0 at the segment's first sample when re-anchored, else the exact function of the distance from the anchor.
    if (reanchor) this.nco.reset();
    else this.nco.setOffset(start - this.anchor);
    // R1: decimation phase 0 at the anchor, so the first output of this segment is the next grid index at or after start.
    const sinceAnchor = start - this.anchor;
    const until = Number((((D - (sinceAnchor % D)) % D) + D) % D);
    this.fir.reset(until);
    this.spectrum.reset();
    this.decIndex = 0n;
    const firstOut = start + BigInt(until);
    const warm = start + BigInt(p.taps.length - 1);
    const firstValid = warm <= firstOut ? firstOut : firstOut + ((warm - firstOut + D - 1n) / D) * D;
    this.segLog.push({
      segment: this.segment,
      reason,
      events: [...events],
      startSample: start,
      ncoAnchor: reanchor ? 'phase0' : 'index',
      centerFrequencyHz: centre,
      firstOutputSample: firstOut,
      firstValidOutputSample: firstValid,
      firstValidSpectrumSample: null,
      discarded: d,
    });
  }

  /** End of stream: an unfinished spectrum is discarded (policy 'discard'), counted, never zero-padded. */
  private finish(): SpectrumFrame[] {
    const d = this.discardPending();
    this.ended = {
      policy: 'discard',
      discardedFftFrames: d.fftFrames,
      discardedWindowSamples: d.windowSamples,
      discardedInputSamples: d.inputSamples,
    };
    return [];
  }

  dispose(): void {
    if (!this.disposed) this.engine?.dispose();
    this.disposed = true;
  }

  manifest(): RunManifest {
    const c = this.selection.capabilities;
    return {
      schema: RUN_SCHEMA,
      graph: this.plan.graph,
      graphSha256: this.plan.graphSha256,
      apiLevel: ABI_VERSION,
      backend: {
        id: c.id,
        abi: c.abi,
        fftBackend: c.fftBackend,
        ...(c.fftVersion ? { fftVersion: c.fftVersion } : {}),
        precision: c.precision,
        selection: { requested: this.selection.requested, reason: this.selection.reason },
      },
      source: {
        ...(this.info.label !== undefined ? { label: this.info.label } : {}),
        format: this.info.format,
        sampleRateHz: this.info.sampleRateHz,
        centerFrequencyHz: this.info.centerFrequencyHz,
        ...(this.options.inputSha256 ? { inputSha256: this.options.inputSha256 } : {}),
      },
      calibration: { state: 'uncalibrated' },
      counters: this.engine
        ? this.engine.counters()
        : {
            framesProcessed: this.frames,
            samplesProcessed: this.samples,
            firstSample: this.firstSample,
            nextSample: this.expectedNext,
            discontinuities: this.discontinuities,
            lostSamplesKnown: this.lostKnown,
            unknownLossEvents: this.unknownLoss,
            spectraEmitted: this.emitted,
          },
    };
  }
}
