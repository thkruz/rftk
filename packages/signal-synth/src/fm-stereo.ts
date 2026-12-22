/**
 * Broadcast FM stereo multiplex (composite baseband) for simulated stations. Signal synthesis for a simulator only:
 * a pure function from audio arrays to a composite array, no transmit path of any kind.
 *
 * Truth, with m = (L + R) / 2, s = (L - R) / 2 (each low-passed to 15 kHz and pre-emphasised per channel first),
 * theta(n) = 2 pi 19000 n / outputRateHz, p = pilot injection (fraction of peak deviation):
 *   composite(n) = (1 - p) (m(n) + s(n) sin(2 theta(n))) + p sin(theta(n))
 * so the 38 kHz suppressed carrier is phase locked to the pilot (both rising through zero together, the ITU-R
 * BS.450 / FCC arrangement). A composite value of 1 is the full-scale deviation (75 kHz) once handed to
 * `FmAudioSource` with `deviationHz: 75000`. Phase is reduced with exact integer modular arithmetic, so output
 * sample n depends only on the inputs and n, not on how far from 0 the stream starts.
 *
 * What `startSample` makes continuous is the pilot (and so the 38 kHz carrier) only. The 15 kHz low-pass and the
 * pre-emphasis treat samples outside the clip as silence, so a clip cut out of a longer programme has faded ends and
 * cutting it again does not reproduce the longer render. For a clip that is repeated, use `loop: true`.
 */

export interface StereoMultiplexOptions {
  /**
   * Composite sample rate, Hz. Must be an integer multiple of `audioRateHz` and at least 114000 (a 38 kHz
   * subcarrier with sidebands to 53 kHz and the 57 kHz region needs headroom). Default: the smallest multiple of
   * `audioRateHz` that is at least 192000.
   */
  outputRateHz?: number;
  /** Pilot injection as a fraction of peak deviation, 0 to 0.2. Default 0.09. 0 gives a mono composite (no pilot, no subcarrier). */
  pilotInjection?: number;
  /** Pre-emphasis time constant, seconds, applied to each channel before matrixing: 75e-6 (default), 50e-6 or 0 for none. */
  preemphasisS?: number;
  /**
   * Absolute composite sample index of output sample 0 (default 0). Keeps the pilot and the 38 kHz carrier phase
   * continuous across separately rendered pieces; the audio filters still see each piece in isolation (see the file
   * comment), so a join is continuous in the pilot only.
   */
  startSample?: number;
  /**
   * Render the clip so that it repeats without a seam: the 15 kHz low-pass and the pre-emphasis wrap around the ends
   * (circular), and the output length must be a whole number of pilot periods so that the pilot phase at the end meets
   * the start. With `loop` set, the audio length must be a multiple of `stereoLoopQuantum(audioRateHz)` samples
   * (RangeError otherwise, naming the nearest valid lengths). Default false.
   */
  loop?: boolean;
}

export const STEREO_PILOT_HZ = 19000;
export const STEREO_MIN_OUTPUT_RATE_HZ = 114000;
export const STEREO_MIN_AUDIO_RATE_HZ = 32000;
/** Audio low-pass: passband edge and stopband edge in Hz (before the audio-rate limits). */
export const STEREO_AUDIO_PASS_HZ = 15000;
export const STEREO_AUDIO_STOP_HZ = 18500;
const FIR_ATTEN_DB = 70;

function gcd(a: number, b: number): number {
  return b === 0 ? a : gcd(b, a % b);
}

/**
 * The audio length (in audio samples) that a looped composite must be a multiple of: the pilot repeats every
 * outputRate / gcd(19000, outputRate) composite samples, and the output has `up` composite samples per audio sample, so
 * the audio length must be a multiple of audioRateHz / gcd(19000, audioRateHz) (for example 48 kHz: 48000 / 1000 = 48
 * samples, one millisecond; 44.1 kHz: 441).
 */
export function stereoLoopQuantum(audioRateHz: number): number {
  return audioRateHz / gcd(STEREO_PILOT_HZ, audioRateHz);
}

function bessel0(x: number): number {
  let sum = 1;
  let term = 1;
  const q = (x * x) / 4;
  for (let k = 1; k < 80; k++) {
    term *= q / (k * k);
    sum += term;
    if (term < sum * 1e-17) break;
  }
  return sum;
}

/** Kaiser-windowed sinc low-pass with unity DC gain, odd length; cutoff is the -6 dB point. */
export function stereoAudioLowpass(passHz: number, stopHz: number, rateHz: number): Float64Array {
  const cutoff = (passHz + stopHz) / 2;
  const dw = (2 * Math.PI * (stopHz - passHz)) / rateHz;
  let n = Math.ceil((FIR_ATTEN_DB - 7.95) / (2.285 * dw)) + 1;
  if (n % 2 === 0) n++;
  const beta = 0.1102 * (FIR_ATTEN_DB - 8.7);
  const m = (n - 1) / 2;
  const i0 = bessel0(beta);
  const fc = cutoff / rateHz;
  const h = new Float64Array(n);
  let sum = 0;
  for (let i = 0; i < n; i++) {
    const t = i - m;
    const sinc = t === 0 ? 2 * fc : Math.sin(2 * Math.PI * fc * t) / (Math.PI * t);
    const r = t / m;
    h[i] = (sinc * bessel0(beta * Math.sqrt(Math.max(0, 1 - r * r)))) / i0;
    sum += h[i] as number;
  }
  for (let i = 0; i < n; i++) h[i] = (h[i] as number) / sum;
  return h;
}

/** Zero-phase (delay-compensated) interpolation by `up` with the FIR h; output length = x.length * up. */
function interpolate(x: Float32Array, up: number, h: Float64Array, circular: boolean): Float64Array {
  const nOut = x.length * up;
  const out = new Float64Array(nOut);
  const m = (h.length - 1) / 2;
  for (let i = 0; i < x.length; i++) {
    const v = (x[i] as number) * up;
    if (v === 0) continue;
    // Input i sits at output index i * up; its contribution to output j is v * h[j - i * up + m].
    const c = i * up;
    if (circular) {
      for (let j = c - m; j <= c + m; j++) {
        const jj = ((j % nOut) + nOut) % nOut;
        out[jj] = (out[jj] as number) + v * (h[j - c + m] as number);
      }
      continue;
    }
    const lo = Math.max(0, c - m);
    const hi = Math.min(nOut - 1, c + m);
    for (let j = lo; j <= hi; j++) out[j] = (out[j] as number) + v * (h[j - c + m] as number);
  }
  return out;
}

/** Backward-difference pre-emphasis y[j] = x[j] + tau fs (x[j] - x[j-1]) (zero before the start, or the last sample when circular); DC gain 1. */
function preemphasise(x: Float64Array, tauS: number, rateHz: number, circular: boolean): void {
  const a = tauS * rateHz;
  let prev = circular && x.length > 0 ? (x[x.length - 1] as number) : 0;
  for (let j = 0; j < x.length; j++) {
    const v = x[j] as number;
    x[j] = v + a * (v - prev);
    prev = v;
  }
}

/**
 * Builds the composite baseband for stereo audio (values nominally within [-1, 1], at `audioRateHz`, equal length).
 * Returns `left.length * outputRateHz / audioRateHz` samples. Pre-emphasised audio can exceed full scale and so can the
 * composite; nothing is clipped. Throws RangeError on invalid parameters or non-finite audio.
 */
export function stereoMultiplex(
  left: Float32Array,
  right: Float32Array,
  audioRateHz: number,
  opts: StereoMultiplexOptions = {},
): Float32Array {
  if (!Number.isInteger(audioRateHz) || audioRateHz < STEREO_MIN_AUDIO_RATE_HZ) {
    throw new RangeError(`audioRateHz must be an integer >= ${STEREO_MIN_AUDIO_RATE_HZ}`);
  }
  if (left.length !== right.length) throw new RangeError('left and right must have the same length');
  const outRate = opts.outputRateHz ?? audioRateHz * Math.ceil(192000 / audioRateHz);
  if (!Number.isInteger(outRate) || outRate < STEREO_MIN_OUTPUT_RATE_HZ || outRate % audioRateHz !== 0) {
    throw new RangeError(`outputRateHz must be an integer multiple of audioRateHz and >= ${STEREO_MIN_OUTPUT_RATE_HZ}`);
  }
  const p = opts.pilotInjection ?? 0.09;
  if (!(p >= 0 && p <= 0.2)) throw new RangeError('pilotInjection must be within [0, 0.2]');
  const tau = opts.preemphasisS ?? 75e-6;
  if (!(tau >= 0) || !Number.isFinite(tau)) throw new RangeError('preemphasisS must be >= 0');
  const start = opts.startSample ?? 0;
  if (!Number.isSafeInteger(start) || start < 0) throw new RangeError('startSample must be a non-negative safe integer');
  for (let i = 0; i < left.length; i++) {
    if (!Number.isFinite(left[i] as number) || !Number.isFinite(right[i] as number)) {
      throw new RangeError(`audio sample ${i} is not finite`);
    }
  }

  const up = outRate / audioRateHz;
  const loop = opts.loop === true;
  if (loop && left.length % stereoLoopQuantum(audioRateHz) !== 0) {
    const q = stereoLoopQuantum(audioRateHz);
    throw new RangeError(
      `loop: the audio length must be a whole number of pilot periods, a multiple of ${q} samples at ${audioRateHz} Hz ` +
        `(got ${left.length}; nearest valid ${Math.floor(left.length / q) * q} or ${Math.ceil(left.length / q) * q})`,
    );
  }
  const pass = Math.min(STEREO_AUDIO_PASS_HZ, 0.4 * audioRateHz);
  const stop = Math.min(STEREO_AUDIO_STOP_HZ, audioRateHz - pass);
  const h = stereoAudioLowpass(pass, stop, outRate);
  const l = interpolate(left, up, h, loop);
  const r = interpolate(right, up, h, loop);
  if (tau > 0) {
    preemphasise(l, tau, outRate, loop);
    preemphasise(r, tau, outRate, loop);
  }

  const n = l.length;
  const startMod = start % outRate;
  const out = new Float32Array(n);
  const k = 1 - p;
  for (let j = 0; j < n; j++) {
    const lj = l[j] as number;
    const rj = r[j] as number;
    if (p === 0) {
      out[j] = 0.5 * (lj + rj);
      continue;
    }
    // Exact phase: 19000 (start + j) mod outRate, as an integer. The start is reduced first (the phase has period
    // outRate in the index), so the product stays far below 2^53 for any start.
    const ph = ((startMod + j) * STEREO_PILOT_HZ) % outRate;
    const th = (2 * Math.PI * ph) / outRate;
    const sub = Math.sin(2 * th);
    out[j] = k * (0.5 * (lj + rj) + 0.5 * (lj - rj) * sub) + p * Math.sin(th);
  }
  return out;
}
