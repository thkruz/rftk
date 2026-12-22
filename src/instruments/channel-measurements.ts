/**
 * Channel measurements on a spectrum-analyzer trace: occupied bandwidth, adjacent-channel power ratio, and the
 * correction between a reading and the signal when internal or input noise adds to it.
 *
 * Definitions. Occupied bandwidth: the width of the band that leaves a stated fraction of the total mean power outside it,
 * half below and half above (the usual definition leaves 1 %, a 99 % bandwidth; the ITU-R definition, Radio Regulations No.
 * 1.153, is reproduced in Recommendation ITU-R SM.328-12; see {@link xDbBandwidthHz} for its x dB bandwidth, section 1.8,
 * and docs/validation/derivations.md#channel-measurements for the trace model).
 * Adjacent-channel power ratio (ACPR): the power in an adjacent channel divided by the power in the main channel
 * (Keysight AN 150 chapter 6, "Adjacent channel power", relative difference between main and adjacent channel power).
 * Noise addition: independent noise and signal powers add linearly, so a signal at the noise level reads 3.01 dB high
 * (AN 150 chapter 5: input and internal noise add to raise the displayed noise by 3 dB).
 *
 * Trace model. A trace is a list of bin readings at a fixed spacing. As in {@link channelPowerDbm}, each reading is the
 * power in one noise bandwidth, so it is proportional to the power density at the bin; the power of a band is the sum of its
 * bins. For occupied bandwidth the density is taken as uniform within a bin of width `binSpacingHz`, so the cumulative power
 * is piecewise linear in frequency. Readings must be true power readings: log-detected noise bias is not corrected.
 */

import { powerDifferenceDb, powerSumDb } from '../core/log-sum';
import { RftkDomainError, requireFinite, requirePositive } from '../core/validate';
import { channelPowerDbm } from './spectrum-analyzer';

/**
 * Occupied bandwidth (Hz) of a trace: the width between the frequencies below and above which each (100 - percent) / 2
 * per cent of the total power lies. Edges are interpolated linearly inside a bin (uniform power in the cell). The
 * result is at most the span of the trace, `binPowersDbm.length x binSpacingHz`. `percent` is strictly between 0 and 100
 * (99 for the usual definition). A trace with no power throws.
 */
export function traceOccupiedBandwidthHz(params: { binPowersDbm: readonly number[]; binSpacingHz: number; percent: number }): number {
  const { binPowersDbm, binSpacingHz, percent } = params;
  requirePositive('binSpacingHz', binSpacingHz, 'Hz');
  requireFinite('percent', percent);
  if (!(percent > 0 && percent < 100)) throw new RftkDomainError(`percent = ${percent} must be between 0 and 100`);
  if (binPowersDbm.length === 0) throw new RftkDomainError('binPowersDbm must not be empty');
  const lin = binPowersDbm.map((p) => {
    requireFinite('binPowersDbm[]', p);
    return 10 ** (p / 10);
  });
  const total = lin.reduce((a, b) => a + b, 0);
  const tail = ((100 - percent) / 200) * total;
  const edge = (target: number): number => {
    // Frequency (in bin widths from the first bin's lower edge) at which cumulative power reaches target.
    let cumulative = 0;
    for (let i = 0; i < lin.length; i++) {
      const w = lin[i] as number;
      if (cumulative + w >= target && w > 0) return i + (target - cumulative) / w;
      cumulative += w;
    }
    return lin.length;
  };
  return (edge(total - tail) - edge(tail)) * binSpacingHz;
}

/** One channel: centre frequency and width, Hz. The band is [centre - width / 2, centre + width / 2). */
export interface ChannelBand {
  centreHz: number;
  bandwidthHz: number;
}

function channelBinPowers(bins: readonly number[], firstBinHz: number, spacingHz: number, band: ChannelBand): number[] {
  requireFinite('centreHz', band.centreHz);
  requirePositive('bandwidthHz', band.bandwidthHz, 'Hz');
  const lo = band.centreHz - band.bandwidthHz / 2;
  const hi = band.centreHz + band.bandwidthHz / 2;
  const out: number[] = [];
  for (let i = 0; i < bins.length; i++) {
    const f = firstBinHz + i * spacingHz;
    if (f >= lo && f < hi) out.push(bins[i] as number);
  }
  if (out.length === 0) throw new RftkDomainError(`no trace bin lies in the band ${lo} to ${hi} Hz`);
  return out;
}

/**
 * Adjacent-channel power ratio, dB: power in `adjacentChannel` minus power in `mainChannel`, each integrated from the
 * bins whose centre lies in the channel band ({@link channelPowerDbm}, so `noiseBandwidthHz` is the RBW noise bandwidth).
 * Negative when the adjacent channel is weaker. Bin `i` is centred at `firstBinHz + i binSpacingHz`; a channel that
 * contains no bin throws.
 */
export function adjacentChannelPowerRatioDb(params: {
  binPowersDbm: readonly number[];
  firstBinHz: number;
  binSpacingHz: number;
  noiseBandwidthHz: number;
  mainChannel: ChannelBand;
  adjacentChannel: ChannelBand;
}): number {
  requireFinite('firstBinHz', params.firstBinHz);
  requirePositive('binSpacingHz', params.binSpacingHz, 'Hz');
  const { binSpacingHz, noiseBandwidthHz } = params;
  const power = (band: ChannelBand): number =>
    channelPowerDbm({
      binPowersDbm: channelBinPowers(params.binPowersDbm, params.firstBinHz, binSpacingHz, band),
      binSpacingHz,
      noiseBandwidthHz,
    });
  return power(params.adjacentChannel) - power(params.mainChannel);
}

/** Reading (dBm) of a signal with independent noise power added: 10 log10(10^(S/10) + 10^(N/10)). */
export function signalPlusNoiseReadingDbm(params: { signalDbm: number; noiseDbm: number }): number {
  requireFinite('signalDbm', params.signalDbm);
  requireFinite('noiseDbm', params.noiseDbm);
  return powerSumDb([params.signalDbm, params.noiseDbm]);
}

/**
 * Signal power (dBm) recovered from a reading that includes noise: 10 log10(10^(R/10) - 10^(N/10)). Inverse of
 * {@link signalPlusNoiseReadingDbm}. The reading must exceed the noise, otherwise nothing of the signal can be
 * separated and the call throws.
 */
export function signalPowerFromReadingDbm(params: { readingDbm: number; noiseDbm: number }): number {
  requireFinite('readingDbm', params.readingDbm);
  requireFinite('noiseDbm', params.noiseDbm);
  if (!(params.readingDbm > params.noiseDbm)) {
    throw new RftkDomainError(`readingDbm = ${params.readingDbm} must exceed noiseDbm = ${params.noiseDbm}`);
  }
  return powerDifferenceDb(params.readingDbm, params.noiseDbm);
}

/**
 * x dB bandwidth (ITU-R SM.328-12 section 1.8) of a trace: the width of the band such that beyond its lower and upper
 * limits every component is at least x dB below the 0 dB reference level. On a trace of cells of width `binSpacingHz`
 * (uniform power density in a cell, as for {@link traceOccupiedBandwidthHz}) the band runs from the lower edge of the
 * lowest cell to the upper edge of the highest cell whose reading is above reference - x, so a spectrum with several
 * peaks is measured outermost to outermost and cells inside the band that fall below the threshold stay inside.
 *
 * The reference level is the caller's choice, as in SM.328-12: left out, it is the highest bin (x dBsd, the maximum power
 * density); pass the unmodulated carrier power for x dBc, or the maximum peak power for x dBpp. A cell exactly x dB
 * below the reference is outside (the band is bounded by components "at least x dB lower"). Readings must be power readings
 * in the same noise bandwidth; log-detector noise bias is not corrected. The result is a whole number of bins, so it is
 * within one bin spacing of the width of a smooth spectrum sampled at the cell centres.
 */
export function xDbBandwidthHz(params: {
  binPowersDbm: readonly number[];
  binSpacingHz: number;
  xDb: number;
  referenceDbm?: number | undefined;
}): number {
  const { binPowersDbm, binSpacingHz, xDb } = params;
  requirePositive('binSpacingHz', binSpacingHz, 'Hz');
  requirePositive('xDb', xDb, 'dB');
  if (binPowersDbm.length === 0) throw new RftkDomainError('binPowersDbm must not be empty');
  let peak = Number.NEGATIVE_INFINITY;
  for (const p of binPowersDbm) {
    requireFinite('binPowersDbm[]', p);
    if (p > peak) peak = p;
  }
  const reference = params.referenceDbm ?? peak;
  requireFinite('referenceDbm', reference);
  const threshold = reference - xDb;
  let first = -1;
  let last = -1;
  for (const [i, p] of binPowersDbm.entries()) {
    if (p > threshold) {
      if (first < 0) first = i;
      last = i;
    }
  }
  if (first < 0) throw new RftkDomainError(`no bin is above the threshold ${threshold} dBm (reference ${reference} dBm, x = ${xDb} dB)`);
  return (last - first + 1) * binSpacingHz;
}
