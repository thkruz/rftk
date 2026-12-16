/**
 * Amplitude modulation powers: conventional AM (double sideband with carrier), double-sideband suppressed carrier
 * (DSB-SC) average and peak envelope power, power efficiency and the sideband level of tone modulation.
 *
 * Sources: Couch, Digital and Analog Communication Systems, 8th ed., Student Solutions Manual chapter 5 (problems 5-1 and
 * 5-10: AM 5 kW carrier, 90 percent tone modulation; DSB-SC two-tone message); Stanford EE 179 lecture 6 (AM power and
 * efficiency). Waveforms: s(t) = (A + m(t)) cos(2 pi fc t) for AM, s(t) = m(t) cos(2 pi fc t) for DSB-SC, a zero-mean message
 * m(t) in volts across a load R. Powers are mean powers in the load, A^2 / (2 R) for the carrier.
 *
 * Not implemented: demodulator output signal-to-noise ratio of AM, DSB-SC and SSB (the local sources print no output
 * S/N relation; see docs/validation, row MODEM-FM-01). The power efficiency below is the factor between the AM output and
 * the DSB-SC or SSB output at the same total received power.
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
