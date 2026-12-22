/** Small streaming DSP blocks: phase-accumulator mixer, FM discriminator, de-emphasis, DC blocker, biquad, AGC. */

const RENORM_INTERVAL = 128;

/**
 * Complex phase-accumulator mixer. Multiplies the stream by exp(-j 2 pi offset n / rate), moving a signal at +offset to 0.
 * The phasor is advanced by a fixed rotation per sample and renormalised on a sample counter, so output does not depend
 * on how the stream is chunked, and changing the offset keeps the phase continuous.
 */
export class Mixer {
  private pr = 1;
  private pi = 0;
  private cr = 1;
  private ci = 0;
  private count = 0;

  constructor(
    readonly rateHz: number,
    offsetHz = 0,
  ) {
    this.setOffsetHz(offsetHz);
  }

  setOffsetHz(hz: number): void {
    const w = (2 * Math.PI * hz) / this.rateHz;
    this.cr = Math.cos(w);
    this.ci = -Math.sin(w);
  }

  /** Mixes n interleaved complex samples (Float32 or Float64) into out. A negative offset gives a positive-frequency oscillator. */
  process(inp: ArrayLike<number>, n: number, out: Float64Array): void {
    let pr = this.pr;
    let pi = this.pi;
    const cr = this.cr;
    const ci = this.ci;
    let count = this.count;
    for (let k = 0; k < n; k++) {
      const xr = inp[2 * k]!;
      const xi = inp[2 * k + 1]!;
      out[2 * k] = xr * pr - xi * pi;
      out[2 * k + 1] = xr * pi + xi * pr;
      const nr = pr * cr - pi * ci;
      pi = pr * ci + pi * cr;
      pr = nr;
      if (++count === RENORM_INTERVAL) {
        count = 0;
        const g = 1 / Math.hypot(pr, pi);
        pr *= g;
        pi *= g;
      }
    }
    this.pr = pr;
    this.pi = pi;
    this.count = count;
  }
}

/**
 * Quadrature FM discriminator: arg(x[n] * conj(x[n-1])) scaled by rate / (2 pi deviation), so a deviation of
 * +-deviationHz gives +-1.0. A zero-magnitude sample gives 0 (atan2(0, 0)), never NaN.
 */
export class FmDiscriminator {
  private pr = 0;
  private pi = 0;
  readonly scale: number;

  constructor(rateHz: number, deviationHz: number) {
    this.scale = rateHz / (2 * Math.PI * deviationHz);
  }

  reset(): void {
    this.pr = 0;
    this.pi = 0;
  }

  /** Reads n interleaved complex samples, writes n real samples. */
  process(inp: Float64Array, n: number, out: Float64Array): void {
    let pr = this.pr;
    let pi = this.pi;
    const s = this.scale;
    for (let k = 0; k < n; k++) {
      const xr = inp[2 * k]!;
      const xi = inp[2 * k + 1]!;
      out[k] = Math.atan2(xi * pr - xr * pi, xr * pr + xi * pi) * s;
      pr = xr;
      pi = xi;
    }
    this.pr = pr;
    this.pi = pi;
  }
}

/**
 * Single-pole de-emphasis, H(s) = 1 / (1 + s tau), by the bilinear transform pre-warped to match the analog response
 * exactly at 3 kHz.
 */
export class Deemphasis {
  private readonly b0: number;
  private readonly a1: number;
  private x1 = 0;
  private y1 = 0;

  constructor(rateHz: number, tauS: number) {
    const w0 = 2 * Math.PI * 3000;
    const k = w0 / Math.tan(w0 / (2 * rateHz));
    this.b0 = 1 / (1 + tauS * k);
    this.a1 = (1 - tauS * k) / (1 + tauS * k);
  }

  reset(): void {
    this.x1 = 0;
    this.y1 = 0;
  }

  process(buf: Float64Array, n: number): void {
    let x1 = this.x1;
    let y1 = this.y1;
    for (let k = 0; k < n; k++) {
      const x = buf[k]!;
      const y = this.b0 * (x + x1) - this.a1 * y1;
      buf[k] = y;
      x1 = x;
      y1 = y;
    }
    this.x1 = x1;
    this.y1 = y1;
  }
}

/** First-order DC blocker y[n] = x[n] - x[n-1] + r y[n-1] with the corner at cornerHz. */
export class DcBlocker {
  private readonly r: number;
  private x1 = 0;
  private y1 = 0;

  constructor(rateHz: number, cornerHz = 20) {
    this.r = Math.exp((-2 * Math.PI * cornerHz) / rateHz);
  }

  reset(): void {
    this.x1 = 0;
    this.y1 = 0;
  }

  process(buf: Float64Array, n: number): void {
    let x1 = this.x1;
    let y1 = this.y1;
    const r = this.r;
    for (let k = 0; k < n; k++) {
      const x = buf[k]!;
      const y = x - x1 + r * y1;
      buf[k] = y;
      x1 = x;
      y1 = y;
    }
    this.x1 = x1;
    this.y1 = y1;
  }
}

/** Second-order Butterworth high-pass biquad (direct form I). */
export class HighpassBiquad {
  private readonly b0: number;
  private readonly b1: number;
  private readonly b2: number;
  private readonly a1: number;
  private readonly a2: number;
  private x1 = 0;
  private x2 = 0;
  private y1 = 0;
  private y2 = 0;

  constructor(rateHz: number, cornerHz: number) {
    const w = (2 * Math.PI * cornerHz) / rateHz;
    const alpha = Math.sin(w) / (2 * Math.SQRT1_2);
    const c = Math.cos(w);
    const a0 = 1 + alpha;
    this.b0 = (1 + c) / 2 / a0;
    this.b1 = -(1 + c) / a0;
    this.b2 = (1 + c) / 2 / a0;
    this.a1 = (-2 * c) / a0;
    this.a2 = (1 - alpha) / a0;
  }

  reset(): void {
    this.x1 = this.x2 = this.y1 = this.y2 = 0;
  }

  process(buf: Float64Array, n: number): void {
    let { x1, x2, y1, y2 } = this;
    for (let k = 0; k < n; k++) {
      const x = buf[k]!;
      const y = this.b0 * x + this.b1 * x1 + this.b2 * x2 - this.a1 * y1 - this.a2 * y2;
      buf[k] = y;
      x2 = x1;
      x1 = x;
      y2 = y1;
      y1 = y;
    }
    this.x1 = x1;
    this.x2 = x2;
    this.y1 = y1;
    this.y2 = y2;
  }
}

/**
 * Slow peak AGC for SSB and CW audio. The level follows the input peak instantly upward and decays with decayS, so the
 * output magnitude never exceeds target. Gain is target / max(level, floor); silence stays silent and finite.
 */
export class PeakAgc {
  private level = 0;
  private readonly decay: number;

  constructor(
    rateHz: number,
    readonly target = 0.5,
    decayS = 0.5,
    readonly floor = 1e-6,
  ) {
    this.decay = Math.exp(-1 / (decayS * rateHz));
  }

  reset(): void {
    this.level = 0;
  }

  /** Envelope level, for carrying the AGC state from one chain to another. */
  get state(): number {
    return this.level;
  }

  setState(level: number): void {
    this.level = level;
  }

  process(buf: Float64Array, n: number): void {
    let level = this.level;
    const d = this.decay;
    for (let k = 0; k < n; k++) {
      const x = buf[k]!;
      const a = Math.abs(x);
      level = a > level ? a : level * d;
      buf[k] = (x * this.target) / Math.max(level, this.floor);
    }
    this.level = level;
  }
}

/**
 * AM carrier-level AGC: tracks the mean envelope with a slow one-pole (running mean for the first tauS seconds, so the
 * start is not biased by the modulation phase) and outputs envelope / level - 1, clamped to +-limit. 100 percent
 * modulation gives about +-1.0.
 */
export class CarrierAgc {
  private level = 0;
  private count = 0;
  private readonly alpha: number;

  constructor(
    rateHz: number,
    tauS = 0.5,
    readonly floor = 1e-9,
    readonly limit = 3,
  ) {
    this.alpha = 1 - Math.exp(-1 / (tauS * rateHz));
  }

  reset(): void {
    this.level = 0;
    this.count = 0;
  }

  /** Mean envelope and the count of samples averaged so far, for carrying the AGC state from one chain to another. */
  get state(): { level: number; count: number } {
    return { level: this.level, count: this.count };
  }

  setState(s: { level: number; count: number }): void {
    this.level = s.level;
    this.count = s.count;
  }

  /** buf holds envelope values on input and AM audio on output. */
  process(buf: Float64Array, n: number): void {
    let level = this.level;
    let count = this.count;
    const alpha = this.alpha;
    for (let k = 0; k < n; k++) {
      const e = buf[k]!;
      const a = Math.max(alpha, 1 / (count + 1));
      level += a * (e - level);
      if (count < 1e9) count++;
      const v = e / Math.max(level, this.floor) - 1;
      buf[k] = Math.min(Math.max(v, -this.limit), this.limit);
    }
    this.level = level;
    this.count = count;
  }
}
