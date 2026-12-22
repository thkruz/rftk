/**
 * Audio-modulated AM source (double sideband with carrier). Signal synthesis for a simulator only: this class renders
 * numbers into a caller's sample buffer and has no transmit path of any kind.
 *
 * Truth: sample(n) = amplitude max(0, 1 + m x(n / fs)) exp(j 2 pi offsetHz n / fs), where x is the audio (values in [-1, 1],
 * audioRateHz) interpolated with the Catmull-Rom cubic (the same interpolation as FmAudioSource). Audio sample 0 plays
 * at IQ sample `startSample`; before it, and after a non-looping clip, x = 0 (an unmodulated carrier of amplitude
 * `amplitude`). The output is a function of the absolute sample index alone.
 *
 * Over-modulation: the envelope is clamped at 0, as a real envelope modulator pinches off, so a trough of 1 + m x
 * below zero (audio beyond +-1 with m = 1, or Catmull-Rom overshoot of a full-scale clip) gives zero output and never
 * an inverted carrier phase. Audio start: the envelope steps from 1 to 1 + m x(0) at audio sample 0 (and at the end of a
 * clip that is not looped), with no ramp; that step is part of the truth, so fade the audio in and out (or start it at
 * a zero) to avoid its broadband click.
 *
 * This file also holds the carrier and audio-interpolation helpers shared by SsbAudioSource and CwKeyedSource (they are
 * exported for those files, not through the package index).
 */

const TWO_PI = 2 * Math.PI;
/** Carrier grid: the carrier phasor is computed exactly every GRID samples and rotated in between. */
const GRID = 16;

export function validateCarrier(fs: number, offsetHz: number, amplitude: number): void {
  for (const [name, v] of [
    ['sampleRateHz', fs],
    ['offsetHz', offsetHz],
    ['amplitude', amplitude],
  ] as const) {
    if (typeof v !== 'number' || !Number.isFinite(v)) throw new RangeError(`${name} must be a finite number`);
  }
  if (!Number.isInteger(fs) || fs <= 0) throw new RangeError('sampleRateHz must be a positive integer');
  if (fs > 2 ** 31) throw new RangeError('sampleRateHz must not exceed 2^31');
  if (!Number.isInteger(offsetHz)) throw new RangeError('offsetHz must be an integer');
  if (Math.abs(offsetHz) >= fs / 2) throw new RangeError('|offsetHz| must be below sampleRateHz / 2');
}

/** Throws a TypeError naming the argument when a start sample is not a bigint (a number would fail later when mixed with BigInt). */
export function requireBigint(v: unknown, name: string): asserts v is bigint {
  if (typeof v !== 'bigint') throw new TypeError(`${name} must be a bigint (for example 0n), not ${typeof v}`);
}

export function validateAudioRate(fs: number, fa: number): void {
  if (typeof fa !== 'number' || !Number.isInteger(fa) || fa <= 0) throw new RangeError('audioRateHz must be a positive integer');
  if (fa > fs) throw new RangeError('audioRateHz must not exceed sampleRateHz');
}

function modProduct(n: bigint, f: number, fs: number): number {
  const m = BigInt(fs);
  let r = (n * BigInt(f)) % m;
  if (r < 0n) r += m;
  return Number(r);
}

/** Floor division and non-negative remainder of BigInt a by positive b. */
export function floorDivMod(a: bigint, b: bigint): [bigint, bigint] {
  let q = a / b;
  let r = a % b;
  if (r < 0n) {
    r += b;
    q -= 1n;
  }
  return [q, r];
}

/**
 * Adds env(n) exp(j 2 pi offsetHz n / fs) into `iq` for n = startSample .. startSample + count - 1. `env` is real
 * (length count) or, when `complexEnv`, interleaved I, Q (length 2 count). The carrier phasor is exact (integer
 * reduction of n * offsetHz modulo fs) at multiples of 16 and rotated by a fixed step in between, so the value at
 * sample n depends on n only, never on where the block starts.
 */
export function addCarrier(
  iq: Float32Array,
  startSample: bigint,
  count: number,
  fs: number,
  offsetHz: number,
  env: Float64Array,
  complexEnv: boolean,
): void {
  const stepN = BigInt(GRID);
  const grid0 = startSample - (startSample % stepN);
  let skip = Number(startSample - grid0);
  let rc = modProduct(grid0, offsetHz, fs);
  const incC = (((GRID * offsetHz) % fs) + fs) % fs;
  const k = TWO_PI / fs;
  const delta = k * offsetHz;
  const rr = Math.cos(delta);
  const ri = Math.sin(delta);
  let i = 0;
  while (i < count) {
    const phi = k * rc;
    let pr = Math.cos(phi);
    let pi = Math.sin(phi);
    let j = 0;
    for (; j < skip; j++) {
      const t = pr * rr - pi * ri;
      pi = pr * ri + pi * rr;
      pr = t;
    }
    const end = Math.min(GRID, skip + (count - i));
    let o = i << 1;
    for (; j < end; j++) {
      if (complexEnv) {
        const er = env[o] as number;
        const ei = env[o + 1] as number;
        iq[o] = (iq[o] as number) + (er * pr - ei * pi);
        iq[o + 1] = (iq[o + 1] as number) + (er * pi + ei * pr);
      } else {
        const e = env[o >> 1] as number;
        iq[o] = (iq[o] as number) + e * pr;
        iq[o + 1] = (iq[o + 1] as number) + e * pi;
      }
      o += 2;
      const t = pr * rr - pi * ri;
      pi = pr * ri + pi * rr;
      pr = t;
    }
    i += end - skip;
    skip = 0;
    rc = rc + incC >= fs ? rc + incC - fs : rc + incC;
  }
}

/**
 * Catmull-Rom interpolation of the table `tab` (length len; cyclic when `loop`, zero outside otherwise), played with
 * table sample 0 at IQ sample `audioStart`, written for IQ samples startSample .. startSample + count - 1 into
 * out[outOff + stride * i]. Zero before the start, and after the end unless looping. The table position of IQ sample n
 * is the exact rational (n - audioStart) fa / fs, held as an integer index and an integer remainder, so it never
 * drifts and is a function of n alone.
 */
export function fillInterp(
  tab: Float32Array,
  len: number,
  loop: boolean,
  audioStart: bigint,
  fa: number,
  fs: number,
  startSample: bigint,
  count: number,
  out: Float64Array,
  outOff: number,
  stride: number,
): void {
  let i = 0;
  const rel0 = startSample - audioStart;
  if (rel0 < 0n) {
    const pre = rel0 < -BigInt(count) ? count : Number(-rel0);
    for (; i < pre; i++) out[outOff + stride * i] = 0;
  }
  if (i >= count) return;
  const relStart = rel0 < 0n ? 0n : rel0;
  const [q, rem] = floorDivMod(relStart * BigInt(fa), BigInt(fs));
  let r = Number(rem);
  let kk: number;
  if (loop) kk = Number(q % BigInt(len));
  else kk = q > BigInt(len) ? len : Number(q);
  const get = (j: number): number => {
    if (j < 0 || j >= len) {
      if (!loop) return 0;
      j = ((j % len) + len) % len;
    }
    return tab[j] as number;
  };
  for (; i < count; i++) {
    let v = 0;
    if (loop || kk < len) {
      let x0: number;
      let x1: number;
      let x2: number;
      let x3: number;
      if (kk >= 1 && kk + 2 < len) {
        x0 = tab[kk - 1] as number;
        x1 = tab[kk] as number;
        x2 = tab[kk + 1] as number;
        x3 = tab[kk + 2] as number;
      } else {
        x0 = get(kk - 1);
        x1 = get(kk);
        x2 = get(kk + 1);
        x3 = get(kk + 2);
      }
      const f = r / fs;
      const b = 0.5 * (x2 - x0);
      const c = x0 - 2.5 * x1 + 2 * x2 - 0.5 * x3;
      const d = -0.5 * x0 + 1.5 * x1 - 1.5 * x2 + 0.5 * x3;
      v = x1 + f * (b + f * (c + f * d));
    }
    out[outOff + stride * i] = v;
    r += fa;
    if (r >= fs) {
      r -= fs;
      kk++;
      if (loop) {
        if (kk >= len) kk = 0;
      } else if (kk > len) kk = len;
    }
  }
}

export interface AmAudioConfig {
  /** Stream sample rate, Hz. Positive integer. */
  sampleRateHz: number;
  /** Carrier offset from the stream centre, Hz. Integer (may be negative); |offset| < sampleRateHz / 2. */
  offsetHz: number;
  /** Carrier amplitude (the envelope is amplitude (1 + m x)); full scale = 1. */
  amplitude: number;
  /** Modulation index m, 0 to 1. */
  modulationIndex: number;
  /** Audio sample rate, Hz. Positive integer, at most sampleRateHz. */
  audioRateHz: number;
}

function validateAm(cfg: AmAudioConfig): void {
  validateCarrier(cfg.sampleRateHz, cfg.offsetHz, cfg.amplitude);
  validateAudioRate(cfg.sampleRateHz, cfg.audioRateHz);
  const m = cfg.modulationIndex;
  if (typeof m !== 'number' || !Number.isFinite(m) || m < 0 || m > 1) throw new RangeError('modulationIndex must be in [0, 1]');
}

export class AmAudioSource {
  private cfg: AmAudioConfig;
  private audio: { s: Float32Array; loop: boolean; start: bigint } | null = null;
  private scratch = new Float64Array(0);

  constructor(cfg: AmAudioConfig) {
    validateAm(cfg);
    this.cfg = { ...cfg };
  }

  get config(): Readonly<AmAudioConfig> {
    return this.cfg;
  }

  /** Integer Hz; takes effect at the next addTo (a phase step unless n * delta is a multiple of sampleRateHz). */
  setOffsetHz(hz: number): void {
    const next = { ...this.cfg, offsetHz: hz };
    validateAm(next);
    this.cfg = next;
  }

  setAmplitude(a: number): void {
    const next = { ...this.cfg, amplitude: a };
    validateAm(next);
    this.cfg = next;
  }

  setModulationIndex(m: number): void {
    const next = { ...this.cfg, modulationIndex: m };
    validateAm(next);
    this.cfg = next;
  }

  /**
   * Places mono audio (values in [-1, 1], audioRateHz) on the absolute timeline: audio sample 0 plays at IQ sample
   * `startSample`. Unmodulated carrier before it and (unless `loop`) after the clip (the envelope steps there, see the file header). The envelope is clamped at 0. An empty array removes the audio.
   * Throws RangeError on a NaN or infinite sample. The class keeps a copy.
   */
  setAudio(samples: Float32Array, startSample: bigint, loop: boolean): void {
    requireBigint(startSample, 'startSample');
    const n = samples.length;
    if (n === 0) {
      this.audio = null;
      return;
    }
    for (let j = 0; j < n; j++) {
      if (!Number.isFinite(samples[j] as number)) throw new RangeError(`audio sample ${j} is not finite`);
    }
    this.audio = { s: new Float32Array(samples), loop, start: startSample };
  }

  /** Adds the signal into `iq` (interleaved I, Q float32) for samples startSample, startSample + 1, ... */
  addTo(iq: Float32Array, startSample: bigint): void {
    requireBigint(startSample, 'startSample');
    const count = iq.length >> 1;
    if (count === 0) return;
    if (startSample < 0n) throw new RangeError('startSample must be >= 0');
    const { sampleRateHz: fs, offsetHz, amplitude, modulationIndex: m, audioRateHz: fa } = this.cfg;
    if (this.scratch.length < count) this.scratch = new Float64Array(count);
    const env = this.scratch;
    const au = this.audio;
    if (au) fillInterp(au.s, au.s.length, au.loop, au.start, fa, fs, startSample, count, env, 0, 1);
    else env.fill(0, 0, count);
    for (let i = 0; i < count; i++) env[i] = amplitude * Math.max(0, 1 + m * (env[i] as number));
    addCarrier(iq, startSample, count, fs, offsetHz, env, false);
  }
}
