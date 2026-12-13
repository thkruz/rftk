/**
 * Thermal noise, noise figure, cascades and link-budget ratios.
 * All temperatures in K, bandwidths in Hz (equivalent noise bandwidth, stated by the caller), powers in dBW
 * unless the name says dBm. Reference plane: the caller states it; every quantity in one budget must refer to
 * the same plane (normally the LNA input).
 */
import { BOLTZMANN_J_PER_K, REFERENCE_TEMPERATURE_K } from '../core/constants';
import { RftkDomainError, requireFinite, requireNonNegative, requirePositive } from '../core/validate';

/** Boltzmann constant in dBW/(K Hz): 10 log10(k) = -228.5991... */
export const BOLTZMANN_DBW_PER_K_HZ = 10 * Math.log10(BOLTZMANN_J_PER_K);

/** Thermal noise power kTB, W. */
export function thermalNoisePowerW(params: { temperatureK: number; bandwidthHz: number }): number {
  requireNonNegative('temperatureK', params.temperatureK, 'K');
  requireNonNegative('bandwidthHz', params.bandwidthHz, 'Hz');
  return BOLTZMANN_J_PER_K * params.temperatureK * params.bandwidthHz;
}

/** Noise power spectral density kT, dBW/Hz. */
export function noiseDensityDbwPerHz(temperatureK: number): number {
  requirePositive('temperatureK', temperatureK, 'K');
  return BOLTZMANN_DBW_PER_K_HZ + 10 * Math.log10(temperatureK);
}

/** Noise figure (dB) to equivalent input noise temperature: Te = T0 (F - 1), T0 = 290 K. */
export function noiseFigureDbToTemperatureK(noiseFigureDb: number): number {
  requireNonNegative('noiseFigureDb', noiseFigureDb, 'dB');
  return REFERENCE_TEMPERATURE_K * (10 ** (noiseFigureDb / 10) - 1);
}
export function noiseTemperatureKToNoiseFigureDb(temperatureK: number): number {
  requireNonNegative('temperatureK', temperatureK, 'K');
  return 10 * Math.log10(1 + temperatureK / REFERENCE_TEMPERATURE_K);
}

/**
 * Noise temperature of a matched passive attenuator at physical temperature Tp, referred to its INPUT:
 * Te = (L - 1) Tp, L linear loss. Its available gain is 1/L.
 */
export function passiveLossNoiseTemperatureK(params: { lossDb: number; physicalTemperatureK: number }): number {
  requireNonNegative('lossDb', params.lossDb, 'dB');
  requireNonNegative('physicalTemperatureK', params.physicalTemperatureK, 'K');
  return (10 ** (params.lossDb / 10) - 1) * params.physicalTemperatureK;
}

export interface CascadeStage {
  /** Available gain, dB (a passive loss is a negative gain). */
  gainDb: number;
  /** Equivalent input noise temperature, K. */
  noiseTemperatureK: number;
}

/**
 * Friis cascade: Te = T1 + T2/G1 + T3/(G1 G2) + ..., referred to the input of the first stage.
 * Stage order matters; stages are listed from the input. Returns total gain (dB) and Te (K).
 */
export function cascadeNoise(stages: readonly CascadeStage[]): { gainDb: number; noiseTemperatureK: number } {
  if (stages.length === 0) throw new RftkDomainError('cascade needs at least one stage');
  let g = 1;
  let te = 0;
  for (const s of stages) {
    requireFinite('gainDb', s.gainDb);
    requireNonNegative('noiseTemperatureK', s.noiseTemperatureK, 'K');
    te += s.noiseTemperatureK / g;
    g *= 10 ** (s.gainDb / 10);
  }
  return { gainDb: 10 * Math.log10(g), noiseTemperatureK: te };
}

/** System noise temperature at a reference plane: antenna temperature (at that plane) plus receiver Te. */
export function systemNoiseTemperatureK(params: { antennaTemperatureK: number; receiverTemperatureK: number }): number {
  requireNonNegative('antennaTemperatureK', params.antennaTemperatureK, 'K');
  requireNonNegative('receiverTemperatureK', params.receiverTemperatureK, 'K');
  return params.antennaTemperatureK + params.receiverTemperatureK;
}

/**
 * Antenna noise temperature after an attenuating medium (rain, gas) of loss A at mean physical temperature Tm:
 * T = Tbackground / A + Tm (1 - 1/A). Radiative transfer for a uniform absorbing slab (P.618 section 3.2 form).
 */
export function skyNoiseTemperatureK(params: {
  attenuationDb: number;
  mediumTemperatureK: number;
  backgroundTemperatureK: number;
}): number {
  requireNonNegative('attenuationDb', params.attenuationDb, 'dB');
  requireNonNegative('mediumTemperatureK', params.mediumTemperatureK, 'K');
  requireNonNegative('backgroundTemperatureK', params.backgroundTemperatureK, 'K');
  const t = 10 ** (-params.attenuationDb / 10);
  return params.backgroundTemperatureK * t + params.mediumTemperatureK * (1 - t);
}

/** Figure of merit G/T, dB/K, with gain and temperature at the same plane. */
export function gOverTDbPerK(params: { gainDbi: number; systemTemperatureK: number }): number {
  requireFinite('gainDbi', params.gainDbi);
  requirePositive('systemTemperatureK', params.systemTemperatureK, 'K');
  return params.gainDbi - 10 * Math.log10(params.systemTemperatureK);
}

/** C/N0 (dB-Hz) = C (dBW) - 10 log10(k Tsys). */
export function carrierToNoiseDensityDbHz(params: { carrierDbw: number; systemTemperatureK: number }): number {
  requireFinite('carrierDbw', params.carrierDbw);
  return params.carrierDbw - noiseDensityDbwPerHz(params.systemTemperatureK);
}

/** C/N (dB) = C/N0 - 10 log10(B), B the equivalent noise bandwidth in Hz. */
export function carrierToNoiseDb(params: { cn0DbHz: number; noiseBandwidthHz: number }): number {
  requireFinite('cn0DbHz', params.cn0DbHz);
  requirePositive('noiseBandwidthHz', params.noiseBandwidthHz, 'Hz');
  return params.cn0DbHz - 10 * Math.log10(params.noiseBandwidthHz);
}

/** Eb/N0 (dB) = C/N0 - 10 log10(Rb), Rb the information bit rate in bit/s. */
export function ebN0Db(params: { cn0DbHz: number; bitRateBps: number }): number {
  requireFinite('cn0DbHz', params.cn0DbHz);
  requirePositive('bitRateBps', params.bitRateBps, 'bit/s');
  return params.cn0DbHz - 10 * Math.log10(params.bitRateBps);
}

/** Combine independent noise/interference ratios (all C/X in dB) into total C/(N+I) in dB: 1/total = sum 1/each. */
export function combineCarrierToNoiseDb(ratiosDb: readonly number[]): number {
  if (ratiosDb.length === 0) throw new RftkDomainError('need at least one ratio');
  let inv = 0;
  for (const r of ratiosDb) {
    if (Number.isNaN(r)) throw new RftkDomainError('ratio is NaN');
    inv += 10 ** (-r / 10);
  }
  return -10 * Math.log10(inv);
}
