import {
  type BlockSpec,
  DEFAULT_LIMITS,
  DspError,
  GRAPH_SCHEMA,
  type GraphSpec,
  IQ_FORMATS,
  type IqStreamInfo,
  type ResourceLimits,
  type WindowName,
} from '@rftk/dsp-types';
import { graphHash } from './graph.js';
import { isPow2 } from './kernels.js';

export interface CompiledPlan {
  readonly graph: GraphSpec;
  readonly graphSha256: string;
  readonly info: IqStreamInfo;
  readonly limits: ResourceLimits;
  readonly blockSamples: number;
  readonly mixHz: number;
  readonly mixPhaseCycles: number;
  readonly taps: readonly number[];
  readonly decimation: number;
  readonly highPrecisionFir: boolean;
  readonly fftSize: number;
  readonly window: WindowName;
  readonly averages: number;
  readonly spectrumBlockId: string;
  readonly outputRateHz: number;
  readonly memoryBytes: number;
}

const ORDER: Record<string, number> = { convert: 0, 'nco-mix': 1, fir: 2, spectrum: 3 };
const WINDOWS = new Set(['rect', 'hann', 'blackman-harris-4']);
const bad = (m: string, id?: string) => new DspError('InvalidParameter', m, id);
const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/** Memory in bytes the TS backend allocates for these parameters (mirrors the Rust estimate in structure, not byte for byte). */
export function memoryEstimate(blockSamples: number, taps: number, decimation: number, fftSize: number): number {
  return 8 * blockSamples + 8 * (Math.floor(blockSamples / decimation) + 1) + 12 * taps + 8 * (taps - 1 + blockSamples) + fftSize * 36;
}

/**
 * Compile-time validation. Everything is checked here, before a pipeline allocates a buffer or sees a sample:
 * graph version, closed block set, chain shape, stream info, parameter ranges, backend limits and resource limits.
 */
export function compileGraph(spec: GraphSpec, info: IqStreamInfo, opts: { fftSizes?: 'pow2' | 'any' } = {}): CompiledPlan {
  if (typeof spec !== 'object' || spec === null || spec.schema !== GRAPH_SCHEMA)
    throw new DspError('InvalidGraph', `graph schema must be ${GRAPH_SCHEMA}`);
  const limits: ResourceLimits = { ...DEFAULT_LIMITS, ...(spec.options?.limits ?? {}) };
  if (!IQ_FORMATS.includes(info.format)) throw new DspError('UnsupportedFormat', `unsupported IQ format '${String(info.format)}'`);
  if (!finite(info.sampleRateHz) || info.sampleRateHz <= 0) throw bad('sample rate must be finite and positive');
  if (info.sampleRateHz > limits.maxSampleRateHz)
    throw new DspError('ResourceLimitExceeded', `sample rate ${info.sampleRateHz} Hz exceeds ${limits.maxSampleRateHz}`);
  if (!Array.isArray(spec.blocks) || spec.blocks.length === 0) throw new DspError('InvalidGraph', 'graph has no blocks');
  if (spec.blocks.length > limits.maxBlocks)
    throw new DspError('ResourceLimitExceeded', `${spec.blocks.length} blocks exceeds ${limits.maxBlocks}`);

  const ids = new Set<string>();
  let last = -1;
  const by: Partial<Record<string, BlockSpec>> = {};
  for (const b of spec.blocks) {
    if (typeof b?.id !== 'string' || b.id === '' || b.id.includes('.'))
      throw new DspError('InvalidGraph', 'block ids must be non-empty strings without "."');
    if (ids.has(b.id)) throw new DspError('InvalidGraph', `duplicate block id '${b.id}'`, b.id);
    ids.add(b.id);
    const ord = ORDER[b.kind as string];
    if (ord === undefined)
      throw new DspError(
        'InvalidGraph',
        `unsupported block kind '${String(b.kind)}' (phase 1 supports convert, nco-mix, fir, spectrum)`,
        b.id,
      );
    if (ord <= last)
      throw new DspError(
        'InvalidGraph',
        'phase 1 graphs are one linear chain: convert, nco-mix, fir, spectrum, each at most once, in that order',
        b.id,
      );
    last = ord;
    by[b.kind] = b;
  }
  const sp = by.spectrum;
  if (sp?.kind !== 'spectrum') throw new DspError('InvalidGraph', 'graph needs a spectrum block');
  if (spec.blocks[spec.blocks.length - 1] !== sp) throw new DspError('InvalidGraph', 'spectrum must be the last block');
  // edges: exactly consecutive, id.out -> id.in
  if (!Array.isArray(spec.edges) || spec.edges.length !== spec.blocks.length - 1)
    throw new DspError('InvalidGraph', 'edges must connect the blocks in chain order');
  spec.blocks.slice(0, -1).forEach((b, i) => {
    const e = spec.edges[i];
    const next = spec.blocks[i + 1] as BlockSpec;
    if (e?.from !== `${b.id}.out` || e?.to !== `${next.id}.in`)
      throw new DspError('InvalidGraph', `edge ${i} must be ${b.id}.out -> ${next.id}.in`);
  });
  if (!Array.isArray(spec.outputs) || spec.outputs.length !== 1 || spec.outputs[0] !== sp.id)
    throw new DspError('InvalidGraph', 'outputs must be exactly the spectrum block');

  const fs = info.sampleRateHz;
  let mixHz = 0;
  let mixPhaseCycles = 0;
  const nco = by['nco-mix'];
  if (nco?.kind === 'nco-mix') {
    if (!finite(nco.freqHz) || Math.abs(nco.freqHz) > fs / 2) throw bad('nco-mix freqHz must be finite with |f| <= fs/2', nco.id);
    if (nco.phaseRad !== undefined && !finite(nco.phaseRad)) throw bad('nco-mix phaseRad must be finite', nco.id);
    mixHz = nco.freqHz;
    mixPhaseCycles = (nco.phaseRad ?? 0) / (2 * Math.PI);
  }
  let taps: readonly number[] = [1];
  let decimation = 1;
  let highPrecisionFir = false;
  const fir = by.fir;
  if (fir?.kind === 'fir') {
    if (!Array.isArray(fir.taps) || fir.taps.length === 0 || !fir.taps.every(finite))
      throw bad('fir taps must be a non-empty array of finite numbers', fir.id);
    if (fir.taps.length > limits.maxTaps)
      throw new DspError('ResourceLimitExceeded', `${fir.taps.length} taps exceeds ${limits.maxTaps}`, fir.id);
    decimation = fir.decimation ?? 1;
    if (!Number.isInteger(decimation) || decimation < 1) throw bad('fir decimation must be an integer >= 1', fir.id);
    if (decimation > limits.maxDecimation)
      throw new DspError('ResourceLimitExceeded', `decimation ${decimation} exceeds ${limits.maxDecimation}`, fir.id);
    if (fir.precision !== undefined && fir.precision !== 'standard' && fir.precision !== 'high')
      throw bad('fir precision must be standard or high', fir.id);
    taps = fir.taps;
    highPrecisionFir = fir.precision === 'high';
  }
  if (!Number.isInteger(sp.size) || sp.size < 2) throw bad('spectrum size must be an integer >= 2', sp.id);
  if (sp.size > limits.maxFftSize) throw new DspError('ResourceLimitExceeded', `FFT size ${sp.size} exceeds ${limits.maxFftSize}`, sp.id);
  if ((opts.fftSizes ?? 'pow2') === 'pow2' && !isPow2(sp.size))
    throw new DspError('UnsupportedOperation', `the ts backend supports power-of-two FFT sizes only, got ${sp.size}`, sp.id);
  if (!WINDOWS.has(sp.window)) throw bad(`unknown window '${String(sp.window)}'`, sp.id);
  if (sp.detector !== 'power-average')
    throw new DspError('UnsupportedOperation', `detector '${String(sp.detector)}' is not implemented in phase 1`, sp.id);
  let averages: number;
  if (sp.averaging?.mode === 'none') averages = 1;
  else if (sp.averaging?.mode === 'linear') {
    averages = sp.averaging.frames;
    if (!Number.isInteger(averages) || averages < 1) throw bad('linear averaging needs an integer frames >= 1', sp.id);
  } else
    throw new DspError(
      'UnsupportedOperation',
      `averaging mode '${String((sp.averaging as { mode?: string } | undefined)?.mode)}' is not implemented in phase 1`,
      sp.id,
    );

  const blockSamples = spec.options?.blockSamples ?? 4096;
  if (!Number.isInteger(blockSamples) || blockSamples < 1 || blockSamples > limits.maxBlockSamples)
    throw new DspError('ResourceLimitExceeded', `blockSamples ${blockSamples} outside 1..${limits.maxBlockSamples}`);
  const memoryBytes = memoryEstimate(blockSamples, taps.length, decimation, sp.size);
  if (memoryBytes > limits.maxMemoryBytes)
    throw new DspError('ResourceLimitExceeded', `plan needs ${memoryBytes} bytes, limit ${limits.maxMemoryBytes}`);

  return {
    graph: spec,
    graphSha256: graphHash(spec),
    info,
    limits,
    blockSamples,
    mixHz,
    mixPhaseCycles,
    taps,
    decimation,
    highPrecisionFir,
    fftSize: sp.size,
    window: sp.window,
    averages,
    spectrumBlockId: sp.id,
    outputRateHz: fs / decimation,
    memoryBytes,
  };
}
