/**
 * End-to-end budget of a transparent (bent-pipe) transponder link: EIRP, one-hop C/N0 and the combination of
 * uplink, intermodulation and downlink noise. C/N0 in dB-Hz, powers in dBW, losses in dB (positive = loss).
 */
import { BOLTZMANN_J_PER_K } from '../core/constants';
import { requireFinite, requireNonNegative, requirePositive } from '../core/validate';
import { combineCarrierToNoiseDb } from './noise';

/** EIRP (dBW) = transmitter power at the antenna port (dBW) - feed/circuit losses + antenna gain. */
export function eirpDbw(params: { txPowerDbw: number; antennaGainDbi: number; lossesDb?: number }): number {
  requireFinite('txPowerDbw', params.txPowerDbw);
  requireFinite('antennaGainDbi', params.antennaGainDbi);
  const losses = params.lossesDb ?? 0;
  requireNonNegative('lossesDb', losses, 'dB');
  return params.txPowerDbw + params.antennaGainDbi - losses;
}

/**
 * One-hop C/N0 (dB-Hz) = EIRP - path loss - other losses (rain, gas, scintillation, pointing, polarization) +
 * receiver G/T - 10 log10(k), k in J/K (10 log10(k) = -228.599 dBW/(K Hz)).
 */
export function linkCarrierToNoiseDensityDbHz(params: {
  eirpDbw: number;
  pathLossDb: number;
  otherLossesDb?: number;
  gOverTDbPerK: number;
}): number {
  requireFinite('eirpDbw', params.eirpDbw);
  requireNonNegative('pathLossDb', params.pathLossDb, 'dB');
  const other = params.otherLossesDb ?? 0;
  requireNonNegative('otherLossesDb', other, 'dB');
  requireFinite('gOverTDbPerK', params.gOverTDbPerK);
  return params.eirpDbw - params.pathLossDb - other + params.gOverTDbPerK - 10 * Math.log10(BOLTZMANN_J_PER_K);
}

/**
 * Carrier to intermodulation-noise density (dB-Hz) when the intermodulation products are spread as flat noise
 * over the transponder bandwidth: C/N0_IM = carrier EIRP - (total IM power - 10 log10 B).
 * Both powers are at the same plane (satellite output); the IM power is the total across `bandwidthHz`.
 */
export function intermodCarrierToNoiseDensityDbHz(params: {
  carrierEirpDbw: number;
  intermodEirpDbw: number;
  bandwidthHz: number;
}): number {
  requireFinite('carrierEirpDbw', params.carrierEirpDbw);
  requireFinite('intermodEirpDbw', params.intermodEirpDbw);
  requirePositive('bandwidthHz', params.bandwidthHz, 'Hz');
  return params.carrierEirpDbw - params.intermodEirpDbw + 10 * Math.log10(params.bandwidthHz);
}

/**
 * Total C/N0 (dB-Hz) of a transparent transponder link: noise densities of the independent contributions add,
 * 1/(C/N0)_total = 1/(C/N0)_up + 1/(C/N0)_im + 1/(C/N0)_down (all linear). The downlink C/N0 is the one that the
 * satellite's carrier power produces, so it already includes the transponder's output back-off. An absent
 * contribution is Infinity (or omitted).
 */
export function transparentTransponderCn0DbHz(params: {
  uplinkCn0DbHz: number;
  downlinkCn0DbHz: number;
  intermodCn0DbHz?: number;
}): number {
  const terms = [params.uplinkCn0DbHz, params.downlinkCn0DbHz];
  if (params.intermodCn0DbHz !== undefined) terms.push(params.intermodCn0DbHz);
  return combineCarrierToNoiseDb(terms);
}
