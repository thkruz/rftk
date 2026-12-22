/**
 * Mixer frequency plan: down-conversion, image, spectral inversion, up-conversion, LO frequency error.
 * Frequencies in Hz. The ideal multiplier is assumed (products at |RF +/- LO| only; no harmonics or spurs).
 * Which sideband a real converter keeps is decided by its filters, not here: the caller names it.
 */
import { RftkDomainError, requireFinite, requirePositive } from '../core/validate';

export type MixerSideband = 'upper' | 'lower';

/** IF produced by a down-converting mixer, Hz: |RF - LO|. Either side of the LO gives a positive IF. */
export function downconvertIfFrequencyHz(params: { rfHz: number; loHz: number }): number {
  requirePositive('rfHz', params.rfHz, 'Hz');
  requirePositive('loHz', params.loHz, 'Hz');
  return Math.abs(params.rfHz - params.loHz);
}

/**
 * True when the down-conversion inverts the spectrum: LO above RF (high-side injection), so IF falls as RF
 * rises. Equal RF and LO give a 0 Hz IF and no inversion.
 */
export function downconvertInvertsSpectrum(params: { rfHz: number; loHz: number }): boolean {
  requirePositive('rfHz', params.rfHz, 'Hz');
  requirePositive('loHz', params.loHz, 'Hz');
  return params.loHz > params.rfHz;
}

/**
 * Image frequency of a down-converter, Hz: the RF on the other side of the LO that lands on the same IF,
 * 2 LO - RF. Throws when that is not above 0 Hz (RF >= 2 LO has no real image).
 */
export function imageFrequencyHz(params: { rfHz: number; loHz: number }): number {
  requirePositive('rfHz', params.rfHz, 'Hz');
  requirePositive('loHz', params.loHz, 'Hz');
  const image = 2 * params.loHz - params.rfHz;
  if (!(image > 0)) {
    throw new RftkDomainError(`image frequency 2*LO - RF = ${image} Hz is not above 0 Hz (rfHz >= 2*loHz)`);
  }
  return image;
}

/**
 * RF produced by mixing an IF with the LO, Hz: LO + IF (upper sideband, spectrum kept) or LO - IF (lower
 * sideband, spectrum inverted). The same relation gives the two RF frequencies that a down-converter maps to
 * one IF (wanted and image). The lower sideband needs LO > IF.
 */
export function mixerSidebandFrequencyHz(params: { ifHz: number; loHz: number; sideband: MixerSideband }): number {
  requirePositive('ifHz', params.ifHz, 'Hz');
  requirePositive('loHz', params.loHz, 'Hz');
  if (params.sideband === 'upper') return params.loHz + params.ifHz;
  if (params.sideband === 'lower') {
    if (!(params.loHz > params.ifHz)) {
      throw new RftkDomainError(`lower sideband LO - IF = ${params.loHz - params.ifHz} Hz is not above 0 Hz`);
    }
    return params.loHz - params.ifHz;
  }
  throw new RftkDomainError(`sideband must be 'upper' or 'lower', got ${String(params.sideband)}`);
}

/** Up-conversion inverts the spectrum only for the lower sideband (LO - IF). */
export function upconvertInvertsSpectrum(sideband: MixerSideband): boolean {
  if (sideband === 'upper') return false;
  if (sideband === 'lower') return true;
  throw new RftkDomainError(`sideband must be 'upper' or 'lower', got ${String(sideband)}`);
}

/** Absolute LO frequency error from a fractional error y (dimensionless, e.g. 1e-6 = 1 ppm): y * f_LO, Hz. */
export function loFrequencyErrorHz(params: { loHz: number; fractionalError: number }): number {
  requirePositive('loHz', params.loHz, 'Hz');
  requireFinite('fractionalError', params.fractionalError);
  return params.fractionalError * params.loHz;
}

/** The LO actually generated, Hz: nominal * (1 + y). */
export function effectiveLoFrequencyHz(params: { loHz: number; fractionalError: number }): number {
  return params.loHz + loFrequencyErrorHz(params);
}

/**
 * LO frequency that puts a wanted RF on a chosen IF, Hz: the inverse of {@link downconvertIfFrequencyHz} for the named
 * injection. Low-side injection has the LO below the RF (LO = RF - IF, spectrum kept); high-side injection has it above
 * (LO = RF + IF, spectrum inverted, see {@link downconvertInvertsSpectrum}). Low-side needs RF > IF. The same relation
 * gives the LO of an up-converter that must reach a wanted RF from an IF (LO = RF - IF for the upper sideband,
 * LO = RF + IF for the lower, see {@link mixerSidebandFrequencyHz}).
 */
export function loFrequencyForIfHz(params: { rfHz: number; ifHz: number; injection: 'low' | 'high' }): number {
  requirePositive('rfHz', params.rfHz, 'Hz');
  requirePositive('ifHz', params.ifHz, 'Hz');
  if (params.injection === 'high') return params.rfHz + params.ifHz;
  if (params.injection === 'low') {
    if (!(params.rfHz > params.ifHz)) {
      throw new RftkDomainError(`low-side LO = RF - IF = ${params.rfHz - params.ifHz} Hz is not above 0 Hz`);
    }
    return params.rfHz - params.ifHz;
  }
  throw new RftkDomainError(`injection must be 'low' or 'high', got ${String(params.injection)}`);
}
