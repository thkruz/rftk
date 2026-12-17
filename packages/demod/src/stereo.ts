import { Deemphasis } from './blocks.js';
import { DecimatingFir, designLowpass } from './fir.js';

/**
 * Broadcast FM stereo decoder (receive side). Input: the FM discriminator output normalised so that +-75 kHz is +-1,
 * taken BEFORE de-emphasis (the subcarrier must not be de-emphasised), at inputRateHz. Output: left and right audio at
 * inputRateHz / decim, de-emphasised per channel and low-passed to 15 kHz.
 *
 * Pilot recovery is a second-order PLL (not band-pass plus squaring), behind a narrow band-pass at 19 kHz. A PLL gives
 * a clean continuous 19 kHz phase even when the pilot is buried in programme, rides through short dropouts, tracks a
 * slow frequency offset, and yields the lock quality used for detection; squaring a band-passed pilot doubles the
 * noise and still needs a divider/phase fix for 19 kHz and a second filter. The 38 kHz carrier is 2 x the PLL phase,
 * so it is phase locked to the pilot by construction.
 *
 * With the encoder's convention composite = (1 - p)(m + s sin 2 theta) + p sin theta the PLL locks theta, the
 * difference channel is 2 x composite x sin(2 theta_hat) (low-passed), and L = (M + S) / (1 - p), R = (M - S) / (1 - p),
 * with p the nominal pilot injection (default 0.09). Without a detected pilot the output is mono (L = R = M, unity gain: a mono
 * station has no pilot to restore), with the difference channel and the 1 / (1 - p) gain both faded over 10 ms.
 */

export const STEREO_MIN_INPUT_RATE_HZ = 114000;
/** Pilot detected when the pilot amplitude (composite units, 1 = 75 kHz deviation) exceeds this and the PLL is locked. */
export const PILOT_ON_LEVEL = 0.04;
/** Pilot lost when the amplitude falls below this (hysteresis against PILOT_ON_LEVEL) or lock quality falls under 0.5. */
export const PILOT_OFF_LEVEL = 0.025;
/** Lock quality (cosine of the PLL phase error) required to declare the pilot present. */
export const PILOT_LOCK_ON = 0.9;
export const PILOT_LOCK_OFF = 0.5;
const PILOT_HZ = 19000;
const BP_Q = 25;
const LOOP_HZ = 50;
const LEVEL_HZ = 100;
const BLEND_S = 0.01;
const AUDIO_PASS_HZ = 15000;
const AUDIO_STOP_HZ = 19000;
const AUDIO_ATTEN_DB = 70;
const CHUNK = 8192;

export interface StereoDecoderConfig {
  /** Composite (discriminator) rate, Hz; integer, at least 114000 (STEREO_MIN_INPUT_RATE_HZ). */
  inputRateHz: number;
  /** Output rate, Hz; inputRateHz / audioRateHz must be an integer >= 1. */
  audioRateHz: number;
  /** De-emphasis time constant, seconds; default 75e-6, 0 disables. */
  deemphasisS?: number;
  /** Nominal pilot injection used for the stereo output gain 1 / (1 - p) (applied only while a pilot is detected); default 0.09. */
  pilotInjection?: number;
}

export class StereoDecoder {
  readonly inputRateHz: number;
  readonly audioRateHz: number;
  readonly decim: number;
  private readonly gain: number;
  private readonly deemM: Deemphasis | null;
  private readonly deemS: Deemphasis | null;
  private readonly firM: DecimatingFir;
  private readonly firS: DecimatingFir;
  // Band-pass biquad (direct form I).
  private readonly bb: number;
  private readonly ba1: number;
  private readonly ba2: number;
  private bx1 = 0;
  private bx2 = 0;
  private by1 = 0;
  private by2 = 0;
  // PLL.
  private readonly w0: number;
  private readonly kp: number;
  private readonly ki: number;
  private readonly levelA: number;
  private theta = 0;
  private integ = 0;
  private armI = 0;
  private armQ = 0;
  private detected = false;
  private blend = 0;
  private readonly blendStep: number;
  private bufM = new Float64Array(CHUNK);
  private bufS = new Float64Array(CHUNK);
  private outM = new Float64Array(CHUNK + 1);
  private outS = new Float64Array(CHUNK + 1);

  constructor(cfg: StereoDecoderConfig) {
    const { inputRateHz: fs, audioRateHz: fa } = cfg;
    if (!Number.isInteger(fs) || fs < STEREO_MIN_INPUT_RATE_HZ) {
      throw new RangeError(`inputRateHz must be an integer >= ${STEREO_MIN_INPUT_RATE_HZ}`);
    }
    if (!(fa > 0) || !Number.isFinite(fa) || !Number.isInteger(fs / fa)) {
      throw new RangeError('inputRateHz / audioRateHz must be an integer >= 1');
    }
    const p = cfg.pilotInjection ?? 0.09;
    if (!(p >= 0 && p < 1)) throw new RangeError('pilotInjection must be within [0, 1)');
    const tau = cfg.deemphasisS ?? 75e-6;
    if (!(tau >= 0)) throw new RangeError('deemphasisS must be >= 0');
    this.inputRateHz = fs;
    this.audioRateHz = fa;
    this.decim = fs / fa;
    this.gain = 1 / (1 - p);
    this.deemM = tau > 0 ? new Deemphasis(fs, tau) : null;
    this.deemS = tau > 0 ? new Deemphasis(fs, tau) : null;
    const pass = Math.min(AUDIO_PASS_HZ, 0.4 * fa);
    const stop = Math.min(AUDIO_STOP_HZ, fa - pass);
    const taps = designLowpass((pass + stop) / 2, stop - pass, fs, AUDIO_ATTEN_DB);
    this.firM = new DecimatingFir(taps, this.decim);
    this.firS = new DecimatingFir(taps, this.decim);
    const w = (2 * Math.PI * PILOT_HZ) / fs;
    const alpha = Math.sin(w) / (2 * BP_Q);
    this.bb = alpha / (1 + alpha);
    this.ba1 = (-2 * Math.cos(w)) / (1 + alpha);
    this.ba2 = (1 - alpha) / (1 + alpha);
    this.w0 = w;
    const wn = (2 * Math.PI * LOOP_HZ) / fs;
    this.kp = 2 * Math.SQRT1_2 * wn;
    this.ki = wn * wn;
    this.levelA = 1 - Math.exp((-2 * Math.PI * LEVEL_HZ) / fs);
    this.blendStep = 1 / (BLEND_S * fs);
  }

  /** True while a locked pilot above PILOT_ON_LEVEL is present (hysteresis down to PILOT_OFF_LEVEL). */
  get pilotDetected(): boolean {
    return this.detected;
  }

  /** Smoothed pilot amplitude in composite units (1 = 75 kHz deviation; nominal 0.09). */
  get pilotLevel(): number {
    return 2 * Math.hypot(this.armI, this.armQ);
  }

  /** PLL lock quality, cosine of the phase error, 0 to 1. */
  get lockQuality(): number {
    const h = Math.hypot(this.armI, this.armQ);
    return h > 1e-9 ? Math.max(0, this.armI / h) : 0;
  }

  /** Group delay of the audio filters in input samples (the same for both channels). */
  get delaySamples(): number {
    return this.firM.delaySamples;
  }

  /** Output sample count for n input samples consumed from a fresh or any state is floor(total / decim); this bounds one call. */
  maxOutputSamples(n: number): number {
    return Math.ceil(n / this.decim) + 1;
  }

  reset(): void {
    this.deemM?.reset();
    this.deemS?.reset();
    this.firM.reset();
    this.firS.reset();
    this.bx1 = this.bx2 = this.by1 = this.by2 = 0;
    this.theta = 0;
    this.integ = 0;
    this.armI = 0;
    this.armQ = 0;
    this.detected = false;
    this.blend = 0;
  }

  /**
   * Decodes n composite samples. outL and outR must each hold maxOutputSamples(n) values. Returns the number of
   * output samples written (cumulatively floor(total input / decim), whatever the chunking).
   */
  process(composite: ArrayLike<number>, n: number, outL: Float64Array, outR: Float64Array): number {
    let done = 0;
    let o = 0;
    while (done < n) {
      const c = Math.min(CHUNK, n - done);
      o += this.chunk(composite, done, c, outL, outR, o);
      done += c;
    }
    return o;
  }

  private chunk(x: ArrayLike<number>, at: number, n: number, outL: Float64Array, outR: Float64Array, o0: number): number {
    const m = this.bufM;
    const s = this.bufS;
    let { bx1, bx2, by1, by2, theta, integ, armI, armQ, detected, blend } = this;
    const { bb, ba1, ba2, w0, kp, ki, levelA, blendStep } = this;
    const gainStep = this.gain - 1;
    for (let k = 0; k < n; k++) {
      const v = x[at + k] as number;
      // Narrow band-pass at 19 kHz, then the PLL with the arms normalised by the pilot amplitude.
      const p = bb * (v - bx2) - ba1 * by1 - ba2 * by2;
      bx2 = bx1;
      bx1 = v;
      by2 = by1;
      by1 = p;
      const sn = Math.sin(theta);
      const cs = Math.cos(theta);
      armI += levelA * (p * sn - armI);
      armQ += levelA * (p * cs - armQ);
      const half = Math.max(Math.hypot(armI, armQ), 0.005);
      let err = (p * cs) / half;
      if (err > 1) err = 1;
      else if (err < -1) err = -1;
      integ += ki * err;
      theta += w0 + integ + kp * err;
      if (theta > 6.283185307179586) theta -= 6.283185307179586;
      else if (theta < 0) theta += 6.283185307179586;
      // Pilot detection with hysteresis.
      const hyp = Math.hypot(armI, armQ);
      const level = 2 * hyp;
      const lock = hyp > 1e-9 ? armI / hyp : 0;
      if (detected) {
        if (level < PILOT_OFF_LEVEL || lock < PILOT_LOCK_OFF) detected = false;
      } else if (level >= PILOT_ON_LEVEL && lock >= PILOT_LOCK_ON) detected = true;
      if (detected) blend = Math.min(1, blend + blendStep);
      else blend = Math.max(0, blend - blendStep);
      // The 1 / (1 - p) restoration gain belongs to the stereo composite only (the pilot takes p of the deviation);
      // a mono station carries no pilot and keeps unity gain. The gain follows the same 10 ms blend as the
      // difference channel, so a change between mono and stereo does not click.
      const gk = 1 + blend * gainStep;
      m[k] = v * gk;
      s[k] = blend > 0 ? 2 * v * (2 * sn * cs) * blend * gk : 0;
    }
    this.bx1 = bx1;
    this.bx2 = bx2;
    this.by1 = by1;
    this.by2 = by2;
    this.theta = theta;
    this.integ = integ;
    this.armI = armI;
    this.armQ = armQ;
    this.detected = detected;
    this.blend = blend;
    this.deemM?.process(m, n);
    this.deemS?.process(s, n);
    const cap = Math.ceil(n / this.decim) + 1;
    if (this.outM.length < cap) {
      this.outM = new Float64Array(cap);
      this.outS = new Float64Array(cap);
    }
    const no = this.firM.process(m, n, this.outM);
    this.firS.process(s, n, this.outS);
    for (let k = 0; k < no; k++) {
      const a = this.outM[k] as number;
      const b = this.outS[k] as number;
      outL[o0 + k] = a + b;
      outR[o0 + k] = a - b;
    }
    return no;
  }
}
