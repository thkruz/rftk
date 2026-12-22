/**
 * Thermal noise, noise figure, cascades and link-budget ratios.
 * All temperatures in K, bandwidths in Hz (equivalent noise bandwidth, stated by the caller), powers in dBW
 * unless the name says dBm. Reference plane: the caller states it; every quantity in one budget must refer to
 * the same plane (normally the LNA input).
 */
import { BOLTZMANN_J_PER_K, REFERENCE_TEMPERATURE_K } from '../core/constants';
import { powerSumDb } from '../core/log-sum';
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
  return REFERENCE_TEMPERATURE_K * Math.expm1((noiseFigureDb * Math.LN10) / 10);
}
export function noiseTemperatureKToNoiseFigureDb(temperatureK: number): number {
  requireNonNegative('temperatureK', temperatureK, 'K');
  return (10 * Math.log1p(temperatureK / REFERENCE_TEMPERATURE_K)) / Math.LN10;
}

/**
 * Noise temperature of a matched passive attenuator at physical temperature Tp, referred to its INPUT:
 * Te = (L - 1) Tp, L linear loss. Its available gain is 1/L.
 */
export function passiveLossNoiseTemperatureK(params: { lossDb: number; physicalTemperatureK: number }): number {
  requireNonNegative('lossDb', params.lossDb, 'dB');
  requireNonNegative('physicalTemperatureK', params.physicalTemperatureK, 'K');
  return Math.expm1((params.lossDb * Math.LN10) / 10) * params.physicalTemperatureK;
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
  const x = (params.attenuationDb * Math.LN10) / 10;
  // 1 - 1/A = -expm1(-x) keeps full precision for tiny attenuations.
  return params.backgroundTemperatureK * Math.exp(-x) + params.mediumTemperatureK * -Math.expm1(-x);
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
  for (const r of ratiosDb) if (Number.isNaN(r)) throw new RftkDomainError('ratio is NaN');
  return -powerSumDb(ratiosDb.map((r) => -r)); // extremum-referenced: -10 log10(sum 10^(-r/10))
}

export interface NoiseFigureStage {
  /** Available gain, dB (a passive loss is a negative gain). */
  gainDb: number;
  /** Noise figure of the stage, dB (>= 0), referred to T0 = 290 K at the source of that stage. */
  noiseFigureDb: number;
}

/**
 * Friis cascade of noise factors: F = F1 + (F2 - 1)/G1 + (F3 - 1)/(G1 G2) + ..., F = 10^(NF/10), G available gain.
 * Stages are listed from the input. Returns the total available gain (dB) and total noise figure (dB). Each stage
 * noise figure is defined at the standard source temperature T0 = 290 K (IEEE definition), so the result is the
 * standard noise figure of the cascade, which is not the same as the operating noise figure when the real source
 * is not at 290 K. A matched passive attenuator at T0 has noise figure equal to its loss (gainDb = -L, noiseFigureDb = L).
 * Source: M. Steer, Microwave and RF Design IV: Modules, section 4.3, "Noise in a Cascaded System" (Friis's formula).
 */
export function cascadeNoiseFigureDb(stages: readonly NoiseFigureStage[]): { gainDb: number; noiseFigureDb: number } {
  if (stages.length === 0) throw new RftkDomainError('cascade needs at least one stage');
  let g = 1;
  let excess = 0; // F - 1, kept apart so a tiny noise figure does not lose digits to the subtraction
  for (const [i, s] of stages.entries()) {
    requireFinite('gainDb', s.gainDb);
    requireNonNegative('noiseFigureDb', s.noiseFigureDb, 'dB');
    const fiMinus1 = Math.expm1((s.noiseFigureDb * Math.LN10) / 10);
    excess += i === 0 ? fiMinus1 : fiMinus1 / g;
    g *= 10 ** (s.gainDb / 10);
  }
  return { gainDb: 10 * Math.log10(g), noiseFigureDb: (10 * Math.log1p(excess)) / Math.LN10 };
}

/**
 * Noise rise, dB: the increase of the total noise power in a fixed bandwidth when a noise source of equivalent
 * temperature `addedTemperatureK` is added to a baseline system temperature `baseTemperatureK`:
 * r = 10 log10((Tbase + Tadd)/Tbase) = 10 log10(1 + Tadd/Tbase). Noise powers are k T B with the same B, so the
 * ratio of powers is the ratio of temperatures (ITU-R P.372 section 1.2.1 eq. (2)). Throws for Tbase <= 0 or Tadd < 0.
 */
export function noiseRiseDb(params: { baseTemperatureK: number; addedTemperatureK: number }): number {
  requirePositive('baseTemperatureK', params.baseTemperatureK, 'K');
  requireNonNegative('addedTemperatureK', params.addedTemperatureK, 'K');
  return (10 * Math.log1p(params.addedTemperatureK / params.baseTemperatureK)) / Math.LN10;
}

/** Inverse of {@link noiseRiseDb}: the added equivalent noise temperature, K, that raises the noise by `riseDb`: Tbase (10^(r/10) - 1). */
export function addedNoiseTemperatureForRiseK(params: { baseTemperatureK: number; riseDb: number }): number {
  requirePositive('baseTemperatureK', params.baseTemperatureK, 'K');
  requireNonNegative('riseDb', params.riseDb, 'dB');
  return params.baseTemperatureK * Math.expm1((params.riseDb * Math.LN10) / 10);
}

/**
 * The series term N (all C/X in dB) that, combined with a known term, gives a total: 1/total = 1/known + 1/N, so
 * N = -10 log10(10^(-total/10) - 10^(-known/10)). Inverse of {@link combineCarrierToNoiseDb} for two terms. Equal total
 * and known give +Infinity (the other term is noise-free). Throws when total is above known: no non-negative noise
 * ratio can raise the combined C/N above one of its parts.
 */
export function impliedSeriesCarrierToNoiseDb(params: { totalDb: number; knownDb: number }): number {
  requireFinite('totalDb', params.totalDb);
  requireFinite('knownDb', params.knownDb);
  if (params.totalDb > params.knownDb) {
    throw new RftkDomainError(`totalDb ${params.totalDb} exceeds knownDb ${params.knownDb}: a series term cannot raise C/N`);
  }
  if (params.totalDb === params.knownDb) return Number.POSITIVE_INFINITY;
  // Extremum-referenced so a 100 dB gap does not lose the small difference: factor out 10^(-total/10).
  const residual = -Math.expm1(((params.totalDb - params.knownDb) * Math.LN10) / 10);
  return params.totalDb - 10 * Math.log10(residual);
}
