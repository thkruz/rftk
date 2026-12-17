/**
 * Audio-modulated FM source. Signal synthesis for a simulator only: this class renders numbers into a caller's
 * sample buffer and has no transmit path of any kind.
 *
 * Truth: the audio x(t) is the Catmull-Rom cubic through the (pre-emphasised) audio samples; the instantaneous
 * frequency is offsetHz + deviationHz x(t) and
 *   phase(n) = 2 pi offsetHz n / fs + 2 pi deviationHz * integral of x from the audio start to time n / fs,
 *   sample(n) = amplitude exp(j phase(n)).
 * The integral is exact per audio sample (a quartic in the fractional position) on top of a cumulative table that
 * is kept wrapped modulo 2 pi. Before audio sample 0 (both modes) and after a non-looping clip the audio contributes
 * nothing (an unmodulated carrier); the phase is continuous at the start because the table begins at 0.
 */

export interface FmAudioConfig {
  /** Stream sample rate, Hz. Positive integer. */
  sampleRateHz: number;
  /** Carrier offset from the stream centre, Hz. Integer (may be negative); |offset| < sampleRateHz / 2. */
  offsetHz: number;
  /** Peak deviation at audio full scale (+-1), Hz (>= 0). */
  deviationHz: number;
  /** Peak amplitude, full scale = 1. */
  amplitude: number;
  /** Audio sample rate, Hz. Positive integer, at most sampleRateHz. */
  audioRateHz: number;
  /** Pre-emphasis time constant, seconds; default 75e-6, 0 disables. */
  preemphasisS?: number;
}

const TWO_PI = 2 * Math.PI;
/** Largest step length in samples. */
const MAX_STEP = 16;

/**
 * Step length for a configuration: the largest power of two <= 16 that is at most one eighth of the IQ-to-audio rate
 * ratio (so a step spans at most 1/8 of an audio sample), and 1 when the ratio is below 16. The phase is exact on
 * indices that are multiples of the step; the step depends only on the configuration, never on the block cut.
 */
function stepFor(fs: number, fa: number): number {
  const ratio = fs / fa;
  let s = MAX_STEP;
  while (s > 1 && s * 8 > ratio) s >>= 1;
  return s;
}

function validate(cfg: FmAudioConfig): void {
  const { sampleRateHz: fs, offsetHz, deviationHz, amplitude, audioRateHz: fa } = cfg;
  for (const [name, v] of [
    ['sampleRateHz', fs],
    ['offsetHz', offsetHz],
    ['deviationHz', deviationHz],
    ['amplitude', amplitude],
    ['audioRateHz', fa],
    ['preemphasisS', cfg.preemphasisS ?? 0],
  ] as const) {
    if (typeof v !== 'number' || !Number.isFinite(v)) throw new RangeError(`${name} must be a finite number`);
  }
  if (!Number.isInteger(fs) || fs <= 0) throw new RangeError('sampleRateHz must be a positive integer');
  if (fs > 2 ** 31) throw new RangeError('sampleRateHz must not exceed 2^31');
  if (!Number.isInteger(offsetHz)) throw new RangeError('offsetHz must be an integer');
  if (Math.abs(offsetHz) >= fs / 2) throw new RangeError('|offsetHz| must be below sampleRateHz / 2');
  if (deviationHz < 0) throw new RangeError('deviationHz must be >= 0');
  if (!Number.isInteger(fa) || fa <= 0) throw new RangeError('audioRateHz must be a positive integer');
  if (fa > fs) throw new RangeError('audioRateHz must not exceed sampleRateHz');
  if ((cfg.preemphasisS ?? 0) < 0) throw new RangeError('preemphasisS must be >= 0');
}

function modProduct(n: bigint, f: number, fs: number): number {
  const m = BigInt(fs);
  let r = (n * BigInt(f)) % m;
  if (r < 0n) r += m;
  return Number(r);
}

/** Floor division and non-negative remainder of BigInt a by positive b. */
function floorDivMod(a: bigint, b: bigint): [bigint, bigint] {
  let q = a / b;
  let r = a % b;
  if (r < 0n) {
    r += b;
    q -= 1n;
  }
  return [q, r];
}

interface AudioState {
  n: number;
  loop: boolean;
  start: bigint;
  /** Private copy of the caller's samples (Float32). Pre-emphasis is computed from it on demand. */
  s: Float32Array;
  /** Pre-emphasis gain tau * audioRateHz. */
  c: number;
  /** Wrapped phase at the start of audio sample k, k = 0 .. n, radians. */
  table: Float64Array;
  /** Whole turns of 2 pi removed from the phase at the start of audio sample k (|value| < 2^31, checked). */
  turns: Int32Array;
  /** Wrapped phase advance over one pass of the audio (the value at k = n), and its whole turns. */
  total: number;
  totalTurns: number;
  /** Largest |pre-emphasised audio| of the cubic, in units of audio full scale. */
  peak: number;
}

/** Pre-emphasised sample j (cyclic when looping, zero outside the clip otherwise). */
function yAt(au: AudioState, j: number): number {
  const n = au.n;
  if (j < 0 || j >= n) {
    if (!au.loop) return 0;
    j = ((j % n) + n) % n;
  }
  const cur = au.s[j] as number;
  const prev = j > 0 ? (au.s[j - 1] as number) : au.loop ? (au.s[n - 1] as number) : 0;
  return cur + au.c * (cur - prev);
}

export class FmAudioSource {
  private cfg: FmAudioConfig;
  private tau: number;
  private audio: AudioState | null = null;
  private readonly step: number;

  constructor(cfg: FmAudioConfig) {
    validate(cfg);
    this.cfg = { ...cfg };
    this.tau = cfg.preemphasisS ?? 75e-6;
    this.step = stepFor(cfg.sampleRateHz, cfg.audioRateHz);
  }

  /** Grid step in IQ samples (16 when sampleRateHz / audioRateHz >= 128, fewer for lower ratios; see README). */
  get gridStep(): number {
    return this.step;
  }

  /**
   * Largest instantaneous deviation of the loaded clip in Hz: deviationHz times the peak of the pre-emphasised cubic
   * (0 with no audio). The caller keeps |offsetHz| + peakDeviationHz below sampleRateHz / 2; nothing is clipped here.
   */
  get peakDeviationHz(): number {
    return this.audio ? this.cfg.deviationHz * this.audio.peak : 0;
  }

  get config(): Readonly<FmAudioConfig> {
    return this.cfg;
  }

  /**
   * Integer Hz; takes effect at the next addTo. The phase is 2 pi offsetHz n / fs at the absolute index n, so a change
   * is a phase step (the new carrier is not phase-aligned to the old one) unless n * delta is a multiple of fs.
   */
  setOffsetHz(hz: number): void {
    const next = { ...this.cfg, offsetHz: hz };
    validate(next);
    this.cfg = next;
  }

  setAmplitude(a: number): void {
    const next = { ...this.cfg, amplitude: a };
    validate(next);
    this.cfg = next;
  }

  /**
   * Places mono audio (values in [-1, 1], audioRateHz) on the absolute timeline: audio sample 0 plays at IQ sample
   * `startSample`. Pre-emphasis is applied once (cyclically when `loop`). Before audio sample 0 (looping or not) and,
   * unless `loop`, after the clip, the carrier is unmodulated; the phase is continuous at the start. An empty array
   * removes the audio. Throws RangeError on a NaN or infinite sample. The class keeps a copy of the samples.
   */
  setAudio(samples: Float32Array, startSample: bigint, loop: boolean): void {
    const n = samples.length;
    if (n === 0) {
      this.audio = null;
      return;
    }
    for (let j = 0; j < n; j++) {
      if (!Number.isFinite(samples[j] as number)) throw new RangeError(`audio sample ${j} is not finite`);
    }
    const fa = this.cfg.audioRateHz;
    const au: AudioState = {
      n,
      loop,
      start: startSample,
      s: new Float32Array(samples),
      c: this.tau * fa,
      table: new Float64Array(n + 1),
      turns: new Int32Array(n + 1),
      total: 0,
      totalTurns: 0,
      peak: 0,
    };
    const w = (TWO_PI * this.cfg.deviationHz) / fa;
    const { table, turns } = au;
    let acc = 0;
    let tcount = 0;
    let peak = 0;
    for (let k = 0; k < n; k++) {
      const x0 = yAt(au, k - 1);
      const x1 = yAt(au, k);
      const x2 = yAt(au, k + 1);
      const x3 = yAt(au, k + 2);
      // Integral of the Catmull-Rom segment over f in [0, 1].
      const a = x1;
      const b = 0.5 * (x2 - x0);
      const cc = x0 - 2.5 * x1 + 2 * x2 - 0.5 * x3;
      const d = -0.5 * x0 + 1.5 * x1 - 1.5 * x2 + 0.5 * x3;
      peak = Math.max(peak, Math.abs(a), Math.abs(x2));
      // Interior extrema: roots of b + 2 cc f + 3 d f^2 inside (0, 1).
      const qa = 3 * d;
      const qb = 2 * cc;
      const roots: number[] = [];
      if (Math.abs(qa) < 1e-300) {
        if (qb !== 0) roots.push(-b / qb);
      } else {
        const disc = qb * qb - 4 * qa * b;
        if (disc >= 0) {
          const sq = Math.sqrt(disc);
          roots.push((-qb + sq) / (2 * qa), (-qb - sq) / (2 * qa));
        }
      }
      for (const f of roots) if (f > 0 && f < 1) peak = Math.max(peak, Math.abs(a + f * (b + f * (cc + f * d))));
      acc += w * (a + b / 2 + cc / 3 + d / 4);
      const t = Math.floor(acc / TWO_PI);
      acc -= TWO_PI * t;
      tcount += t;
      if (Math.abs(tcount) > 2147483647) throw new RangeError('audio too long for this deviation (phase turns exceed 2^31)');
      table[k + 1] = acc;
      turns[k + 1] = tcount;
    }
    au.total = acc;
    au.totalTurns = tcount;
    au.peak = peak;
    this.audio = au;
  }

  /**
   * Adds the signal into `iq` (interleaved I, Q float32) for samples startSample, startSample + 1, ...
   * Output for sample n depends only on (config, audio, n). Same 16-sample step grid as FmToneSource.
   */
  addTo(iq: Float32Array, startSample: bigint): void {
    const count = iq.length >> 1;
    if (count === 0) return;
    if (startSample < 0n) throw new RangeError('startSample must be >= 0');
    const { sampleRateHz: fs, offsetHz, amplitude, audioRateHz: fa, deviationHz } = this.cfg;
    const STEP = this.step;
    const STEP_N = BigInt(STEP);
    const au = this.audio;
    const w = (TWO_PI * deviationHz) / fa;
    const grid0 = startSample - (startSample % STEP_N);
    let skip = Number(startSample - grid0);

    let rc = modProduct(grid0, offsetHz, fs);
    const incC = (((STEP * offsetHz) % fs) + fs) % fs;
    const k = TWO_PI / fs;
    const carrierStep = k * offsetHz;

    // Audio position of the grid point: sample index kk (relative), remainder r of fs, loop count m.
    let kk = 0;
    let r = 0;
    let m = 0;
    if (au) {
      const [q, rem] = floorDivMod((grid0 - au.start) * BigInt(fa), BigInt(fs));
      r = Number(rem);
      if (au.loop) {
        const [mq, mr] = floorDivMod(q, BigInt(au.n));
        m = Number(mq);
        kk = Number(mr);
      } else {
        kk = q > BigInt(au.n) ? au.n : Number(q);
      }
    }

    // Sets pw (wrapped phase, [0, 2 pi)) and pt (whole turns removed): unwrapped phase = pw + 2 pi pt.
    let pw = 0;
    let pt = 0;
    const audioPhase = (): void => {
      pw = 0;
      pt = 0;
      if (!au) return;
      if (au.loop) {
        if (m < 0) return; // before audio sample 0: unmodulated carrier
      } else {
        if (kk < 0) return;
        if (kk >= au.n) {
          pw = au.total;
          pt = au.totalTurns;
          return;
        }
      }
      const f = r / fs;
      const x0 = yAt(au, kk - 1);
      const x1 = yAt(au, kk);
      const x2 = yAt(au, kk + 1);
      const x3 = yAt(au, kk + 2);
      const b = 0.5 * (x2 - x0);
      const c = x0 - 2.5 * x1 + 2 * x2 - 0.5 * x3;
      const d = -0.5 * x0 + 1.5 * x1 - 1.5 * x2 + 0.5 * x3;
      let ph = (au.table[kk] as number) + w * f * (x1 + f * (b / 2 + f * (c / 3 + (f * d) / 4)));
      let t = au.turns[kk] as number;
      if (m !== 0) {
        const mt = m * au.total;
        const tm = Math.floor(mt / TWO_PI);
        ph += mt - TWO_PI * tm;
        t += tm + m * au.totalTurns;
      }
      const tw = Math.floor(ph / TWO_PI);
      pw = ph - TWO_PI * tw;
      pt = t + tw;
    };
    const advance = (): void => {
      if (!au) return;
      r += STEP * fa;
      if (r >= fs) {
        const q = Math.floor(r / fs);
        r -= q * fs;
        kk += q;
      }
      if (au.loop) {
        if (kk >= au.n) {
          const q = Math.floor(kk / au.n);
          kk -= q * au.n;
          m += q;
        }
      } else if (kk > au.n) kk = au.n;
    };

    audioPhase();
    let aA = pw;
    let tA = pt;
    let phiA = k * rc + aA;
    let cosA = Math.cos(phiA);
    let sinA = Math.sin(phiA);
    let i = 0;
    while (i < count) {
      const rcB = rc + incC >= fs ? rc + incC - fs : rc + incC;
      advance();
      audioPhase();
      const aB = pw;
      const tB = pt;
      phiA = k * rcB + aB;
      const cosB = Math.cos(phiA);
      const sinB = Math.sin(phiA);
      const da = aB - aA + TWO_PI * (tB - tA);
      const delta = (STEP * carrierStep + da) / STEP;
      let pr = cosA * amplitude;
      let pi = sinA * amplitude;
      const rr = Math.cos(delta);
      const ri = Math.sin(delta);
      let j = 0;
      for (; j < skip; j++) {
        const t = pr * rr - pi * ri;
        pi = pr * ri + pi * rr;
        pr = t;
      }
      const end = Math.min(STEP, skip + (count - i));
      let o = i << 1;
      for (; j < end; j++) {
        iq[o] = (iq[o] as number) + pr;
        iq[o + 1] = (iq[o + 1] as number) + pi;
        o += 2;
        const t = pr * rr - pi * ri;
        pi = pr * ri + pi * rr;
        pr = t;
      }
      i += end - skip;
      skip = 0;
      rc = rcB;
      aA = aB;
      tA = tB;
      cosA = cosB;
      sinA = sinB;
    }
  }
}
