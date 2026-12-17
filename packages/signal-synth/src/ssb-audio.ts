/**
 * Audio-modulated single-sideband source (suppressed carrier). Signal synthesis for a simulator only: this class renders
 * numbers into a caller's sample buffer and has no transmit path of any kind.
 *
 * Truth: the mono audio x (values in [-1, 1], audioRateHz) is turned into an analytic signal z = x + j H{x}
 * band-limited to [audioLowHz, audioHighHz] by one complex FIR band-pass (a Kaiser-windowed sinc, beta from 90 dB
 * stopband attenuation, transition width audioLowHz / 2, odd length, linear phase, group delay D samples):
 *   y[k] = sum_j h[j] x[k - j],  h[j] = lp[j] exp(j 2 pi f0 (j - D) / fa),  f0 = (low + high) / 2.
 * The taps are doubled (the band-pass of a real signal keeps A / 2 of a tone of amplitude A in one sideband; the factor 2
 * makes it the analytic signal), so a tone of amplitude A inside the band gives |y| = A. The filter is applied once, when
 * the audio is set, by overlap-save FFT convolution in blocks of the smallest power of two of at least 8 times the tap
 * count (the filter spectrum is computed once per source and kept): linearly for a clip played once (the table is n + 2 D samples long, the filter tail included),
 * cyclically for a looped clip (steady state, period n). Rendering interpolates y (real and imaginary parts, Catmull-Rom)
 * at the exact position (n - start) fa / fs and rotates it by the carrier:
 *   usb:  sample(n) = amplitude y(t) exp(j 2 pi offsetHz n / fs)
 *   lsb:  sample(n) = amplitude conj(y(t)) exp(j 2 pi offsetHz n / fs)
 * so the carrier frequency offsetHz carries no energy (carrier suppressed) and the sideband lies above (usb) or below
 * (lsb) it. Before audio sample 0 the output is zero (no carrier is transmitted; the output starts abruptly with the
 * filter's first response, so fade the audio in to avoid a click); the output has delay D / fa with respect to the audio.
 * Memory: the table holds two float32 values per audio sample (8 bytes per audio sample, nothing else grows with the clip);
 * the transform work space is four float64 arrays of one block, about 32 bytes times 8 to 16 times the tap count (about
 * 4 MiB at the defaults and 48 kHz), whatever the clip length. The output is a function of the absolute sample index alone.
 */

import { addCarrier, fillInterp, requireBigint, validateAudioRate, validateCarrier } from './am-audio.js';

const TWO_PI = 2 * Math.PI;
/** Smallest allowed audioLowHz: the transition width is audioLowHz / 2, and the tap count grows as 1 / audioLowHz. */
export const SSB_MIN_AUDIO_LOW_HZ = 50;
/** Largest filter length accepted, taps. */
export const SSB_MAX_TAPS = 1 << 18;

export type Sideband = 'usb' | 'lsb';

export interface SsbAudioConfig {
  /** Stream sample rate, Hz. Positive integer. */
  sampleRateHz: number;
  /** Suppressed-carrier frequency offset from the stream centre, Hz. Integer; |offset| < sampleRateHz / 2. */
  offsetHz: number;
  /** Amplitude of a full-scale (+-1) in-band tone, full scale = 1. */
  amplitude: number;
  /** Audio sample rate, Hz. Positive integer, at most sampleRateHz. */
  audioRateHz: number;
  sideband: Sideband;
  /** Lower audio band edge, Hz (the -6 dB point); default 300. */
  audioLowHz?: number;
  /** Upper audio band edge, Hz (the -6 dB point); default 2700. */
  audioHighHz?: number;
}

/** Stopband attenuation of the Hilbert-pair filter, dB. */
export const SSB_STOPBAND_DB = 90;

function bessI0(x: number): number {
  let sum = 1;
  let term = 1;
  const q = (x * x) / 4;
  for (let k = 1; k < 200; k++) {
    term *= q / (k * k);
    sum += term;
    if (term < 1e-17 * sum) break;
  }
  return sum;
}

/** Number of taps (odd) of the analytic filter for audio rate fa and lower edge lowHz; no tap is computed. */
export function analyticTapCount(fa: number, lowHz: number): number {
  const dw = (TWO_PI * (lowHz / 2)) / fa;
  let n = Math.ceil((SSB_STOPBAND_DB - 8) / (2.285 * dw)) + 1;
  if (n % 2 === 0) n++;
  return n;
}

/** Taps of the complex band-pass (analytic filter, gain 2 in the band); returns re, im and the group delay D = (length - 1) / 2. */
export function analyticTaps(fa: number, lowHz: number, highHz: number): { re: Float64Array; im: Float64Array; delay: number } {
  const n = analyticTapCount(fa, lowHz);
  const beta = 0.1102 * (SSB_STOPBAND_DB - 8.7);
  const delay = (n - 1) / 2;
  const fc = (highHz - lowHz) / 2;
  const f0 = (lowHz + highHz) / 2;
  const re = new Float64Array(n);
  const im = new Float64Array(n);
  const i0b = bessI0(beta);
  for (let j = 0; j < n; j++) {
    const t = j - delay;
    const x = (2 * fc * t) / fa;
    const sinc = x === 0 ? 1 : Math.sin(Math.PI * x) / (Math.PI * x);
    const u = t / delay;
    const w = bessI0(beta * Math.sqrt(Math.max(0, 1 - u * u))) / i0b;
    const lp = 2 * ((2 * fc) / fa) * sinc * w; // factor 2: analytic signal
    const ph = (TWO_PI * f0 * t) / fa;
    re[j] = lp * Math.cos(ph);
    im[j] = lp * Math.sin(ph);
  }
  return { re, im, delay };
}

const twiddleCache = new Map<number, { wr: Float64Array; wi: Float64Array }>();

function twiddles(n: number): { wr: Float64Array; wi: Float64Array } {
  let t = twiddleCache.get(n);
  if (!t) {
    const wr = new Float64Array(n >> 1);
    const wi = new Float64Array(n >> 1);
    for (let k = 0; k < n >> 1; k++) {
      wr[k] = Math.cos((TWO_PI * k) / n);
      wi[k] = -Math.sin((TWO_PI * k) / n);
    }
    t = { wr, wi };
    if (twiddleCache.size > 8) twiddleCache.clear();
    twiddleCache.set(n, t);
  }
  return t;
}

/** In-place radix-2 complex FFT (forward, or inverse without the 1/n scale). Length a power of two. */
export function fft(re: Float64Array, im: Float64Array, inverse: boolean): void {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      const tr = re[i] as number;
      re[i] = re[j] as number;
      re[j] = tr;
      const ti = im[i] as number;
      im[i] = im[j] as number;
      im[j] = ti;
    }
  }
  const { wr, wi } = twiddles(n);
  const sgn = inverse ? -1 : 1;
  for (let len = 2; len <= n; len <<= 1) {
    const half = len >> 1;
    const stride = n / len;
    for (let i = 0; i < n; i += len) {
      for (let k = 0; k < half; k++) {
        const a = i + k;
        const b = a + half;
        const cr = wr[k * stride] as number;
        const ci = sgn * (wi[k * stride] as number);
        const xr = (re[b] as number) * cr - (im[b] as number) * ci;
        const xi = (re[b] as number) * ci + (im[b] as number) * cr;
        re[b] = (re[a] as number) - xr;
        im[b] = (im[a] as number) - xi;
        re[a] = (re[a] as number) + xr;
        im[a] = (im[a] as number) + xi;
      }
    }
  }
}

function validateSsb(cfg: SsbAudioConfig): void {
  validateCarrier(cfg.sampleRateHz, cfg.offsetHz, cfg.amplitude);
  validateAudioRate(cfg.sampleRateHz, cfg.audioRateHz);
  if (cfg.sideband !== 'usb' && cfg.sideband !== 'lsb') throw new RangeError("sideband must be 'usb' or 'lsb'");
  const lo = cfg.audioLowHz ?? 300;
  const hi = cfg.audioHighHz ?? 2700;
  if (typeof lo !== 'number' || typeof hi !== 'number' || !Number.isFinite(lo) || !Number.isFinite(hi))
    throw new RangeError('audioLowHz and audioHighHz must be finite numbers');
  if (lo < SSB_MIN_AUDIO_LOW_HZ)
    throw new RangeError(`audioLowHz must be at least ${SSB_MIN_AUDIO_LOW_HZ} Hz (the filter length grows as 1 / audioLowHz)`);
  if (!(hi > lo)) throw new RangeError('need audioLowHz < audioHighHz');
  if (hi + lo / 4 >= cfg.audioRateHz / 2) throw new RangeError('audioHighHz must be below audioRateHz / 2 by more than audioLowHz / 4');
  const taps = analyticTapCount(cfg.audioRateHz, lo);
  if (taps > SSB_MAX_TAPS)
    throw new RangeError(`the filter would need ${taps} taps (limit ${SSB_MAX_TAPS}); raise audioLowHz or lower audioRateHz`);
}

export class SsbAudioSource {
  private cfg: SsbAudioConfig;
  private audio: { re: Float32Array; im: Float32Array; len: number; loop: boolean; start: bigint } | null = null;
  private scratch = new Float64Array(0);
  private delaySamples = 0;
  private filt: { size: number; nt: number; hr: Float64Array; hi: Float64Array } | null = null;

  constructor(cfg: SsbAudioConfig) {
    validateSsb(cfg);
    this.cfg = { ...cfg };
    this.delaySamples = (analyticTapCount(cfg.audioRateHz, cfg.audioLowHz ?? 300) - 1) / 2;
  }

  get config(): Readonly<SsbAudioConfig> {
    return this.cfg;
  }

  /** Delay of the output with respect to the audio, in audio samples (the filter's group delay). */
  get groupDelayAudioSamples(): number {
    return this.delaySamples;
  }

  setOffsetHz(hz: number): void {
    const next = { ...this.cfg, offsetHz: hz };
    validateSsb(next);
    this.cfg = next;
  }

  setAmplitude(a: number): void {
    const next = { ...this.cfg, amplitude: a };
    validateSsb(next);
    this.cfg = next;
  }

  /**
   * Places mono audio (values in [-1, 1], audioRateHz) on the absolute timeline: audio sample 0 plays at IQ sample
   * `startSample`. The analytic signal is computed here (cost proportional to n log of the block size), so rendering depends only on the
   * sample index. Peak memory is 8 bytes per audio sample plus a fixed block work space (see the file header). Zero output before the start and, unless `loop`, after the filter tail. An empty array removes the
   * audio. Throws RangeError on a NaN or infinite sample. The class keeps no reference to the argument.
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
    if (!this.filt) {
      const taps = analyticTaps(this.cfg.audioRateHz, this.cfg.audioLowHz ?? 300, this.cfg.audioHighHz ?? 2700);
      const nt = taps.re.length;
      let size = 1;
      while (size < 8 * nt) size <<= 1;
      const hr = new Float64Array(size);
      const hi2 = new Float64Array(size);
      hr.set(taps.re);
      hi2.set(taps.im);
      fft(hr, hi2, false);
      this.filt = { size, nt, hr, hi: hi2 };
    }
    const { size, nt, hr, hi: hi2 } = this.filt;
    const len = loop ? n : n + nt - 1;
    const re = new Float32Array(len);
    const im = new Float32Array(len);
    const sign = this.cfg.sideband === 'usb' ? 1 : -1;
    const xr = new Float64Array(size);
    const xi = new Float64Array(size);
    const block = size - (nt - 1);
    // Overlap-save: output samples k0 .. k0 + block - 1 need input k0 - (nt - 1) .. k0 + block - 1 (zero outside a
    // clip played once, cyclic when looped); the first nt - 1 outputs of each transform are wrapped and discarded.
    for (let k0 = 0; k0 < len; k0 += block) {
      for (let t = 0; t < size; t++) {
        const idx = k0 - (nt - 1) + t;
        if (loop) xr[t] = samples[((idx % n) + n) % n] as number;
        else xr[t] = idx >= 0 && idx < n ? (samples[idx] as number) : 0;
        xi[t] = 0;
      }
      fft(xr, xi, false);
      for (let k = 0; k < size; k++) {
        const a = xr[k] as number;
        const b = xi[k] as number;
        const c = hr[k] as number;
        const d = hi2[k] as number;
        xr[k] = a * c - b * d;
        xi[k] = a * d + b * c;
      }
      fft(xr, xi, true);
      const m = Math.min(block, len - k0);
      for (let k = 0; k < m; k++) {
        re[k0 + k] = (xr[nt - 1 + k] as number) / size;
        im[k0 + k] = (sign * (xi[nt - 1 + k] as number)) / size;
      }
    }
    this.audio = { re, im, len, loop, start: startSample };
  }

  /** Adds the signal into `iq` (interleaved I, Q float32) for samples startSample, startSample + 1, ... */
  addTo(iq: Float32Array, startSample: bigint): void {
    requireBigint(startSample, 'startSample');
    const count = iq.length >> 1;
    if (count === 0) return;
    if (startSample < 0n) throw new RangeError('startSample must be >= 0');
    const au = this.audio;
    if (!au) return;
    const { sampleRateHz: fs, offsetHz, amplitude, audioRateHz: fa } = this.cfg;
    if (this.scratch.length < 2 * count) this.scratch = new Float64Array(2 * count);
    const env = this.scratch;
    fillInterp(au.re, au.len, au.loop, au.start, fa, fs, startSample, count, env, 0, 2);
    fillInterp(au.im, au.len, au.loop, au.start, fa, fs, startSample, count, env, 1, 2);
    for (let i = 0; i < 2 * count; i++) env[i] = amplitude * (env[i] as number);
    addCarrier(iq, startSample, count, fs, offsetHz, env, true);
  }
}
