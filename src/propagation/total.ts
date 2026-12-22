/**
 * Total tropospheric attenuation, ITU-R P.618-14 section 2.5, equations 65-68.
 *
 * The combination takes the component attenuations for one exceedance probability p as inputs:
 * A_R(p) rain (section 2.2.1.1), A_C(p) cloud (P.840), A_G(p) gas (P.676), A_S(p) scintillation (section 2.4.1).
 * Maps and climatological statistics stay the caller's: this function only combines numbers.
 */
import { requireNonNegative, requireRange } from '../core/validate';

/** Exceedance-probability domain of the section 2.5 combination, percent (0.001 % to 50 %). */
export const P618_TOTAL_PERCENT_RANGE = [0.001, 50] as const;

/** Largest p, percent, for which the rain term is included (eq 65); above it eq 66 applies. */
export const P618_TOTAL_RAIN_MAX_PERCENT = 5;

export interface TotalAttenuationP618Input {
  /** Exceedance probability p of the combined attenuation, percent (0.001 to 50). */
  percent: number;
  /** Rain attenuation A_R(p), dB (P.618-14 eq 8). Not used for p > 5 %, where the method defines no rain term. */
  rainDb: number;
  /**
   * Cloud attenuation, dB. For p < 5 % pass A_C(5 %) (eq 67); for 5 % <= p pass A_C(p).
   */
  cloudDb: number;
  /**
   * Gas attenuation, dB. For p < 5 % pass A_G(5 %) (eq 68); for 5 % <= p pass A_G(p), or the mean gaseous
   * attenuation when no local data exist for that percentage.
   */
  gasDb: number;
  /** Scintillation attenuation A_S(p), dB (P.618-14 eq 49). */
  scintillationDb: number;
}

/**
 * Total attenuation A_T(p), dB, exceeded for p percent of an average year.
 * 0.001 % <= p <= 5 %: A_T = A_G + sqrt((A_R + A_C)^2 + A_S^2)   (eq 65)
 * 5 % < p <= 50 %:     A_T = A_G + sqrt(A_C^2 + A_S^2)            (eq 66)
 * Throws RftkDomainError outside 0.001-50 % or for a negative component; never clamps.
 */
export function totalAttenuationP618(input: TotalAttenuationP618Input): number {
  const { percent: p } = input;
  requireRange('percent', p, ...P618_TOTAL_PERCENT_RANGE, '%');
  requireNonNegative('rainDb', input.rainDb, 'dB');
  requireNonNegative('cloudDb', input.cloudDb, 'dB');
  requireNonNegative('gasDb', input.gasDb, 'dB');
  requireNonNegative('scintillationDb', input.scintillationDb, 'dB');
  const rain = p <= P618_TOTAL_RAIN_MAX_PERCENT ? input.rainDb : 0;
  return input.gasDb + Math.hypot(rain + input.cloudDb, input.scintillationDb);
}
