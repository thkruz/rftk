/**
 * Frequency error: a fixed offset plus a bounded drift, applied as a frequency shift of the whole input scene by
 * e(t) * fc, where e(t) is the apparent error (ppm * 1e-6, positive: signals appear above nominal).
 *
 * The phase is exact at the start of every fixed chunk of CHUNK samples (absolute sample index) and advances
 * linearly inside a chunk, so it is continuous, bounded in error by the drift curvature over one chunk, and the
 * same whatever the block sizes.
 *
 * Not modelled: the sample-clock part of the same crystal error. It scales baseband offsets by (1 + e), at most
 * |e| * fs / 2 = 2.1 Hz at the edge of a 2.4 MS/s span for 1.77 ppm, and slips the sample count by e * fs samples
 * per second (one sample per 0.4 s at 1 ppm, 2.4 MS/s). Output sample n corresponds to input sample n.
 */

import { type NoiseKey, uniform } from './rng.js';
import type { ClockModel } from './types.js';

export const CLOCK_CHUNK = 4096;

export class ClockError {
  readonly offsetPpm: number;
  readonly drift: ReadonlyArray<{ amplitudePpm: number; periodS: number; phaseRad: number }>;

  constructor(model: ClockModel, key: NoiseKey, offsetPpm?: number, driftOn = true) {
    this.offsetPpm = offsetPpm ?? model.offsetPpm;
    if (!Number.isFinite(this.offsetPpm)) throw new RangeError('frequency error must be finite');
    this.drift = driftOn
      ? model.drift.map((d, i) => {
          if (!(d.periodS > 0) || !Number.isFinite(d.amplitudePpm)) throw new RangeError('bad drift component');
          return { ...d, phaseRad: 2 * Math.PI * uniform(key, i) };
        })
      : [];
  }

  /** Apparent error at time t (s), ppm. Bounded by offset +- sum of drift amplitudes. */
  errorPpm(t: number): number {
    let e = this.offsetPpm;
    for (const d of this.drift) e += d.amplitudePpm * Math.sin((2 * Math.PI * t) / d.periodS + d.phaseRad);
    return e;
  }

  /** Integral of the error from 0 to t, ppm * s. */
  integralPpmS(t: number): number {
    let s = this.offsetPpm * t;
    for (const d of this.drift) {
      const w = (2 * Math.PI) / d.periodS;
      s += (d.amplitudePpm / w) * (Math.cos(d.phaseRad) - Math.cos(w * t + d.phaseRad));
    }
    return s;
  }

  /** Shift phase in cycles (fractional part only) at absolute sample n for centre fc and sample rate fs. */
  phaseCycles(n: number, fc: number, fs: number): number {
    const c = fc * 1e-6 * this.integralPpmS(n / fs);
    return c - Math.floor(c);
  }
}

/** Stateful rotator for the clock shift; exact at chunk starts, recurrence within a chunk. */
export class ClockRotator {
  private readonly clock_: ClockError;
  private readonly fc_: number;
  private readonly fs_: number;
  private chunk_ = -1;
  private stepRe_ = 1;
  private stepIm_ = 0;
  private re_ = 1;
  private im_ = 0;
  private next_ = 0;

  constructor(clock: ClockError, fc: number, fs: number) {
    this.clock_ = clock;
    this.fc_ = fc;
    this.fs_ = fs;
  }

  /** Rotates n complex samples in place, starting at absolute index n0 (must equal the previous call's end). */
  apply(buf: Float64Array, n0: number, n: number): void {
    if (this.chunk_ >= 0 && n0 !== this.next_) throw new Error('ClockRotator: samples must be contiguous');
    for (let j = 0; j < n; j++) {
      const idx = n0 + j;
      if (idx % CLOCK_CHUNK === 0 || this.chunk_ < 0) this.startChunk_(Math.floor(idx / CLOCK_CHUNK), idx);
      const xr = buf[2 * j] as number;
      const xi = buf[2 * j + 1] as number;
      buf[2 * j] = xr * this.re_ - xi * this.im_;
      buf[2 * j + 1] = xr * this.im_ + xi * this.re_;
      const r = this.re_ * this.stepRe_ - this.im_ * this.stepIm_;
      this.im_ = this.re_ * this.stepIm_ + this.im_ * this.stepRe_;
      this.re_ = r;
    }
    this.next_ = n0 + n;
  }

  private startChunk_(chunk: number, idx: number): void {
    const s = chunk * CLOCK_CHUNK;
    const p0 = this.clock_.phaseCycles(s, this.fc_, this.fs_);
    const c0 = this.fc_ * 1e-6 * this.clock_.integralPpmS(s / this.fs_);
    const c1 = this.fc_ * 1e-6 * this.clock_.integralPpmS((s + CLOCK_CHUNK) / this.fs_);
    const dCycles = (c1 - c0) / CLOCK_CHUNK;
    this.stepRe_ = Math.cos(2 * Math.PI * dCycles);
    this.stepIm_ = Math.sin(2 * Math.PI * dCycles);
    // Exact start of the chunk; if entering mid-chunk (first call), advance by the recurrence from the chunk start.
    this.re_ = Math.cos(2 * Math.PI * p0);
    this.im_ = Math.sin(2 * Math.PI * p0);
    for (let k = s; k < idx; k++) {
      const r = this.re_ * this.stepRe_ - this.im_ * this.stepIm_;
      this.im_ = this.re_ * this.stepIm_ + this.im_ * this.stepRe_;
      this.re_ = r;
    }
    this.chunk_ = chunk;
  }
}
