import {
  ABI_VERSION,
  DspError,
  RUN_SCHEMA,
  type IqFrame,
  type RunManifest,
  type SpectrumFrame,
} from '@rftk/dsp-types';
import { type BackendId } from '@rftk/dsp-types';
import { selectBackend } from './backend.js';
import { type CompiledPlan, compileGraph } from './compile.js';
import { validateFrame } from './frame.js';
import { Fir, Nco, Spectrum, convertIq, enbwBins, windowCoefficients } from './kernels.js';
import type { GraphSpec, IqStreamInfo } from '@rftk/dsp-types';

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
  private readonly spectrum: Spectrum;
  private readonly binWidthHz: number;
  private readonly enbw: number;
  private readonly captured: number[] | null;
  private disposed = false;
  private expectedNext: bigint | null = null;
  private segment = 0;
  private segmentStart = 0n;
  private decIndex = 0n;
  private frames = 0n;
  private samples = 0n;
  private firstSample: bigint | null = null;
  private discontinuities = 0n;
  private lostKnown = 0n;
  private unknownLoss = 0n;
  private emitted = 0n;
  private lastContiguous = true;

  constructor(
    spec: GraphSpec,
    private readonly info: IqStreamInfo,
    private readonly options: PipelineOptions = {},
  ) {
    this.selection = selectBackend(options.backend ?? 'auto');
    if (this.selection.capabilities.id !== 'ts') throw new DspError('BackendUnavailable', `backend '${this.selection.capabilities.id}' has no implementation in @rftk/dsp phase 1`);
    this.plan = compileGraph(spec, info, { fftSizes: this.selection.capabilities.fftSizes });
    const p = this.plan;
    this.scratch = new Float32Array(2 * p.blockSamples);
    this.decBuf = new Float32Array(2 * (Math.floor(p.blockSamples / p.decimation) + 1));
    this.nco = new Nco(p.mixHz / info.sampleRateHz, p.mixPhaseCycles);
    this.fir = new Fir(p.taps, p.decimation, p.highPrecisionFir, p.blockSamples);
    this.spectrum = new Spectrum(p.fftSize, p.window, p.averages);
    this.binWidthHz = p.outputRateHz / p.fftSize;
    this.enbw = enbwBins(windowCoefficients(p.window, p.fftSize));
    this.captured = options.captureDecimated ? [] : null;
  }

  get ncoPhaseCycles(): number {
    return this.nco.phaseCycles;
  }
  get decimated(): Float32Array {
    return Float32Array.from(this.captured ?? []);
  }

  private resetState(): void {
    this.nco.reset();
    this.fir.reset();
    this.spectrum.reset();
    this.decIndex = 0n;
  }

  /** Feeds one frame; returns the spectrum frames completed by it. Never returns a frame that spans a discontinuity. */
  push(frame: IqFrame): SpectrumFrame[] {
    try {
      if (this.disposed) throw new DspError('Disposed', 'pipeline is disposed');
      const count = validateFrame(this.info.format, frame);
      let disc = false;
      for (const e of frame.events ?? []) {
        if (e.kind === 'rate-change') throw new DspError('ReconfigurationRequired', 'sample rate changed; compile a new pipeline');
        if (e.kind === 'end') continue;
        disc = true;
        if (e.kind === 'loss') {
          if (e.count === 'known') this.lostKnown += e.lostSamples;
          else this.unknownLoss += 1n;
        }
      }
      if (this.expectedNext !== null && frame.startSample !== this.expectedNext) {
        if (!disc) this.unknownLoss += 1n; // inferred: nobody explained the jump (API.md 2.4)
        disc = true;
      }
      if (this.expectedNext === null) {
        this.segmentStart = frame.startSample;
        this.firstSample = frame.startSample;
        disc = false;
      } else if (disc) {
        this.resetState();
        this.segment++;
        this.segmentStart = frame.startSample;
        this.discontinuities++;
      }
      this.lastContiguous = !disc;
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
          out.push({
            kind: 'spectrum', blockId: p.spectrumBlockId, segment: this.segment,
            firstSample: this.segmentStart + s.firstIndex * D, lastSample: this.segmentStart + s.lastIndex * D,
            sampleRateHz: p.outputRateHz, binCount: p.fftSize, binWidthHz: this.binWidthHz, enbwBins: this.enbw, window: p.window,
            dbfs: s.dbfs, framesAveraged: s.framesAveraged, contiguous: this.lastContiguous,
            validity: { coherent: true, segment: this.segment }, calibration: { state: 'uncalibrated' },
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

  dispose(): void {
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
        id: c.id, abi: c.abi, fftBackend: c.fftBackend, ...(c.fftVersion ? { fftVersion: c.fftVersion } : {}), precision: c.precision,
        selection: { requested: this.selection.requested, reason: this.selection.reason },
      },
      source: {
        ...(this.info.label !== undefined ? { label: this.info.label } : {}), format: this.info.format, sampleRateHz: this.info.sampleRateHz,
        centerFrequencyHz: this.info.centerFrequencyHz, ...(this.options.inputSha256 ? { inputSha256: this.options.inputSha256 } : {}),
      },
      calibration: { state: 'uncalibrated' },
      counters: {
        framesProcessed: this.frames, samplesProcessed: this.samples, firstSample: this.firstSample, nextSample: this.expectedNext,
        discontinuities: this.discontinuities, lostSamplesKnown: this.lostKnown, unknownLossEvents: this.unknownLoss, spectraEmitted: this.emitted,
      },
    };
  }
}
