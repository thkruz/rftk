/**
 * Measurements are computed from spectrum frames and are only as good as the frames that arrived. A window collects every
 * frame delivered while it is open and turns invalid, with a reason, when anything it should have seen is missing:
 * an output sequence gap, input loss (ring overflow, pool exhaustion, frames stranded by a restart), a worker restart, or a
 * discontinuity (segment change) inside the window. Display drops never invalidate a window: the display path is a separate,
 * lossy, latest-wins view of the same stream.
 */
export interface MeasuredFrame {
  generation: number;
  outSeq: number;
  segment: bigint;
  first: bigint;
  last: bigint;
  framesAveraged: number;
  dbfs: Float32Array;
}
export type InvalidReason = 'output-gap' | 'input-loss' | 'worker-restart' | 'discontinuity' | 'worker-error';
export interface MeasurementResult {
  valid: boolean;
  reasons: InvalidReason[];
  frames: MeasuredFrame[];
  missingOutputs: number;
  inputLostFrames: number;
}

export class MeasurementWindow {
  readonly frames: MeasuredFrame[] = [];
  private readonly reasons = new Set<InvalidReason>();
  missingOutputs = 0;
  private closed = false;
  private lastSeq: number | null = null;
  private firstSegment: bigint | null = null;
  constructor(
    private readonly lostAtOpen: number,
    private readonly lostNow: () => number,
    private readonly generationAtOpen: number,
  ) {}

  /** Called by the client for every delivered frame, before any display decision. */
  observe(f: MeasuredFrame): void {
    if (this.closed) return;
    if (f.generation !== this.generationAtOpen) this.reasons.add('worker-restart');
    else if (this.lastSeq !== null && f.outSeq !== this.lastSeq + 1) {
      this.reasons.add('output-gap');
      this.missingOutputs += (f.outSeq - this.lastSeq - 1) >>> 0;
    }
    this.lastSeq = f.outSeq;
    if (this.firstSegment === null) this.firstSegment = f.segment;
    else if (f.segment !== this.firstSegment) this.reasons.add('discontinuity');
    this.frames.push(f);
  }
  /** The client reports events that do not arrive as frames. */
  mark(r: InvalidReason, missing = 0): void {
    if (this.closed) return;
    this.reasons.add(r);
    this.missingOutputs += missing;
  }
  finish(): MeasurementResult {
    this.closed = true;
    const lost = this.lostNow() - this.lostAtOpen;
    if (lost > 0) this.reasons.add('input-loss');
    return {
      valid: this.reasons.size === 0,
      reasons: [...this.reasons],
      frames: this.frames,
      missingOutputs: this.missingOutputs,
      inputLostFrames: lost,
    };
  }
}

/** Latest-wins view for the display. Replacing an unread frame is a display drop, counted here and nowhere else. */
export class DisplaySink<T> {
  private pending: T | null = null;
  displayDropped = 0;
  delivered = 0;
  offer(v: T): void {
    if (this.pending !== null) this.displayDropped++;
    this.pending = v;
  }
  take(): T | null {
    const v = this.pending;
    this.pending = null;
    if (v !== null) this.delivered++;
    return v;
  }
}
