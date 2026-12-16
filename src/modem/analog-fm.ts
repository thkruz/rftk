/**
 * Analogue FM carriers carrying frequency-division multiplex telephony (FDM-FM): Carson bandwidth, loading, peak
 * deviation and the baseband signal-to-noise ratio as a function of the carrier-to-noise ratio.
 *
 * Source: ITU Handbook on Satellite Communications (Fixed-Satellite Service), 3rd ed. 2002, section 4.1.1.1
 * (eqs. (1), (2), (3), (5), (6), (7)) and section 4.1.1.2 (eq. (8), Carson's rule with the top baseband frequency f2 for a single
 * channel). The handbook's eq. (4) writes Carson's rule with the symbol "f_m", which in the same section is the
 * channel mid-frequency; eq. (8) of the same handbook uses the upper baseband frequency, which is Carson's original
 * rule, and that is what {@link carsonBandwidthHz} implements (a finding recorded in docs/validation).
 *
 * Conventions. S/N is the ratio of the test tone (1 mW at the point of zero relative level) to the weighted noise power in the highest
 * telephone channel [f1, f2]; C/N is the carrier-to-noise ratio in the RF bandwidth. Pre-emphasis improvement and
 * weighting factor are caller inputs in dB (typical 4 dB and about 2.5 dB are quoted by the handbook for a 3.1 kHz channel; not
 * built in). Single-channel and multichannel threshold behaviour: below C/N = 10 dB a conventional demodulator is in its
 * threshold region and eq. (1) no longer applies; threshold-extension demodulators lower the threshold by about 3 dB.
 * Single-tone FM: {@link fmSingleToneSnrDb} specialises eq. (1) to one tone (derivation in docs/validation/derivations.md#fm-single-tone-improvement).
 * Not implemented, because no local source prints the relation: AM, DSB-SC and SSB demodulator output SNR (AM powers: analog-am.ts).
 */
import { RftkDomainError, requireFinite, requirePositive } from '../core/validate';

/** C/N (dB, in the RF bandwidth) at which a conventional FM demodulator reaches threshold (Handbook 4.1.1.1). */
export const FM_CONVENTIONAL_THRESHOLD_CN_DB = 10;

/**
 * True when `cnDb` is at or above the FM threshold, that is where the linear S/N relation of {@link fdmFmSnrDb} applies.
 * `thresholdExtensionDb` (default 0, a conventional demodulator) lowers the threshold; the handbook quotes about 3 dB.
 */
export function fmAboveThreshold(params: { cnDb: number; thresholdExtensionDb?: number }): boolean {
  requireFinite('cnDb', params.cnDb);
  const ext = params.thresholdExtensionDb ?? 0;
  requireFinite('thresholdExtensionDb', ext);
  return params.cnDb >= FM_CONVENTIONAL_THRESHOLD_CN_DB - ext;
}

/** Carson's rule bandwidth 2 (peak deviation + highest modulating frequency), Hz (Handbook eq. (8), f2 the top baseband frequency). */
export function carsonBandwidthHz(params: { peakDeviationHz: number; maxModulatingFrequencyHz: number }): number {
  requirePositive('peakDeviationHz', params.peakDeviationHz, 'Hz');
  requirePositive('maxModulatingFrequencyHz', params.maxModulatingFrequencyHz, 'Hz');
  return 2 * (params.peakDeviationHz + params.maxModulatingFrequencyHz);
}

/**
 * Loading factor l of a multiplex of `channels` telephone channels, an amplitude ratio of the multichannel r.m.s. to the test tone
 * (Handbook eqs. (6) and (7)): 10^((-15 + 10 log10 n) / 20) for n >= 240, 10^((-1 + 4 log10 n) / 20) for n < 240. The handbook
 * states no lower limit of n; the formulas are the telephony loading rule and are meaningful for the large multiplexes they were written for.
 * The two expressions differ by 3 percent at n = 240 (a step inherited from the source).
 */
export function fdmFmLoadingFactor(params: { channels: number }): number {
  requirePositive('channels', params.channels, '');
  if (!Number.isInteger(params.channels)) throw new RftkDomainError(`channels = ${params.channels} must be an integer`);
  const n = params.channels;
  const exponentDb = n >= 240 ? -15 + 10 * Math.log10(n) : -1 + 4 * Math.log10(n);
  return 10 ** (exponentDb / 20);
}

/** Multichannel peak frequency deviation (Hz), eq. (5): test-tone r.m.s. deviation x peak-to-r.m.s. factor x loading factor. */
export function fdmFmPeakDeviationHz(params: { testToneRmsDeviationHz: number; peakToRmsDb: number; channels: number }): number {
  requirePositive('testToneRmsDeviationHz', params.testToneRmsDeviationHz, 'Hz');
  requireFinite('peakToRmsDb', params.peakToRmsDb);
  return params.testToneRmsDeviationHz * 10 ** (params.peakToRmsDb / 20) * fdmFmLoadingFactor({ channels: params.channels });
}

/**
 * Test-tone to weighted-noise ratio S/N (dB) in the baseband channel [channelLowerHz, channelUpperHz] of an FDM-FM carrier (Handbook eq. (1)):
 * S/N = C/N + 10 log10(3 ftt^2 BRF / (f2^3 - f1^3)) + P + W. This is eq. (2) exactly (the channel mid-frequency form), and eq. (3) when
 * the channel is narrow against its mid-frequency. Valid above the FM threshold ({@link fmAboveThreshold}).
 * `preEmphasisDb` (P) and `weightingDb` (W) are the improvement and psophometric weighting in dB, 0 if omitted.
 */
export function fdmFmSnrDb(params: {
  cnDb: number;
  rfBandwidthHz: number;
  testToneRmsDeviationHz: number;
  channelLowerHz: number;
  channelUpperHz: number;
  preEmphasisDb?: number;
  weightingDb?: number;
}): number {
  requireFinite('cnDb', params.cnDb);
  requirePositive('rfBandwidthHz', params.rfBandwidthHz, 'Hz');
  requirePositive('testToneRmsDeviationHz', params.testToneRmsDeviationHz, 'Hz');
  requirePositive('channelLowerHz', params.channelLowerHz, 'Hz');
  requirePositive('channelUpperHz', params.channelUpperHz, 'Hz');
  if (!(params.channelUpperHz > params.channelLowerHz)) {
    throw new RftkDomainError('channelUpperHz must exceed channelLowerHz');
  }
  const p = params.preEmphasisDb ?? 0;
  const w = params.weightingDb ?? 0;
  requireFinite('preEmphasisDb', p);
  requireFinite('weightingDb', w);
  const f1 = params.channelLowerHz;
  const f2 = params.channelUpperHz;
  const cube = (f2 - f1) * (f2 * f2 + f2 * f1 + f1 * f1);
  return params.cnDb + 10 * Math.log10((3 * params.testToneRmsDeviationHz ** 2 * params.rfBandwidthHz) / cube) + p + w;
}

/**
 * Improvement of a single-tone FM demodulator above threshold, 10 log10(3 beta^2 (beta + 1)) dB, beta = peak deviation / tone frequency.
 * It is eq. (1) of Handbook section 4.1.1.1 with the noise band 0 .. f_m (f1 = 0, f2 = f_m, so f2^3 - f1^3 = f_m^3),
 * the tone r.m.s. deviation f_tt = beta f_m / sqrt 2 (a sinusoid), and the RF bandwidth of Carson's rule
 * B_RF = 2 (beta + 1) f_m (eq. (4) with the peak deviation beta f_m): s/n = (c/n) 3 beta^2 (beta + 1). Valid above the FM threshold
 * ({@link fmAboveThreshold}), with C/N in the Carson bandwidth, no pre-emphasis or weighting. Derivation:
 * docs/validation/derivations.md#fm-single-tone-improvement.
 */
export function fmSingleToneImprovementDb(params: { modulationIndex: number }): number {
  requirePositive('modulationIndex', params.modulationIndex, '');
  const b = params.modulationIndex;
  return 10 * Math.log10(3 * b * b * (b + 1));
}

/**
 * Output S/N of a single-tone FM link, dB: C/N (in the Carson bandwidth) + {@link fmSingleToneImprovementDb} + P + W, with
 * `preEmphasisDb` (P) and `weightingDb` (W) as in {@link fdmFmSnrDb} (0 if omitted). Valid above the FM threshold.
 */
export function fmSingleToneSnrDb(params: { cnDb: number; modulationIndex: number; preEmphasisDb?: number; weightingDb?: number }): number {
  requireFinite('cnDb', params.cnDb);
  const p = params.preEmphasisDb ?? 0;
  const w = params.weightingDb ?? 0;
  requireFinite('preEmphasisDb', p);
  requireFinite('weightingDb', w);
  return params.cnDb + fmSingleToneImprovementDb({ modulationIndex: params.modulationIndex }) + p + w;
}
