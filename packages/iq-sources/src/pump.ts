import { DspError, type Hz, type IqData, type IqFormat, type IqFrame, type StreamEvent } from '@rftk/dsp-types';
import { allocate } from './format.js';
import type { IqSink, IqSource, SourceInfo, SourceStats } from './types.js';

/** A contiguous run of stream indices that the source can deliver. Runs are in ascending index order. */
export interface Run {
  /** Absolute stream index of the run's first sample. */
  readonly firstIndex: bigint;
  /** Position of the run's first sample in the backing data (file sample position); unused by synthetic sources. */
  readonly dataPos: number;
  readonly count: number;
  /** RF centre during this run (null = unknown). */
  readonly centre: Hz | null;
  /** Events that precede the run's first frame when it is reached by playing on from the previous run. */
  readonly before: readonly StreamEvent[];
}
export interface Plan {
  readonly runs: readonly Run[];
  readonly truncatedBytes: bigint;
}
export interface PumpConfig {
  readonly info: SourceInfo;
  readonly format: IqFormat;
  readonly frameSamples: number;
  readonly loop?: boolean;
  /** Pacing in samples per second; absent = free running. */
  readonly realtimeHz?: number;
  /** Called once at start; returns the plan (may read the file size, verify hashes, reject). */
  plan(): Promise<Plan>;
  produce(run: Run, offset: number, count: number): Promise<IqData>;
  close?(): Promise<void>;
}

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** Shared frame pump: the source owns timing and loss, the sink owns buffering. Ends the stream with one empty `end` frame. */
export class RunSource implements IqSource {
  readonly stats: SourceStats = { framesOut: 0n, samplesOut: 0n, samplesLost: 0n, deviceOverruns: 0n, truncatedBytes: 0n };
  readonly completed: Promise<void>;
  private resolveDone!: () => void;
  private plan: Plan | null = null;
  private started = false;
  private stopped = false;
  private disposed = false;
  private pendingSeek: bigint | null = null;
  private queued: StreamEvent[] = [];
  private pump: Promise<void> | null = null;
  private centre: Hz | null;

  constructor(private readonly cfg: PumpConfig) {
    if (!Number.isInteger(cfg.frameSamples) || cfg.frameSamples < 1)
      throw new DspError('InvalidParameter', 'frameSamples must be a positive integer');
    this.centre = cfg.info.centerFrequencyHz;
    this.completed = new Promise<void>((r) => (this.resolveDone = r));
  }
  async seek(sample: bigint): Promise<void> {
    if (!this.cfg.info.capabilities.seekable) throw new DspError('UnsupportedOperation', 'this source cannot seek');
    if (typeof sample !== 'bigint') throw new DspError('InvalidParameter', 'seek target must be a bigint');
    this.pendingSeek = sample;
  }
  get info(): SourceInfo {
    return this.cfg.info;
  }
  /** Queue an event for the next frame boundary (used by synthetic retune). */
  queueEvent(e: StreamEvent): void {
    this.queued.push(e);
  }

  async start(sink: IqSink): Promise<void> {
    if (this.disposed) throw new DspError('Disposed', 'source is disposed');
    if (this.started) throw new DspError('UnsupportedOperation', 'source already started');
    this.started = true;
    try {
      this.plan = await this.cfg.plan();
    } catch (e) {
      this.resolveDone();
      throw e;
    }
    this.stats.truncatedBytes = this.plan.truncatedBytes;
    if (this.plan.runs.length === 0) {
      this.resolveDone();
      throw new DspError('InvalidParameter', 'the source has no samples to deliver');
    }
    this.pump = this.loop(sink).then(
      () => this.resolveDone(),
      (e) => {
        sink.fail(e instanceof DspError ? e : new DspError('SourceFailed', (e as Error).message));
        this.resolveDone();
      },
    );
  }

  private locate(sample: bigint): { ri: number; off: number } {
    const runs = (this.plan as Plan).runs;
    for (let i = 0; i < runs.length; i++) {
      const r = runs[i] as Run;
      if (sample >= r.firstIndex && sample < r.firstIndex + BigInt(r.count)) return { ri: i, off: Number(sample - r.firstIndex) };
    }
    throw new DspError('InvalidParameter', `seek target ${sample} is outside the delivered samples`);
  }

  private async loop(sink: IqSink): Promise<void> {
    const runs = (this.plan as Plan).runs;
    let ri = 0;
    let off = 0;
    let carry: StreamEvent[] = [];
    let first = true;
    let nextIndex = (runs[0] as Run).firstIndex;
    const t0 = process.hrtime.bigint();
    let produced = 0;
    while (!this.stopped) {
      let ev: StreamEvent[] = [];
      if (this.pendingSeek !== null) {
        const target = this.pendingSeek;
        this.pendingSeek = null;
        ({ ri, off } = this.locate(target));
        ev.push({ kind: 'seek', toSample: target, indexAuthoritative: true });
        const c = (runs[ri] as Run).centre;
        if (c !== this.centre) ev.push({ kind: 'retune', centerFrequencyHz: c });
        this.centre = c;
        first = false;
      } else if (ri >= runs.length) {
        if (!this.cfg.loop) break;
        ri = 0;
        off = 0;
        ev.push({ kind: 'seek', toSample: (runs[0] as Run).firstIndex, indexAuthoritative: true });
        const c = (runs[0] as Run).centre;
        if (c !== this.centre) ev.push({ kind: 'retune', centerFrequencyHz: c });
        this.centre = c;
      } else if (off === 0 && !first) {
        const run = runs[ri] as Run;
        ev.push(...run.before);
        for (const e of run.before) {
          if (e.kind === 'loss' && e.count === 'known') this.stats.samplesLost += e.lostSamples;
          if (e.kind === 'retune') this.centre = e.centerFrequencyHz;
        }
      }
      if (this.queued.length) {
        for (const e of this.queued) if (e.kind === 'retune') this.centre = e.centerFrequencyHz;
        ev.push(...this.queued);
        this.queued = [];
      }
      first = false;
      ev = [...carry, ...ev];
      carry = [];
      const run = runs[ri] as Run;
      const n = Math.min(this.cfg.frameSamples, run.count - off);
      const start = run.firstIndex + BigInt(off);
      await sink.whenReady();
      if (this.stopped) break;
      if (this.cfg.realtimeHz) {
        const due = (produced / this.cfg.realtimeHz) * 1000;
        const now = Number(process.hrtime.bigint() - t0) / 1e6;
        if (due > now) await sleep(due - now);
      }
      const data = await this.cfg.produce(run, off, n);
      let sent = 0;
      while (sent < n && !this.stopped) {
        const part = sent === 0 ? data : (data.subarray(2 * sent) as IqData);
        const frame: IqFrame = {
          data: part,
          count: n - sent,
          startSample: start + BigInt(sent),
          ...(ev.length && sent === 0 ? { events: ev } : {}),
          ...(this.cfg.realtimeHz ? { arrivalNs: process.hrtime.bigint() } : {}),
        };
        const r = sink.push(frame);
        sent += r.accepted;
        if (sent < n) await sink.whenReady();
        if (r.accepted === 0 && sent < n && sink.pressure === 'full' && this.cfg.info.capabilities.live) {
          this.stats.samplesLost += BigInt(n - sent);
          break;
        }
      }
      this.stats.framesOut++;
      this.stats.samplesOut += BigInt(n);
      produced += n;
      off += n;
      nextIndex = start + BigInt(n);
      if (off >= run.count) {
        ri++;
        off = 0;
      }
    }
    if (!this.stopped) {
      sink.push({ data: allocate(this.cfg.format, 0), count: 0, startSample: nextIndex, events: [{ kind: 'end' }] });
    }
  }

  async stop(): Promise<void> {
    this.stopped = true;
    await this.pump;
    this.resolveDone();
  }
  async dispose(): Promise<void> {
    await this.stop();
    this.disposed = true;
    await this.cfg.close?.();
  }
}
