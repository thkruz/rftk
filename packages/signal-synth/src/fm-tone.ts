/**
 * Simulated FM broadcast signal as complex baseband samples. Signal synthesis for a simulator only: this package
 * renders numbers into a caller's sample buffer and has no transmit path of any kind.
 *
 * Truth: phase(n) = 2 pi offsetHz n / fs + beta sin(2 pi toneHz n / fs), beta = deviationHz / toneHz,
 * sample(n) = amplitude exp(j phase(n)).
 */

export interface FmToneConfig {
  /** Stream sample rate, Hz. Positive integer. */
  sampleRateHz: number;
  /** Carrier offset from the stream centre, Hz. Integer (may be negative); |offset| < sampleRateHz / 2. */
  offsetHz: number;
  /** Peak deviation, Hz (>= 0). */
  deviationHz: number;
  /** Modulating tone, Hz. Positive integer. */
  toneHz: number;
  /** Peak amplitude, full scale = 1. */
  amplitude: number;
}

const TWO_PI = 2 * Math.PI;
/** Step length in samples; phase is exact on indices that are multiples of this. */
const STEP = 16;
const STEP_N = BigInt(STEP);

function validate(cfg: FmToneConfig): void {
  const { sampleRateHz: fs, offsetHz, deviationHz, toneHz, amplitude } = cfg;
  for (const [name, v] of [
    ['sampleRateHz', fs],
    ['offsetHz', offsetHz],
    ['deviationHz', deviationHz],
    ['toneHz', toneHz],
    ['amplitude', amplitude],
  ] as const) {
    if (typeof v !== 'number' || !Number.isFinite(v)) throw new RangeError(`${name} must be a finite number`);
  }
  if (!Number.isInteger(fs) || fs <= 0) throw new RangeError('sampleRateHz must be a positive integer');
  if (fs > 2 ** 31) throw new RangeError('sampleRateHz must not exceed 2^31');
  if (!Number.isInteger(offsetHz)) throw new RangeError('offsetHz must be an integer');
  if (Math.abs(offsetHz) >= fs / 2) throw new RangeError('|offsetHz| must be below sampleRateHz / 2');
  if (!Number.isInteger(toneHz) || toneHz <= 0) throw new RangeError('toneHz must be a positive integer');
  if (deviationHz < 0) throw new RangeError('deviationHz must be >= 0');
}

/** (n * f) mod fs as an exact non-negative integer below fs. */
function modProduct(n: bigint, f: number, fs: number): number {
  const m = BigInt(fs);
  let r = (n * BigInt(f)) % m;
  if (r < 0n) r += m;
  return Number(r);
}

/** Exact phase of the signal at absolute sample n, radians modulo 2 pi, in [0, 2 pi). */
export function fmTonePhase(cfg: FmToneConfig, n: bigint): number {
  validate(cfg);
  const fs = cfg.sampleRateHz;
  const beta = cfg.deviationHz / cfg.toneHz;
  const c = modProduct(n, cfg.offsetHz, fs);
  const m = modProduct(n, cfg.toneHz, fs);
  let p = (TWO_PI * c) / fs + beta * Math.sin((TWO_PI * m) / fs);
  p %= TWO_PI;
  if (p < 0) p += TWO_PI;
  return p;
}

export class FmToneSource {
  private cfg: FmToneConfig;
  private beta: number;

  constructor(cfg: FmToneConfig) {
    validate(cfg);
    this.cfg = { ...cfg };
    this.beta = cfg.deviationHz / cfg.toneHz;
  }

  get config(): Readonly<FmToneConfig> {
    return this.cfg;
  }

  /** Integer Hz; takes effect at the next addTo. */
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
   * Adds the signal into `iq` (interleaved I, Q float32) for samples startSample, startSample + 1, ...
   * Output for sample n depends only on (config, n). Exact on indices that are multiples of 16; between them the
   * phasor is advanced by a constant per-sample rotation from the preceding multiple of 16 (see README for the bound).
   */
  addTo(iq: Float32Array, startSample: bigint): void {
    const count = iq.length >> 1;
    if (count === 0) return;
    if (startSample < 0n) throw new RangeError('startSample must be >= 0');
    const { sampleRateHz: fs, offsetHz, toneHz, amplitude } = this.cfg;
    const beta = this.beta;
    const grid0 = startSample - (startSample % STEP_N);
    let skip = Number(startSample - grid0);

    // Integer residues at the first grid point; advanced exactly by integer arithmetic (values stay below 2^53).
    let rc = modProduct(grid0, offsetHz, fs);
    let rm = modProduct(grid0, toneHz, fs);
    const incC = (((STEP * offsetHz) % fs) + fs) % fs;
    const incM = (STEP * toneHz) % fs;
    const k = TWO_PI / fs;
    const carrierStep = k * offsetHz; // radians per sample, signed (no wrap needed for a difference)

    let sinA = Math.sin(k * rm);
    let i = 0;
    while (i < count) {
      const rcB = rc + incC >= fs ? rc + incC - fs : rc + incC;
      const rmB = rm + incM >= fs ? rm + incM - fs : rm + incM;
      const sinB = Math.sin(k * rmB);
      const phiA = k * rc + beta * sinA;
      const delta = (STEP * carrierStep + beta * (sinB - sinA)) / STEP;
      let pr = Math.cos(phiA) * amplitude;
      let pi = Math.sin(phiA) * amplitude;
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
      rm = rmB;
      sinA = sinB;
    }
  }
}
