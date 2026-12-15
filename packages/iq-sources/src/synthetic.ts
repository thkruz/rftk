import { DspError, type Hz, IQ_FORMATS, type IqData, type IqFormat, type StreamEvent } from '@rftk/dsp-types';
import { allocate, encodeComponent } from './format.js';
import { type Plan, type Run, RunSource } from './pump.js';
import { checkCentre, checkRate } from './raw.js';
import type { SourceInfo } from './types.js';

export type SyntheticComponent =
  | { type: 'tone'; freqHz: Hz; amplitude: number; phaseRad?: number }
  | { type: 'noise'; sigma: number }
  | { type: 'impairment'; kind: 'dc-offset'; i: number; q: number }
  | { type: 'impairment'; kind: 'clip'; level: number }
  | { type: 'impairment'; kind: 'cfo'; hz: Hz };

export interface SyntheticSpec {
  sampleRateHz: Hz;
  centerFrequencyHz?: Hz | null;
  format?: IqFormat;
  /** Mandatory (API.md 3.2). */
  seed: number;
  /** Samples delivered (removed gap samples are extra). Unbounded if absent. At most 2^53 - 1. */
  totalSamples?: bigint;
  /** Stream index of the first sample (default 0n). Lets tests run beyond 2^53 with short frames. */
  startSample?: bigint;
  originNs?: bigint;
  components: SyntheticComponent[];
  /** 'remove' emits a known loss and skips the indices; 'zero' writes real zeros with NO event. */
  injectGaps?: Array<{ atSample: bigint; lostSamples: bigint; fill: 'remove' | 'zero' }>;
}

// ---- exact tone phase: frac(phase0 + step * n) with n a bigint stream index, no rounding until the end -----------------
function decompose(x: number): [bigint, number] {
  if (x === 0) return [0n, 0];
  const dv = new DataView(new ArrayBuffer(8));
  dv.setFloat64(0, x);
  const hi = dv.getUint32(0);
  const lo = dv.getUint32(4);
  const sign = hi >>> 31 ? -1n : 1n;
  const e = (hi >>> 20) & 0x7ff;
  const frac = (BigInt(hi & 0xfffff) << 32n) | BigInt(lo);
  return e === 0 ? [sign * frac, -1074] : [sign * (frac | (1n << 52n)), e - 1075];
}
export function framePhase(phase0: number, step: number, n: bigint): number {
  const [m0, e0] = decompose(phase0);
  const [m1, e1] = decompose(step);
  const s = Math.max(0, -e0, -e1);
  const one = 1n << BigInt(s);
  let r = (m0 * (1n << BigInt(e0 + s)) + m1 * (1n << BigInt(e1 + s)) * n) % one;
  if (r < 0n) r += one;
  const v = Number(r) / 2 ** s;
  return v >= 1 ? 0 : v;
}

// ---- counter-based noise: a pure function of (seed, index, axis); Irwin-Hall of 12 uniforms, integer hashing only -------
function hash32(seed: number, lo: number, hi: number, ctr: number): number {
  let h = Math.imul(seed ^ 0x9e3779b9, 0x85ebca6b) ^ Math.imul(lo, 0xc2b2ae35);
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d) ^ Math.imul(hi + 0x7f4a7c15, 0x297a2d39);
  h = Math.imul(h ^ (h >>> 12), 0x85ebca6b) ^ Math.imul(ctr + 1, 0x9e3779b1);
  h = Math.imul(h ^ (h >>> 16), 0x7feb352d);
  h = Math.imul(h ^ (h >>> 15), 0x846ca68b);
  return (h ^ (h >>> 16)) >>> 0;
}
function gauss(seed: number, n: bigint, axis: number): number {
  const lo = Number(n & 0xffffffffn) | 0;
  const hi = Number((n >> 32n) & 0xffffffffn) | 0;
  let s = 0;
  for (let k = 0; k < 12; k++) s += hash32(seed, lo, hi, axis * 12 + k) / 4294967296;
  return s - 6;
}

class SyntheticSource extends RunSource {
  private centreNow: Hz | null;
  constructor(cfg: ConstructorParameters<typeof RunSource>[0]) {
    super(cfg);
    this.centreNow = cfg.info.centerFrequencyHz;
  }
  /** A parameter change: relabels the RF centre from the next frame; no sample value changes. */
  async retune(centerFrequencyHz: Hz): Promise<void> {
    if (typeof centerFrequencyHz !== 'number' || !Number.isFinite(centerFrequencyHz))
      throw new DspError('InvalidParameter', 'retune needs a finite frequency');
    this.centreNow = centerFrequencyHz;
    this.queueEvent({ kind: 'retune', centerFrequencyHz });
  }
  get currentCentre(): Hz | null {
    return this.centreNow;
  }
}

export function createSyntheticSource(spec: SyntheticSpec, opts: { realtime?: boolean; frameSamples?: number } = {}): SyntheticSource {
  const format = spec.format ?? 'cf32';
  if (!IQ_FORMATS.includes(format)) throw new DspError('UnsupportedFormat', `unsupported format ${String(format)}`);
  const fs = checkRate(spec.sampleRateHz);
  const centre = checkCentre(spec.centerFrequencyHz);
  if (typeof spec.seed !== 'number' || !Number.isInteger(spec.seed))
    throw new DspError('InvalidParameter', 'seed is mandatory and must be an integer');
  const seed = spec.seed | 0;
  const start = spec.startSample ?? 0n;
  if (start < 0n || start >= 1n << 64n) throw new DspError('InvalidParameter', 'startSample outside the u64 range');
  if (spec.totalSamples !== undefined && (spec.totalSamples < 1n || spec.totalSamples > BigInt(Number.MAX_SAFE_INTEGER)))
    throw new DspError('InvalidParameter', 'totalSamples must be 1 to 2^53-1');

  const tones: Array<{ amp: number; step: number; phase0: number }> = [];
  let sigma = 0;
  const imp: Array<(re: number, im: number, n: bigint) => [number, number]> = [];
  for (const c of spec.components) {
    if (c.type === 'tone') {
      if (!Number.isFinite(c.freqHz) || !Number.isFinite(c.amplitude))
        throw new DspError('InvalidParameter', 'tone needs finite freqHz and amplitude');
      tones.push({ amp: c.amplitude, step: c.freqHz / fs, phase0: (c.phaseRad ?? 0) / (2 * Math.PI) });
    } else if (c.type === 'noise') {
      if (!(c.sigma >= 0) || !Number.isFinite(c.sigma)) throw new DspError('InvalidParameter', 'noise sigma must be finite and >= 0');
      sigma = Math.sqrt(sigma * sigma + c.sigma * c.sigma);
    } else if (c.type === 'impairment') {
      if (c.kind === 'dc-offset') imp.push((re, im) => [re + c.i, im + c.q]);
      else if (c.kind === 'clip')
        imp.push((re, im) => [Math.max(-c.level, Math.min(c.level, re)), Math.max(-c.level, Math.min(c.level, im))]);
      else if (c.kind === 'cfo') {
        const step = c.hz / fs;
        imp.push((re, im, n) => {
          const th = 2 * Math.PI * framePhase(0, step, n);
          const cs = Math.cos(th);
          const sn = Math.sin(th);
          return [re * cs - im * sn, re * sn + im * cs];
        });
      } else throw new DspError('UnsupportedOperation', `impairment '${String((c as { kind: unknown }).kind)}' is not implemented`);
    } else
      throw new DspError(
        'UnsupportedOperation',
        `component type '${String((c as { type: unknown }).type)}' is not implemented (tone, noise, impairment dc-offset|clip|cfo only)`,
      );
  }

  const gaps = [...(spec.injectGaps ?? [])].sort((a, b) => (a.atSample < b.atSample ? -1 : a.atSample > b.atSample ? 1 : 0));
  for (let i = 0; i < gaps.length; i++) {
    const g = gaps[i]!;
    if (g.lostSamples < 1n || g.atSample < start)
      throw new DspError('InvalidParameter', 'gap needs lostSamples >= 1 and atSample >= startSample');
    if (g.fill !== 'remove' && g.fill !== 'zero') throw new DspError('InvalidParameter', "gap fill must be 'remove' or 'zero'");
    const prev = gaps[i - 1];
    if (prev && g.atSample < prev.atSample + prev.lostSamples + (prev.fill === 'remove' || g.fill === 'remove' ? 1n : 0n))
      throw new DspError('InvalidParameter', 'gaps overlap or touch');
  }
  const zeros = gaps.filter((g) => g.fill === 'zero');
  const removes = gaps.filter((g) => g.fill === 'remove');

  const planRuns = (): Plan => {
    const runs: Run[] = [];
    let cursor = start;
    let remaining = spec.totalSamples ?? BigInt(Number.MAX_SAFE_INTEGER);
    let before: StreamEvent[] = [];
    for (const g of removes) {
      const len = g.atSample - cursor;
      if (len < 1n || len >= remaining)
        throw new DspError('InvalidParameter', 'a removed gap must fall inside the delivered samples and not at a run start');
      runs.push({ firstIndex: cursor, dataPos: 0, count: Number(len), centre, before });
      remaining -= len;
      cursor = g.atSample + g.lostSamples;
      before = [{ kind: 'loss', count: 'known', lostSamples: g.lostSamples, cause: 'file-gap' }];
    }
    runs.push({ firstIndex: cursor, dataPos: 0, count: Number(remaining), centre, before });
    return { runs, truncatedBytes: 0n };
  };

  const produce = async (run: Run, off: number, n: number): Promise<IqData> => {
    const out = allocate(format, n);
    const first = run.firstIndex + BigInt(off);
    for (let k = 0; k < n; k++) {
      const idx = first + BigInt(k);
      let re = 0;
      let im = 0;
      if (!zeros.some((g) => idx >= g.atSample && idx < g.atSample + g.lostSamples)) {
        for (const t of tones) {
          const th = 2 * Math.PI * framePhase(t.phase0, t.step, idx);
          re += t.amp * Math.cos(th);
          im += t.amp * Math.sin(th);
        }
        if (sigma > 0) {
          re += sigma * gauss(seed, idx, 0);
          im += sigma * gauss(seed, idx, 1);
        }
        for (const f of imp) [re, im] = f(re, im, idx);
      }
      out[2 * k] = encodeComponent(format, re);
      out[2 * k + 1] = encodeComponent(format, im);
    }
    return out;
  };

  const info: SourceInfo = {
    format,
    sampleRateHz: fs,
    centerFrequencyHz: centre,
    centerFrequencyKnown: centre !== null,
    ...(spec.originNs !== undefined ? { originNs: spec.originNs } : {}),
    calibration: { state: 'uncalibrated' },
    capabilities: { live: false, seekable: true, retunable: true, finite: spec.totalSamples !== undefined, exactLossCounts: true },
    provenance: { kind: 'synthetic' },
  };
  return new SyntheticSource({
    info,
    format,
    frameSamples: opts.frameSamples ?? 4096,
    ...(opts.realtime ? { realtimeHz: fs } : {}),
    plan: async () => planRuns(),
    produce,
  });
}
