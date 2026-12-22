/**
 * Transponder uplink budget from flux density, and multicarrier back-off bookkeeping.
 *
 * Source: ITU Handbook on Satellite Communications (Fixed-Satellite Service), 3rd ed. 2002, section 2.3.3 (eqs. (27), (28), (30):
 * (C/N0)u = (G/T)s (lambda^2 / 4 pi) (pfd)u / k, in dB: (C/N0)u = (G/T)s + 10 log(lambda^2 / 4 pi) + PFD + 228.6, the 228.6 being
 * -10 log k with k rounded) and section 2.3.4.5 (eqs. (36) to (39): the carrier's flux density or EIRP is the saturation
 * value less the back-off, less the share of the other carriers). The worked uplink of Annex AN2.1 (INTELSAT VI) is the published check.
 * The rftk functions use the exact Boltzmann constant; the handbook's 228.6 is the same to 0.001 dB.
 * Reference plane: PFD at the satellite receive antenna, G/T at the same plane; dB quantities are in the units named by the parameters.
 */
import { BOLTZMANN_J_PER_K, SPEED_OF_LIGHT_M_PER_S } from '../core/constants';
import { RftkDomainError, requireFinite, requireNonNegative, requirePositive } from '../core/validate';

/** Effective area of an isotropic antenna, 10 log10(lambda^2 / 4 pi), dB(m^2): -37.0 at 6 GHz, -44.4 at 14 GHz (Handbook 2.3.3). */
export function isotropicApertureAreaDbM2(params: { frequencyHz: number }): number {
  requirePositive('frequencyHz', params.frequencyHz, 'Hz');
  const lambda = SPEED_OF_LIGHT_M_PER_S / params.frequencyHz;
  return 10 * Math.log10((lambda * lambda) / (4 * Math.PI));
}

/**
 * Noise flux density referred to the receive-antenna plane, dBW/(m^2 Hz): N0 / A_iso G = k T / (A_iso G) -> 10 log k - 10 log(lambda^2/4 pi) - G/T.
 * The saturation or operating flux density above this by C/N0 gives the carrier-to-noise density.
 */
export function equivalentNoiseFluxDensityDbwM2Hz(params: { gOverTDbPerK: number; frequencyHz: number }): number {
  requireFinite('gOverTDbPerK', params.gOverTDbPerK);
  return 10 * Math.log10(BOLTZMANN_J_PER_K) - isotropicApertureAreaDbM2({ frequencyHz: params.frequencyHz }) - params.gOverTDbPerK;
}

/** Uplink C/N0, dB-Hz, from the flux density at the satellite: PFD (dBW/m^2) + (G/T) + 10 log(lambda^2/4 pi) - 10 log k (Handbook eq. (30)). */
export function uplinkCarrierToNoiseDensityFromPfdDbHz(params: { pfdDbwPerM2: number; gOverTDbPerK: number; frequencyHz: number }): number {
  requireFinite('pfdDbwPerM2', params.pfdDbwPerM2);
  return params.pfdDbwPerM2 - equivalentNoiseFluxDensityDbwM2Hz(params);
}

/**
 * Level of one of `carriers` equal carriers sharing a transponder, dB (flux density or EIRP): saturation level - 10 log10(n) - back-off
 * (Handbook eqs. (37) and (39)). The back-off is the caller's operating point.
 */
export function transponderEqualCarrierLevelDb(params: { saturationLevelDb: number; backoffDb: number; carriers: number }): number {
  requireFinite('saturationLevelDb', params.saturationLevelDb);
  requireNonNegative('backoffDb', params.backoffDb, 'dB');
  requirePositive('carriers', params.carriers, '');
  if (!Number.isInteger(params.carriers)) throw new RftkDomainError(`carriers = ${params.carriers} must be an integer`);
  return params.saturationLevelDb - 10 * Math.log10(params.carriers) - params.backoffDb;
}

/**
 * Level (dB) of one carrier of a transponder carrying others of given levels: the total available level (saturation less back-off) is
 * a linear power, and the carrier gets what the other carriers leave (Handbook eqs. (36) and (38)). With n - 1 other carriers equal
 * to this one the result is {@link transponderEqualCarrierLevelDb}. Throws when the others fill or exceed the total.
 */
export function transponderCarrierLevelDb(params: {
  saturationLevelDb: number;
  backoffDb: number;
  otherCarrierLevelsDb: readonly number[];
}): number {
  requireFinite('saturationLevelDb', params.saturationLevelDb);
  requireNonNegative('backoffDb', params.backoffDb, 'dB');
  const total = 10 ** ((params.saturationLevelDb - params.backoffDb) / 10);
  let others = 0;
  for (const l of params.otherCarrierLevelsDb) {
    requireFinite('otherCarrierLevelsDb[]', l);
    others += 10 ** (l / 10);
  }
  if (!(others < total)) throw new RftkDomainError('the other carriers use the whole transponder power');
  return 10 * Math.log10(total - others);
}
