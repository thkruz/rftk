import { DspError, type IqData, type IqFormat, type IqFrame, type IqStreamInfo, type StreamEvent } from '@rftk/dsp-types';
import type { Source, SourceIdentity } from '../api/source.js';
import { sha256Hex } from '../sha256.js';

/** A cut in a sample array: the frame boundary falls at `at`, and the stream index advances by `skip` extra samples there. */
export interface Cut {
  /** Index (in complex samples) into the data array where the next frame starts. */
  readonly at: number;
  /** Extra stream-index advance beyond the contiguous count. Zero for an announced loss of unknown size. */
  readonly skip: bigint;
  /** Events attached to the first frame after the cut. */
  readonly events: readonly StreamEvent[];
}

export function bytesOf(data: IqData): Uint8Array {
  return new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
}

/** Shared framer: cuts `data` into frames of at most `frameSamples`, breaking at every cut. Frames are views, not copies. */
export async function* framesFromCuts(
  data: IqData,
  startSample: bigint,
  frameSamples: number,
  cuts: readonly Cut[],
  signal?: AbortSignal,
): AsyncGenerator<IqFrame> {
  const total = data.length / 2;
  const sorted = [...cuts].sort((a, b) => a.at - b.at);
  let i = 0;
  let stream = startSample;
  let ci = 0;
  let pending: readonly StreamEvent[] = [];
  while (i < total) {
    while (ci < sorted.length && (sorted[ci] as Cut).at <= i) {
      const c = sorted[ci++] as Cut;
      stream += c.skip;
      pending = pending.concat(c.events);
    }
    const nextCut = ci < sorted.length ? (sorted[ci] as Cut).at : total;
    const n = Math.min(frameSamples, nextCut - i, total - i);
    if (signal?.aborted) return;
    const frame: IqFrame = {
      data: data.subarray(2 * i, 2 * (i + n)),
      count: n,
      startSample: stream,
      ...(pending.length ? { events: pending } : {}),
    };
    pending = [];
    await Promise.resolve();
    if (signal?.aborted) return;
    yield frame;
    i += n;
    stream += BigInt(n);
  }
}

export type GapAnnounce = 'known' | 'unknown' | 'none';
export interface MemoryGap {
  /** Index (in complex samples) into the original recording where samples go missing. */
  readonly atSample: number;
  /** How many samples go missing. */
  readonly dropSamples: number;
  /**
   * 'known': the source reports a loss of exactly dropSamples and the stream index jumps by it.
   * 'unknown': the source reports a loss of unknown size and the stream index does not advance.
   * 'none': the stream index jumps and nothing is reported (the receiver must infer the gap).
   */
  readonly announce: GapAnnounce;
  readonly cause?: 'overrun' | 'usb-drop' | 'ring-overflow';
}
export interface MemorySourceOptions {
  readonly frameSamples?: number;
  readonly startSample?: bigint;
  readonly gaps?: readonly MemoryGap[];
  readonly identity?: Partial<SourceIdentity>;
}

/** Whole recording in memory, optionally with samples removed to model a loss. Deterministic; every `frames()` call restarts. */
export class MemorySource implements Source {
  readonly info: IqStreamInfo;
  readonly identity: SourceIdentity;
  readonly inputSha256: string;
  private readonly data: IqData;
  private readonly cuts: Cut[] = [];
  private readonly frameSamples: number;
  private readonly startSample: bigint;

  constructor(data: IqData, info: IqStreamInfo, options: MemorySourceOptions = {}) {
    this.info = info;
    this.identity = { adapter: 'memory', ...options.identity };
    this.frameSamples = options.frameSamples ?? 1000;
    this.startSample = options.startSample ?? 0n;
    if (!Number.isInteger(this.frameSamples) || this.frameSamples < 1)
      throw new DspError('InvalidParameter', 'frameSamples must be an integer >= 1');
    if (data.length % 2 !== 0) throw new DspError('MalformedFrame', 'data length must be even (interleaved I,Q)');
    const total = data.length / 2;
    const gaps = [...(options.gaps ?? [])].sort((a, b) => a.atSample - b.atSample);
    let prevEnd = 0;
    const pieces: IqData[] = [];
    let kept = 0;
    for (const g of gaps) {
      if (
        !Number.isInteger(g.atSample) ||
        !Number.isInteger(g.dropSamples) ||
        g.dropSamples < 1 ||
        g.atSample < prevEnd ||
        g.atSample + g.dropSamples >= total
      )
        throw new DspError(
          'InvalidParameter',
          `gap at ${g.atSample} dropping ${g.dropSamples} is outside the recording or overlaps another gap`,
        );
      pieces.push(data.subarray(2 * prevEnd, 2 * g.atSample));
      kept += g.atSample - prevEnd;
      const drop = BigInt(g.dropSamples);
      const cause = g.cause ?? 'overrun';
      this.cuts.push({
        at: kept,
        skip: g.announce === 'unknown' ? 0n : drop,
        events:
          g.announce === 'known'
            ? [{ kind: 'loss', count: 'known', lostSamples: drop, cause }]
            : g.announce === 'unknown'
              ? [{ kind: 'loss', count: 'unknown', cause }]
              : [],
      });
      prevEnd = g.atSample + g.dropSamples;
    }
    pieces.push(data.subarray(2 * prevEnd));
    this.data = pieces.length === 1 ? data : concat(pieces);
    this.inputSha256 = sha256Hex(bytesOf(this.data));
  }

  get samples(): number {
    return this.data.length / 2;
  }

  frames(signal?: AbortSignal): AsyncIterable<IqFrame> {
    return framesFromCuts(this.data, this.startSample, this.frameSamples, this.cuts, signal);
  }
}

function concat(pieces: IqData[]): IqData {
  const Ctor = (pieces[0] as IqData).constructor as new (n: number) => IqData;
  const out = new Ctor(pieces.reduce((s, p) => s + p.length, 0));
  let o = 0;
  for (const p of pieces) {
    (out as Float32Array).set(p as Float32Array, o);
    o += p.length;
  }
  return out;
}

export function bytesPerComplex(format: IqFormat): number {
  return format === 'cf32' ? 8 : format === 'cs16' ? 4 : 2;
}
