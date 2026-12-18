/**
 * Types for simulated receiver front ends. A profile is plain data; the processor in `frontend.ts` reads it.
 * Every level-dependent number in a profile carries its provenance in the profile module's comments.
 */

/** Where a number came from. Kept on profile fields that a later calibration is expected to replace. */
export type ParameterSource = 'measured' | 'derived' | 'fitted' | 'cited' | 'assumed' | 'nominal' | 'calibrated';

/** One measured or nominal passband table: attenuation (dB, <= 0 means loss) at fractions of Nyquist. */
export interface PassbandTable {
  /** Sample rate the table was measured at, samples per second. */
  sampleRateHz: number;
  /** Fractions of Nyquist, ascending, starting at 0. The value at 0 is the reference (0 dB). */
  fractionOfNyquist: readonly number[];
  /** Response in dB at each fraction, same length. Symmetric about the centre (measured asymmetry below 0.2 dB). */
  responseDb: readonly number[];
}

/** A narrow internal line that stays at a fixed baseband offset when retuned. */
export interface InternalSpur {
  /** Tuned centre at which the line was observed, Hz. */
  observedCentreHz: number;
  /** The line is applied only while the tuned centre is within this distance of `observedCentreHz`, Hz. */
  windowHz: number;
  /** Baseband offset from the tuned centre, Hz. */
  offsetHz: number;
  /** Line power at the output, dBFS, at gain `atGainDb`. */
  powerDbfs: number;
  /** Gain step at which `powerDbfs` holds. The line is scaled with the tuner gain from there (see profile). */
  atGainDb: number;
}

/** Frequency response of the receive chain relative to a reference frequency. Linear in dB against frequency. */
export interface FrequencyResponseTable {
  referenceMhz: number;
  /** Ascending tuned frequencies, MHz. */
  mhz: readonly number[];
  /** Level change at each frequency relative to the reference, dB (positive: more gain). */
  db: readonly number[];
}

/**
 * Own-noise floor measured with a terminated input: total output floor (dBFS/Hz) at tuned frequencies and gain steps.
 * The gain axis is the MEASURED gain relative to the lowest step (see `ReceiverProfile.measuredGainDb`).
 */
export interface OwnNoiseTable {
  /** Ascending tuned frequencies, MHz. */
  mhz: readonly number[];
  /** Ascending measured gain relative to the lowest step, dB. */
  gainDb: readonly number[];
  /** floorDbfsHz[frequency index][gain index]: total output floor including the converter. */
  floorDbfsHz: readonly (readonly number[])[];
  /** Floor at the lowest gain step (converter limited), dBFS/Hz. */
  flatDbfsHz: number;
  /** Sample rate the table was measured at; the floor is a density, the spur heights refer to this resolution. */
  measuredAtSampleRateHz: number;
  /** Effective noise bandwidth of the measurement's Hann window, Hz (converts a spur's height over floor to a tone power). */
  measurementEnbwHz: number;
}

/** A tone at a fixed RF frequency produced inside the radio (tuner mode). Present only while it falls inside the passband. */
export interface FixedSpur {
  rfHz: number;
  /** Height over the own-noise floor (dB, in the measurement's bins) against measured gain relative to the lowest step. */
  heightOverFloorDb: ReadonlyArray<{ gainDb: number; db: number }>;
  /** Below the lowest listed gain: 'absent', 'hold' the first height, or 'extrapolate' with the first slope (not below 0 dB). */
  belowRange: 'absent' | 'hold' | 'extrapolate';
  /** Above the highest listed gain: 'absent', 'hold' the last height, or 'extrapolate' with the last slope (not below 0 dB). */
  aboveRange: 'absent' | 'hold' | 'extrapolate';
}

/** Direct-sampling spurs at fixed fractions of the sample rate about the centre. */
export interface DirectSpurs {
  offsetFractionOfSampleRate: readonly number[];
  /** Tone power each, dBFS (0 dBFS = full-scale complex tone). */
  powerDbfs: number;
}

/** A calibration point: full-scale input power at the antenna port, for one gain step at one tuned frequency. */
export interface FullScalePoint {
  centreHz: number;
  gainDb: number;
  /** Power at the antenna port (dBm) of a complex tone that reaches |y| = 1 at the output (0 dBFS). */
  fullScaleDbm: number;
}

/**
 * Replaces the nominal full-scale value per gain step. For a gain step with points, the value is interpolated
 * linearly in frequency between them and held constant outside their range; a step with no points keeps the nominal
 * value. Intended to take signal-generator calibration points later.
 */
export interface GainCalibration {
  id: string;
  /** How the points were obtained (instrument, date, uncertainty). */
  provenance: string;
  /** 'absolute': fullScaleDbm values are traceable dBm. 'relative': only differences between steps are measured. */
  kind: 'absolute' | 'relative';
  points: readonly FullScalePoint[];
}

/** Frequency-error process: fixed offset plus a bounded drift built from slow sinusoids. */
export interface ClockModel {
  /** Apparent offset of every received signal, ppm of its RF frequency (positive: signals appear above nominal). */
  offsetPpm: number;
  /** Drift components: amplitude (ppm) and period (s). The drift is bounded by the sum of the amplitudes. */
  drift: ReadonlyArray<{ amplitudePpm: number; periodS: number }>;
}

/** The device profile: everything the processor needs, as data. */
export interface ReceiverProfile {
  id: string;
  description: string;
  /** Tuner-mode tuning range, Hz (inclusive). */
  tunerRangeHz: readonly [number, number];
  /** Direct-sampling range, Hz (inclusive), or null when the device has none. */
  directRangeHz: readonly [number, number] | null;
  /** ADC clock of the direct-sampling path, Hz; signals fold about half of it. */
  adcClockHz: number;
  /** Highest sample rate the profile accepts, samples per second. */
  maxSampleRateHz: number;
  /** Lowest sample rate the profile accepts, samples per second. */
  minSampleRateHz: number;
  /** Tuner gain steps, dB, ascending. Requested gains snap to the nearest step. */
  gainStepsDb: readonly number[];
  /**
   * Measured gain of each step relative to the lowest step, dB (same index as `gainStepsDb`). The labels stay the
   * selector; where present, this replaces the label wherever the label was used as dB. Default: the labels.
   */
  measuredGainDb?: readonly number[];
  /** Frequency response applied to the full scale (tuner mode). Default: flat. */
  frequencyResponse?: FrequencyResponseTable;
  /** Own-noise table from a terminated input. Replaces `receiverFloorDbfsHz` when present (tuner mode). */
  ownNoise?: OwnNoiseTable;
  /** Internal spurs at fixed RF frequencies (tuner mode, needs `ownNoise`). */
  fixedSpurs?: readonly FixedSpur[];
  /** Direct-sampling spurs. */
  directSpurs?: DirectSpurs;
  /** Nominal full-scale input power at the lowest step (gain 0 dB), at the reference frequency of `frequencyResponse`, dBm; full scale at step i is this minus the step gain (measured when `measuredGainDb` is set, else the label). */
  nominalFullScaleDbmAtZeroGain: number;
  /**
   * Receiver noise floor at the output, dBFS/Hz, per gain step (same index as `gainStepsDb`), at the passband
   * reference. Includes the ADC-input noise. `null` entries are not measured and are filled as the profile states.
   */
  receiverFloorDbfsHz: readonly number[];
  /**
   * Passband response (dB, negative = below the reference) at the window in which `receiverFloorDbfsHz` was measured.
   * The floor table is the level in that window; the model's front-end noise is set at the passband reference, so the
   * excess is raised by this much (the window sits below the reference).
   */
  floorWindowResponseDb: number;
  /** Output floor with no gain-dependent noise (the flat low-gain floor), dBFS/Hz. */
  adcFloorDbfsHz: number;
  /** Noise at the ADC input that does not depend on gain, rms per branch in LSB (before 8-bit quantisation). */
  adcInputNoiseLsbRms: number;
  /** ADC clip level as an envelope limit, output full-scale units (1 = byte full scale). See `limiter.ts`. */
  adcClipLevel: number;
  /** Clip level (same meaning) fitted to a broadband multi-signal recording; selected with `FrontendConfig.clip = 'broadband'`. */
  adcClipLevelBroadband?: number;
  /** Constant offset added to I and Q before quantisation, LSB. */
  dcOffsetLsb: { i: number; q: number };
  /** Passband tables by sample rate, ascending in rate. */
  passband: readonly PassbandTable[];
  /** Mirror-image rejection about the centre, dB; Infinity disables the image stage. */
  imageRejectionDb: number;
  /** Phase of the image term, radians. */
  imagePhaseRad: number;
  /** Internal lines (tuner mode only). */
  spurs: readonly InternalSpur[];
  clock: ClockModel;
  /** Direct-sampling path: full-scale input power, dBm (no gain control on this path). */
  directFullScaleDbm: number;
  /**
   * True while the profile rests on uncalibrated data (no signal generator, antenna connected, one unit): every
   * level-dependent number is provisional until a calibration replaces it.
   */
  provisional: boolean;
  /** Source label for each parameter group, for display next to numbers. */
  sources: Readonly<Record<string, ParameterSource>>;
}

/** Stage switches, all on by default. The 8-bit quantiser is always on in `process()`; `processFloat()` skips it. */
export interface StageSwitches {
  /** Off: the input is taken as output full-scale units (no level bookkeeping). */
  gain: boolean;
  frequencyError: boolean;
  drift: boolean;
  spurs: boolean;
  frontEndNoise: boolean;
  adcNoise: boolean;
  limiter: boolean;
  passband: boolean;
  dcOffset: boolean;
  image: boolean;
  /** Clamp to the 8-bit rails in `processFloat`. `process` always clamps (a byte cannot exceed them). */
  rails: boolean;
}

export type InputReference =
  /** |x|^2 = 1 at the input means this power at the antenna port, dBm. */
  | { kind: 'dbm'; fullScaleDbm: number }
  /** Input units times `scale` are output full-scale units at the 0 dB gain step (nominal or calibrated). */
  | { kind: 'scale'; scale: number };

export type FrontendMode = 'tuner' | 'direct-q';

export interface FrontendConfig {
  profile: ReceiverProfile;
  sampleRateHz: number;
  centreHz: number;
  /** Requested tuner gain, dB; snapped to a step. Ignored in direct-sampling mode. Default: highest step. */
  gainDb?: number;
  mode?: FrontendMode;
  /** 32-bit integer seed; same seed and same input give the same output whatever the block sizes. */
  seed: number;
  reference: InputReference;
  calibration?: GainCalibration;
  /**
   * Clip behaviour (tuner mode). 'single-tone' (default) uses `profile.adcClipLevel`; 'broadband' uses `profile.adcClipLevelBroadband` when the
   * profile has one (a fit to a multi-signal antenna recording), else the same as 'single-tone'.
   */
  clip?: 'single-tone' | 'broadband';
  /** Overrides `profile.clock.offsetPpm`. */
  frequencyErrorPpm?: number;
  stages?: Partial<StageSwitches>;
  /** FIR length for the passband stage (odd). Default 63. */
  passbandTaps?: number;
}
