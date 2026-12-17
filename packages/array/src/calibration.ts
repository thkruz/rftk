import { type ComplexBuffer, checkChannels, emptyLike } from './types.js';

export interface ChannelOffset {
  /** arg(sum_n x_k[n] conj(x_ref[n])), radians in (-pi, pi]: phase of channel k relative to the reference. */
  phaseRad: number;
  /** sqrt(sum |x_k|^2 / sum |x_ref|^2): RMS amplitude of channel k over the reference. */
  amplitudeRatio: number;
  /** Magnitude-squared coherence |sum x_k conj(x_ref)|^2 / (sum |x_k|^2 sum |x_ref|^2), 0..1 (reference = 1). */
  coherence: number;
}

/**
 * Per-channel complex gain relative to channel refIndex, from sample-aligned channels that carry a common signal
 * (the shared calibration noise source). Model: x_k[n] = amplitudeRatio e^{j phaseRad} x_ref[n] + noise.
 */
export function estimatePhaseOffsets(aligned: readonly ComplexBuffer[], refIndex: number): ChannelOffset[] {
  const n = checkChannels(aligned, 'aligned');
  if (!Number.isInteger(refIndex) || refIndex < 0 || refIndex >= aligned.length) {
    throw new RangeError(`refIndex ${refIndex} out of range for ${aligned.length} channels`);
  }
  if (n === 0) throw new RangeError('channels are empty');
  const ref = aligned[refIndex] as ComplexBuffer;
  let eref = 0;
  for (let i = 0; i < n; i++) eref += (ref[2 * i] as number) ** 2 + (ref[2 * i + 1] as number) ** 2;
  return aligned.map((x) => {
    let re = 0;
    let im = 0;
    let e = 0;
    for (let i = 0; i < n; i++) {
      const br = x[2 * i] as number;
      const bi = x[2 * i + 1] as number;
      const ar = ref[2 * i] as number;
      const ai = ref[2 * i + 1] as number;
      re += br * ar + bi * ai;
      im += bi * ar - br * ai;
      e += br * br + bi * bi;
    }
    const denom = e * eref;
    return {
      phaseRad: Math.atan2(im, re),
      amplitudeRatio: eref > 0 ? Math.sqrt(e / eref) : 0,
      coherence: denom > 0 ? (re * re + im * im) / denom : 0,
    };
  });
}

/**
 * Removes the measured gain: out_k = x_k / (amplitudeRatio_k e^{j phaseRad_k}). Applying the result of
 * estimatePhaseOffsets to the same data gives phase 0 and amplitude ratio 1 against the reference. Throws on a
 * non-positive amplitudeRatio. Output has the type of each input channel.
 */
export function applyCalibration(
  channels: readonly ComplexBuffer[],
  cal: readonly { phaseRad: number; amplitudeRatio: number }[],
): ComplexBuffer[] {
  const n = checkChannels(channels);
  if (cal.length !== channels.length) throw new RangeError(`${cal.length} calibration entries for ${channels.length} channels`);
  return channels.map((x, k) => {
    const { phaseRad, amplitudeRatio } = cal[k] as { phaseRad: number; amplitudeRatio: number };
    if (!(amplitudeRatio > 0) || !Number.isFinite(phaseRad)) throw new RangeError(`bad calibration entry ${k}`);
    const gr = Math.cos(phaseRad) / amplitudeRatio;
    const gi = -Math.sin(phaseRad) / amplitudeRatio;
    const out = emptyLike(x, x.length);
    for (let i = 0; i < n; i++) {
      const r = x[2 * i] as number;
      const q = x[2 * i + 1] as number;
      out[2 * i] = r * gr - q * gi;
      out[2 * i + 1] = r * gi + q * gr;
    }
    return out;
  });
}
