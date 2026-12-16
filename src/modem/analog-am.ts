/**
 * Amplitude modulation powers: conventional AM (double sideband with carrier), double-sideband suppressed carrier
 * (DSB-SC) average and peak envelope power, power efficiency and the sideband level of tone modulation.
 *
 * Sources: Couch, Digital and Analog Communication Systems, 8th ed., Student Solutions Manual chapter 5 (problems 5-1 and
 * 5-10: AM 5 kW carrier, 90 percent tone modulation; DSB-SC two-tone message); Stanford EE 179 lecture 6 (AM power and
 * efficiency). Waveforms: s(t) = (A + m(t)) cos(2 pi fc t) for AM, s(t) = m(t) cos(2 pi fc t) for DSB-SC, a zero-mean message
 * m(t) in volts across a load R. Powers are mean powers in the load, A^2 / (2 R) for the carrier.
 *
 * Demodulator output signal-to-noise ratio of AM, DSB-SC and SSB (Mesiya, Contemporary Communication Systems, chapter 7,
 * slides 3 to 18, equations on slides 7, 11 and 14; Couch problem 7-37 is independent numerical validation, not the equation source). Convention, the "baseband reference
 * ratio": gamma = P_r / (N0 W), with P_r the total received modulated signal power at the demodulator input (carrier
 * included for AM), N0 the one-sided noise power spectral density in W/Hz (two-sided N0 / 2) and W the one-sided message
 * bandwidth in Hz, not the RF bandwidth. Ideal coherent detection of a zero-mean message in white Gaussian noise gives
 * S/N = gamma for DSB-SC and for SSB, and S/N = eta gamma for AM with eta the power efficiency ({@link amPowerEfficiency}).
 * Derivation with the factor-of-2 bookkeeping: docs/validation/derivations.md#analog-demodulator-output-snr.
 * Limitation: valid above threshold only. Envelope detection of AM equals coherent detection only when the carrier is much
 * larger than the noise and there is no envelope reversal; the envelope-detector threshold effect is not modelled. Outputs
 * are linear ratios or dB (`...Db` variants). An RF input S/N measured in a bandwidth B_RF is converted by multiplying the
 * ratio by B_RF / W under flat noise.
 */
import { RftkDomainError, requireFinite, requireNonNegative, requirePositive } from '../core/validate';

/**
 * Power efficiency of AM: the sideband (useful) power over the total power, eta = <m^2> / (A^2 + <m^2>) (Stanford EE 179
 * lecture 6, p. 21). `messageMeanSquareV2` is the mean square of the zero-mean message, V^2 (a tone of amplitude a has
 * a^2 / 2).
 */
export function amPowerEfficiency(params: { carrierAmplitudeV: number; messageMeanSquareV2: number }): number {
  requirePositive('carrierAmplitudeV', params.carrierAmplitudeV, 'V');
  requireNonNegative('messageMeanSquareV2', params.messageMeanSquareV2, 'V^2');
  return params.messageMeanSquareV2 / (params.carrierAmplitudeV ** 2 + params.messageMeanSquareV2);
}

/** Power efficiency of tone-modulated AM, eta = mu^2 / (2 + mu^2) (Stanford EE 179 lecture 6, p. 21; at most 1/3 for mu <= 1). */
export function amToneEfficiency(params: { modulationIndex: number }): number {
  requireNonNegative('modulationIndex', params.modulationIndex, '');
  return params.modulationIndex ** 2 / (2 + params.modulationIndex ** 2);
}

/**
 * Level of each sideband line of tone-modulated AM relative to the carrier, dBc: 20 log10(mu / 2) (Couch 5-1: mu = 0.9 gives
 * -6.94 dBc). `modulationIndex` > 0.
 */
export function amToneSidebandLevelDbc(params: { modulationIndex: number }): number {
  requirePositive('modulationIndex', params.modulationIndex, '');
  return 20 * Math.log10(params.modulationIndex / 2);
}

/** Mean power of an AM wave in a load, W: (A^2 + <m^2>) / (2 R), carrier plus sidebands (Couch 5-1, Stanford EE 179 p. 20). */
export function amAveragePowerW(params: { carrierAmplitudeV: number; messageMeanSquareV2: number; loadOhm: number }): number {
  requireNonNegative('carrierAmplitudeV', params.carrierAmplitudeV, 'V');
  requireNonNegative('messageMeanSquareV2', params.messageMeanSquareV2, 'V^2');
  requirePositive('loadOhm', params.loadOhm, 'ohm');
  return (params.carrierAmplitudeV ** 2 + params.messageMeanSquareV2) / (2 * params.loadOhm);
}

/**
 * Peak envelope power of an AM wave, W: (A + m_max)^2 / (2 R), m_max the largest positive excursion of the message. Valid
 * while A + m(t) stays non-negative (no phase reversal), as in Couch 5-1(e): (707 x 1.9)^2 / (2 x 50) = 18.045 kW.
 */
export function amPeakEnvelopePowerW(params: { carrierAmplitudeV: number; messagePositivePeakV: number; loadOhm: number }): number {
  requireNonNegative('carrierAmplitudeV', params.carrierAmplitudeV, 'V');
  requireFinite('messagePositivePeakV', params.messagePositivePeakV);
  requirePositive('loadOhm', params.loadOhm, 'ohm');
  if (params.carrierAmplitudeV + params.messagePositivePeakV < 0) {
    throw new RftkDomainError('carrier plus positive peak must not be negative');
  }
  return (params.carrierAmplitudeV + params.messagePositivePeakV) ** 2 / (2 * params.loadOhm);
}

/** Mean power of a DSB-SC wave in a load, W: <m^2> / (2 R) (Stanford EE 179 p. 20, Couch 5-10(c): 1.25 W). */
export function dsbScAveragePowerW(params: { messageMeanSquareV2: number; loadOhm: number }): number {
  requireNonNegative('messageMeanSquareV2', params.messageMeanSquareV2, 'V^2');
  requirePositive('loadOhm', params.loadOhm, 'ohm');
  return params.messageMeanSquareV2 / (2 * params.loadOhm);
}

/** Peak envelope power of a DSB-SC wave, W: max|m|^2 / (2 R) (Couch 5-10(d): peak 3 V into 1 ohm gives 4.5 W). */
export function dsbScPeakEnvelopePowerW(params: { messagePeakV: number; loadOhm: number }): number {
  requireNonNegative('messagePeakV', params.messagePeakV, 'V');
  requirePositive('loadOhm', params.loadOhm, 'ohm');
  return params.messagePeakV ** 2 / (2 * params.loadOhm);
}

function basebandGamma(params: { receivedPowerW: number; noiseDensityWPerHz: number; messageBandwidthHz: number }): number {
  requirePositive('receivedPowerW', params.receivedPowerW, 'W');
  requirePositive('noiseDensityWPerHz', params.noiseDensityWPerHz, 'W/Hz');
  requirePositive('messageBandwidthHz', params.messageBandwidthHz, 'Hz');
  return params.receivedPowerW / (params.noiseDensityWPerHz * params.messageBandwidthHz);
}

const toDb = (ratio: number): number => 10 * Math.log10(ratio);

/**
 * Baseband reference signal-to-noise ratio gamma = P_r / (N0 W), linear (Mesiya chapter 7, slides 5 and 7: CNR in the
 * message bandwidth). `receivedPowerW` is the total received modulated power, `noiseDensityWPerHz` the one-sided N0, and
 * `messageBandwidthHz` the one-sided message bandwidth W.
 */
export function analogBasebandSnr(params: { receivedPowerW: number; noiseDensityWPerHz: number; messageBandwidthHz: number }): number {
  return basebandGamma(params);
}

/** {@link analogBasebandSnr} in dB. */
export function analogBasebandSnrDb(params: { receivedPowerW: number; noiseDensityWPerHz: number; messageBandwidthHz: number }): number {
  return toDb(basebandGamma(params));
}

/** Output S/N of a coherently demodulated DSB-SC signal, linear: equal to gamma (Mesiya chapter 7, slide 7). Above threshold only. */
export function dsbScOutputSnr(params: { receivedPowerW: number; noiseDensityWPerHz: number; messageBandwidthHz: number }): number {
  return basebandGamma(params);
}

/** {@link dsbScOutputSnr} in dB. */
export function dsbScOutputSnrDb(params: { receivedPowerW: number; noiseDensityWPerHz: number; messageBandwidthHz: number }): number {
  return toDb(basebandGamma(params));
}

/** Output S/N of a coherently demodulated SSB signal, linear: equal to gamma (Mesiya chapter 7, slide 11). Above threshold only. */
export function ssbOutputSnr(params: { receivedPowerW: number; noiseDensityWPerHz: number; messageBandwidthHz: number }): number {
  return basebandGamma(params);
}

/** {@link ssbOutputSnr} in dB. */
export function ssbOutputSnrDb(params: { receivedPowerW: number; noiseDensityWPerHz: number; messageBandwidthHz: number }): number {
  return toDb(basebandGamma(params));
}

/**
 * Output S/N of conventional AM (DSB with carrier), linear: eta gamma with eta = {@link amPowerEfficiency} (Mesiya chapter 7,
 * slide 14). Coherent detection, or envelope detection above threshold with no envelope reversal; the
 * envelope-detector threshold effect is not modelled. `carrierAmplitudeV` and `messageMeanSquareV2` fix eta.
 */
export function amOutputSnr(params: {
  receivedPowerW: number;
  noiseDensityWPerHz: number;
  messageBandwidthHz: number;
  carrierAmplitudeV: number;
  messageMeanSquareV2: number;
}): number {
  return amPowerEfficiency(params) * basebandGamma(params);
}

/** {@link amOutputSnr} in dB. */
export function amOutputSnrDb(params: {
  receivedPowerW: number;
  noiseDensityWPerHz: number;
  messageBandwidthHz: number;
  carrierAmplitudeV: number;
  messageMeanSquareV2: number;
}): number {
  return toDb(amOutputSnr(params));
}

/** Output S/N of tone-modulated AM, linear: eta gamma with eta = {@link amToneEfficiency} (modulation index mu; above threshold, mu <= 1 for envelope detection). */
export function amToneOutputSnr(params: {
  receivedPowerW: number;
  noiseDensityWPerHz: number;
  messageBandwidthHz: number;
  modulationIndex: number;
}): number {
  return amToneEfficiency(params) * basebandGamma(params);
}

/** {@link amToneOutputSnr} in dB. Requires a modulation index above zero (eta = 0 has no finite dB value). */
export function amToneOutputSnrDb(params: {
  receivedPowerW: number;
  noiseDensityWPerHz: number;
  messageBandwidthHz: number;
  modulationIndex: number;
}): number {
  requirePositive('modulationIndex', params.modulationIndex, '');
  return toDb(amToneOutputSnr(params));
}
