/**
 * Simulated receiver front end: ideal complex baseband referenced to the antenna port in, the 8-bit unsigned IQ
 * stream (cu8) of the device out. Streaming, seeded, block-based: for the same seed, settings and input the output is
 * identical whatever the block sizes.
 *
 * Stage order (each switchable, see `StageSwitches`):
 *   1. frequency error   shift of the input scene by e(t) * fc (fixed ppm plus bounded drift)       clock.ts
 *   2. tuner gain        input -> output full-scale units at the snapped step (nominal or calibrated) levels.ts
 *   3. internal spurs    fixed-offset lines, scaled with gain (tuner mode)
 *   4. front-end noise   white, at the antenna reference, level per step from the measured floor
 *   5. ADC-input noise   white, gain-independent
 *   6. ADC clip          envelope limiter (no separate soft compression)                            limiter.ts
 *   7. passband          linear-phase FIR from the measured roll-off                                passband.ts
 *   8. DC offset         constant per branch (the centre spike)
 *   9. IQ image          y + b conj(y), off by default
 *  10. 8-bit quantiser   byte = clamp(floor(127.5 y + 128 + dc), 0, 255); the clamp is the rail clip.
 * Direct-sampling mode ('direct-q') skips 2 (fixed full scale), 3 and 4, and adds the folded scene (see `process`).
 */
import { CLOCK_CHUNK, ClockError, ClockRotator } from './clock.js';
import { dbToLin, frontEndFloorDbfsHz, fullScaleDbm, gainStepIndex, stepGainDb } from './levels.js';
import { envelopeLimit } from './limiter.js';
import { spurPowerDbfs } from './noise.js';
import { designPassbandFir, noisePowerGain, StreamingFir } from './passband.js';
import { gaussianPair, type NoiseKey, noiseKey, uniform } from './rng.js';
import type { FrontendConfig, FrontendMode, GainCalibration, InputReference, ReceiverProfile, StageSwitches } from './types.js';

const DEFAULT_STAGES: StageSwitches = {
  gain: true,
  frequencyError: true,
  drift: true,
  spurs: true,
  frontEndNoise: true,
  adcNoise: true,
  limiter: true,
  passband: true,
  dcOffset: true,
  image: true,
  rails: true,
};

/** Bytes per LSB scale: y = 1 is 127.5 LSB from the 127.5 centre. */
export const LSB_PER_FULL_SCALE = 127.5;

export type IqInput = Float32Array | Float64Array;

/** Per-block counters, reset by `process`/`processFloat`. */
export interface BlockStats {
  samples: number;
  /** Bytes (I and Q counted separately) at 0 or 255. */
  railBytes: number;
  /** Complex samples whose envelope the limiter reduced. */
  limitedSamples: number;
}

export class ReceiverFrontend {
  readonly profile: ReceiverProfile;
  readonly sampleRateHz: number;
  readonly mode: FrontendMode;
  readonly seed: number;
  readonly stages: Readonly<StageSwitches>;
  readonly stats: BlockStats = { samples: 0, railBytes: 0, limitedSamples: 0 };

  private centreHz_: number;
  private gainIndex_: number;
  private reference_: InputReference;
  private calibration_: GainCalibration | undefined;
  private readonly clock_: ClockError;
  private rotator_: ClockRotator;
  private foldedRotator_: ClockRotator | null = null;
  private foldedNext_ = 0;
  private foldedBuf_: Float64Array = new Float64Array(0);
  private readonly fir_: StreamingFir | null;
  private readonly firNoiseGain_: number;
  private readonly noiseKey_: NoiseKey;
  private n_ = 0;
  private buf_: Float64Array = new Float64Array(0);
  private readonly g_ = new Float64Array(2);
  // Derived per setting
  private scale_ = 1;
  private feSigma_ = 0;
  private adcSigma_ = 0;
  private spurs_: Array<{ amp: number; cyclesPerSample: number; phase0: number }> = [];
  private clipLevel_ = 1;
  private readonly clipMode_: 'single-tone' | 'broadband';
  private readonly spurKey_: NoiseKey;

  constructor(config: FrontendConfig) {
    this.profile = config.profile;
    this.mode = config.mode ?? 'tuner';
    if (this.mode !== 'tuner' && this.mode !== 'direct-q') throw new RangeError(`unknown mode ${String(this.mode)}`);
    const fs = config.sampleRateHz;
    if (!(fs >= this.profile.minSampleRateHz && fs <= this.profile.maxSampleRateHz)) {
      throw new RangeError(`sample rate must be within ${this.profile.minSampleRateHz} to ${this.profile.maxSampleRateHz} S/s`);
    }
    this.sampleRateHz = fs;
    this.seed = config.seed;
    this.stages = { ...DEFAULT_STAGES, ...config.stages };
    this.noiseKey_ = noiseKey(config.seed, 0);
    this.spurKey_ = noiseKey(config.seed, 2);
    this.clipMode_ = config.clip ?? 'single-tone';
    this.clock_ = new ClockError(
      this.profile.clock,
      noiseKey(config.seed, 1),
      this.stages.frequencyError ? config.frequencyErrorPpm : 0,
      this.stages.frequencyError && this.stages.drift,
    );
    this.reference_ = checkReference(config.reference);
    this.calibration_ = config.calibration;
    this.centreHz_ = this.checkCentre_(config.centreHz);
    this.gainIndex_ = gainStepIndex(this.profile, config.gainDb ?? (this.profile.gainStepsDb.at(-1) as number));
    this.rotator_ = new ClockRotator(this.clock_, this.centreHz_, fs);
    if (this.stages.passband) {
      const taps = designPassbandFir(this.profile.passband, fs, config.passbandTaps ?? 63);
      this.fir_ = new StreamingFir(taps);
      this.firNoiseGain_ = noisePowerGain(taps);
    } else {
      this.fir_ = null;
      this.firNoiseGain_ = 1;
    }
    this.update_();
  }

  get centreHz(): number {
    return this.centreHz_;
  }

  /** The snapped gain step, dB (0 in direct-sampling mode, where there is no gain control). */
  get gainDb(): number {
    return this.mode === 'tuner' ? (this.profile.gainStepsDb[this.gainIndex_] as number) : 0;
  }

  /** Absolute index of the next input sample. */
  get sampleIndex(): number {
    return this.n_;
  }

  /** Antenna-port dBm that reaches 0 dBFS now, and whether it is nominal, calibrated or (direct mode) assumed. */
  fullScale(): {
    dbm: number;
    source: 'nominal' | 'calibrated' | 'assumed';
    anchor: 'assumed' | 'calibrated';
    heldFromGainDb?: number;
    responseExtrapolated?: boolean;
  } {
    if (this.mode === 'direct-q') return { dbm: this.profile.directFullScaleDbm, source: 'assumed', anchor: 'assumed' };
    return fullScaleDbm(this.profile, this.gainDb, this.centreHz_, this.calibration_);
  }

  /** dBFS at which a signal of `dbm` at the antenna port lands now (before clipping). */
  dbfsOf(dbm: number): number {
    return dbm - this.fullScale().dbm;
  }

  /** Takes effect from the next block. Returns the snapped step. */
  setGainDb(requestedDb: number): number {
    this.gainIndex_ = gainStepIndex(this.profile, requestedDb);
    this.update_();
    return this.gainDb;
  }

  /**
   * Retunes from the next block. The clock shift takes its phase from the absolute clock integral times the new
   * centre, so the phase jumps by a deterministic function of sample index and centre (not reset to zero).
   */
  setCentreHz(centreHz: number): void {
    this.centreHz_ = this.checkCentre_(centreHz);
    this.rotator_ = new ClockRotator(this.clock_, this.centreHz_, this.sampleRateHz);
    this.foldedRotator_ = null;
    this.update_();
  }

  setReference(reference: InputReference): void {
    this.reference_ = checkReference(reference);
    this.update_();
  }

  setCalibration(calibration: GainCalibration | undefined): void {
    this.calibration_ = calibration;
    this.update_();
  }

  /** Apparent frequency error at the current sample, ppm. */
  frequencyErrorPpm(): number {
    return this.clock_.errorPpm(this.n_ / this.sampleRateHz);
  }

  /**
   * Processes one block of interleaved complex input (I0, Q0, I1, Q1, ...) and returns the cu8 bytes.
   * In 'direct-q' mode `folded` (same length, optional) is the scene centred at adcClock - centre, which folds about
   * adcClock / 2 into the span spectrally inverted (added as its conjugate).
   */
  process(input: IqInput, folded?: IqInput): Uint8Array {
    const n = this.run_(input, folded);
    const out = new Uint8Array(2 * n);
    const b = this.buf_;
    const dcI = this.stages.dcOffset ? this.profile.dcOffsetLsb.i : 0;
    const dcQ = this.stages.dcOffset ? this.profile.dcOffsetLsb.q : 0;
    let rails = 0;
    for (let j = 0; j < n; j++) {
      const bi = quantise((b[2 * j] as number) * LSB_PER_FULL_SCALE + dcI);
      const bq = quantise((b[2 * j + 1] as number) * LSB_PER_FULL_SCALE + dcQ);
      if (bi === 0 || bi === 255) rails++;
      if (bq === 0 || bq === 255) rails++;
      out[2 * j] = bi;
      out[2 * j + 1] = bq;
    }
    this.stats.railBytes = rails;
    return out;
  }

  /**
   * Same chain without the 8-bit quantiser: output full-scale units with the DC offset added (and the rails applied
   * as a clamp to +-1 of the byte range if the `rails` stage is on). For tests and for consumers that requantise.
   */
  processFloat(input: IqInput, folded?: IqInput): Float64Array {
    const n = this.run_(input, folded);
    const out = new Float64Array(2 * n);
    const dcI = this.stages.dcOffset ? this.profile.dcOffsetLsb.i / LSB_PER_FULL_SCALE : 0;
    const dcQ = this.stages.dcOffset ? this.profile.dcOffsetLsb.q / LSB_PER_FULL_SCALE : 0;
    const lo = -1;
    const hi = 1;
    for (let j = 0; j < n; j++) {
      let i = (this.buf_[2 * j] as number) + dcI;
      let q = (this.buf_[2 * j + 1] as number) + dcQ;
      if (this.stages.rails) {
        i = Math.min(hi, Math.max(lo, i));
        q = Math.min(hi, Math.max(lo, q));
      }
      out[2 * j] = i;
      out[2 * j + 1] = q;
    }
    return out;
  }

  // Stages 1 to 7 and 9 into this.buf_; returns the number of complex samples.
  private run_(input: IqInput, folded?: IqInput): number {
    if (input.length % 2 !== 0) throw new RangeError('input must hold interleaved I/Q pairs');
    const n = input.length / 2;
    if (folded !== undefined) {
      if (this.mode !== 'direct-q') throw new RangeError('folded input is only used in direct-sampling mode');
      if (folded.length !== input.length) throw new RangeError('folded input must match the input length');
    }
    if (this.buf_.length < 2 * n) this.buf_ = new Float64Array(2 * n);
    const b = this.buf_;
    const n0 = this.n_;
    for (let i = 0; i < 2 * n; i++) b[i] = input[i] as number;
    if (this.stages.frequencyError) this.rotator_.apply(b, n0, n);
    if (folded !== undefined) {
      let fb: Float64Array = folded as Float64Array;
      if (this.stages.frequencyError) {
        // Clock error on the folded component, from first principles. The sample clock runs at fs_true = adcClock/(1+e)
        // (apparent error e, signals appear e * F too high, so a direct tone at F = fc + o appears at fc + o + e*F, a
        // shift of +e*fc about the centre). A real component at RF frequency F near adcClock - fc reaches the span as the
        // alias fs_true - F, which the nominal clock reads as adcClock - F * (1 + e): the alias moves by -e * F, with
        // F = adcClock - fc, i.e. -e * (adcClock - fc). Equivalently: the folded scene (centred at adcClock - fc, in its
        // own frame) is shifted by +e * (adcClock - fc) like any scene, and the conjugation that folds it into the span
        // reverses that. Example: fc = 7.2 MHz, e = 0.41 ppm: direct tone +2.95 Hz, folded tone -8.86 Hz.
        if (this.foldedRotator_ === null || this.foldedNext_ !== n0) {
          this.foldedRotator_ = new ClockRotator(this.clock_, this.profile.adcClockHz - this.centreHz_, this.sampleRateHz);
        }
        if (this.foldedBuf_.length < 2 * n) this.foldedBuf_ = new Float64Array(2 * n);
        for (let i = 0; i < 2 * n; i++) this.foldedBuf_[i] = folded[i] as number;
        this.foldedRotator_.apply(this.foldedBuf_, n0, n);
        this.foldedNext_ = n0 + n;
        fb = this.foldedBuf_;
      }
      for (let j = 0; j < n; j++) {
        b[2 * j] = (b[2 * j] as number) + (fb[2 * j] as number);
        b[2 * j + 1] = (b[2 * j + 1] as number) - (fb[2 * j + 1] as number);
      }
    }
    const s = this.scale_;
    const sps = this.spurs_;
    const feS = this.feSigma_;
    const adS = this.adcSigma_;
    const noiseS = Math.sqrt(feS * feS + adS * adS);
    const c = this.clipLevel_;
    const lim = this.stages.limiter;
    const g = this.g_;
    let limited = 0;
    for (let j = 0; j < n; j++) {
      let re = (b[2 * j] as number) * s;
      let im = (b[2 * j + 1] as number) * s;
      for (let k = 0; k < sps.length; k++) {
        const sp = sps[k] as { amp: number; cyclesPerSample: number; phase0: number };
        const ph = 2 * Math.PI * (sp.phase0 + fracMul(sp.cyclesPerSample, n0 + j));
        re += sp.amp * Math.cos(ph);
        im += sp.amp * Math.sin(ph);
      }
      if (noiseS > 0) {
        gaussianPair(this.noiseKey_, n0 + j, g);
        re += noiseS * (g[0] as number);
        im += noiseS * (g[1] as number);
      }
      if (lim) {
        const r = Math.hypot(re, im);
        if (r > c) {
          const k = envelopeLimit(r, c) / r;
          re *= k;
          im *= k;
          limited++;
        }
      }
      b[2 * j] = re;
      b[2 * j + 1] = im;
    }
    if (this.fir_ !== null) this.fir_.process(b, b, n);
    if (this.stages.image && Number.isFinite(this.profile.imageRejectionDb)) {
      const m = 10 ** (-this.profile.imageRejectionDb / 20);
      const br = m * Math.cos(this.profile.imagePhaseRad);
      const bi = m * Math.sin(this.profile.imagePhaseRad);
      for (let j = 0; j < n; j++) {
        const re = b[2 * j] as number;
        const im = b[2 * j + 1] as number;
        // y + beta * conj(y)
        b[2 * j] = re + br * re + bi * im;
        b[2 * j + 1] = im + bi * re - br * im;
      }
    }
    this.n_ = n0 + n;
    this.stats.samples = n;
    this.stats.limitedSamples = limited;
    this.stats.railBytes = 0;
    return n;
  }

  private checkCentre_(centreHz: number): number {
    const range = this.mode === 'tuner' ? this.profile.tunerRangeHz : this.profile.directRangeHz;
    if (range === null) throw new RangeError('this profile has no direct-sampling path');
    if (!(centreHz >= range[0] && centreHz <= range[1])) {
      throw new RangeError(`centre frequency must be within ${range[0]} to ${range[1]} Hz in ${this.mode} mode`);
    }
    return centreHz;
  }

  private update_(): void {
    const fs = this.sampleRateHz;
    const fsDbm = this.fullScale().dbm;
    // Gain stage: input units -> output full-scale units.
    if (!this.stages.gain) {
      this.scale_ = 1;
    } else if (this.reference_.kind === 'dbm') {
      this.scale_ = Math.sqrt(dbToLin(this.reference_.fullScaleDbm - fsDbm));
    } else {
      // 'scale' is defined at the 0 dB step; the gain changes relative to that step's full scale.
      const fs0 =
        this.mode === 'tuner'
          ? fullScaleDbm(this.profile, this.profile.gainStepsDb[0] as number, this.centreHz_, this.calibration_).dbm
          : fsDbm;
      this.scale_ = this.reference_.scale * Math.sqrt(dbToLin(fs0 - fsDbm));
    }
    // Front-end noise: per-branch sigma from the gain-dependent floor (dBFS/Hz at the passband reference).
    this.feSigma_ =
      this.mode === 'tuner' && this.stages.frontEndNoise
        ? Math.sqrt((dbToLin(frontEndFloorDbfsHz(this.profile, this.gainIndex_, this.centreHz_)) * fs) / 2)
        : 0;
    // ADC-input noise: its rms is a property of the output, so undo the FIR's white-noise power gain.
    this.adcSigma_ = this.stages.adcNoise ? this.profile.adcInputNoiseLsbRms / LSB_PER_FULL_SCALE / Math.sqrt(this.firNoiseGain_) : 0;
    this.clipLevel_ =
      this.clipMode_ === 'broadband' && this.profile.adcClipLevelBroadband !== undefined
        ? this.profile.adcClipLevelBroadband
        : this.profile.adcClipLevel;
    // Spurs. Tuner mode: the profile's observed-offset lines (scaled with the full scale) and the fixed-RF-frequency
    // lines (heights over the measured floor, only while inside the passband). Direct mode: lines at fixed fractions of
    // the sample rate. Phases are drawn from the seed by spur index, so the output stays deterministic.
    this.spurs_ = [];
    const phase = (k: number) => uniform(this.spurKey_, k);
    if (this.mode === 'tuner' && this.stages.spurs) {
      for (const sp of this.profile.spurs) {
        if (Math.abs(this.centreHz_ - sp.observedCentreHz) <= sp.windowHz) {
          const fsAt = fullScaleDbm(this.profile, sp.atGainDb, this.centreHz_, this.calibration_).dbm;
          const pDbfs = sp.powerDbfs + (fsAt - fsDbm);
          this.spurs_.push({ amp: Math.sqrt(dbToLin(pDbfs)), cyclesPerSample: sp.offsetHz / fs, phase0: 0 });
          break;
        }
      }
      const table = this.profile.ownNoise;
      if (table !== undefined && this.profile.fixedSpurs !== undefined) {
        const g = stepGainDb(this.profile, this.gainIndex_);
        this.profile.fixedSpurs.forEach((s, k) => {
          const off = s.rfHz - this.centreHz_;
          if (Math.abs(off) >= fs / 2) return;
          const p = spurPowerDbfs(table, s, g);
          if (p === null) return;
          this.spurs_.push({ amp: Math.sqrt(dbToLin(p)), cyclesPerSample: off / fs, phase0: phase(k) });
        });
      }
    } else if (this.mode === 'direct-q' && this.stages.spurs && this.profile.directSpurs !== undefined) {
      const ds = this.profile.directSpurs;
      ds.offsetFractionOfSampleRate.forEach((fr, k) => {
        this.spurs_.push({ amp: Math.sqrt(dbToLin(ds.powerDbfs)), cyclesPerSample: fr, phase0: phase(1000 + k) });
      });
    }
  }
}

/** Fractional part of a * n without losing precision for large n (a in cycles per sample, |a| < 1). */
function fracMul(a: number, n: number): number {
  // Split n into chunks so each product stays exact enough; CLOCK_CHUNK is a convenient power-of-two block.
  const hi = Math.floor(n / CLOCK_CHUNK);
  const lo = n - hi * CLOCK_CHUNK;
  const ph = a * CLOCK_CHUNK;
  const p1 = ph - Math.floor(ph);
  const x = p1 * hi;
  const y = a * lo;
  const s = x - Math.floor(x) + (y - Math.floor(y));
  return s - Math.floor(s);
}

/** byte = clamp(floor(x + 128), 0, 255), x in LSB relative to the 127.5 centre. */
export function quantise(xLsb: number): number {
  const v = Math.floor(xLsb + 128);
  return Math.min(255, Math.max(0, v));
}

function checkReference(r: InputReference): InputReference {
  if (r.kind === 'dbm' && !Number.isFinite(r.fullScaleDbm)) throw new RangeError('fullScaleDbm must be finite');
  if (r.kind === 'scale' && !(Number.isFinite(r.scale) && r.scale >= 0)) throw new RangeError('scale must be finite and >= 0');
  return r;
}
