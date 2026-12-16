/**
 * Cascaded third-order intercept point of several stages, in two named models.
 * Source: Agilent Technologies, R. VanDyke, "Practical Intercept Measurements and Cascaded Intermod Equations" (2007),
 * page 2, "Cascaded Intermod Equations": the coherent equation (intermods in phase, a worst case) is a linear
 * reciprocal sum of stage input intercepts referred to the cascade input, and the non-coherent equation (intermods out
 * of phase) is a reciprocal root-sum-square of the same terms.
 *
 * Both are approximations: the true result depends on the phase of the distortion products, which the stage intercept
 * points do not carry. The caller chooses the model. Assumptions printed with the equations: matched stages, no
 * frequency dependence, gain independent of level, no reverse intermods, two-port lineup.
 */
import { RftkDomainError, requireFinite } from '../core/validate';

export interface InterceptStage {
  /** Linear (small-signal) power gain of the stage, dB; a passive loss is negative. */
  gainDb: number;
  /** Input third-order intercept point of the stage alone (ITOI in the source), dBm. */
  iip3Dbm: number;
}

export interface CascadeIntercept {
  /** Total small-signal gain of the cascade, dB. */
  gainDb: number;
  /** Input third-order intercept point of the cascade, dBm. */
  iip3Dbm: number;
  /** Output third-order intercept point of the cascade, dBm (input intercept plus total gain). */
  oip3Dbm: number;
}

/**
 * Sum over stages of (G_1 ... G_(i-1) / IIP3_i)^p with powers in mW: p = 1 (coherent) or 2 (incoherent). The cascade
 * input intercept is then sum^(-1/p).
 */
function cascade(stages: readonly InterceptStage[], p: 1 | 2): CascadeIntercept {
  if (stages.length === 0) throw new RftkDomainError('cascade needs at least one stage');
  for (const s of stages) {
    requireFinite('gainDb', s.gainDb);
    requireFinite('iip3Dbm', s.iip3Dbm);
  }
  let sum = 0;
  let gainBefore = 1;
  for (const s of stages) {
    // 1 / (ITOI_i / (G_1 ... G_(i-1))), mW^-1
    sum += (gainBefore / 10 ** (s.iip3Dbm / 10)) ** p;
    gainBefore *= 10 ** (s.gainDb / 10);
  }
  const iip3Dbm = (-10 / p) * Math.log10(sum);
  const gainDb = 10 * Math.log10(gainBefore);
  return { gainDb, iip3Dbm, oip3Dbm: iip3Dbm + gainDb };
}

/**
 * Coherent cascade intercept (worst case, intermods in phase): 1/ITOI = 1/ITOI_1 + 1/(ITOI_2/G_1) + ... +
 * 1/(ITOI_n/(G_1 G_2 ... G_(n-1))), powers in mW, gains linear (Agilent, VanDyke 2007, p. 2). Stages are listed from the
 * input. Gives the lowest intercept of the two models.
 */
export function cascadeThirdOrderInterceptCoherent(stages: readonly InterceptStage[]): CascadeIntercept {
  return cascade(stages, 1);
}

/**
 * Incoherent cascade intercept (intermods out of phase): 1/ITOI^2 = 1/ITOI_1^2 + 1/(ITOI_2/G_1)^2 + ... +
 * 1/(ITOI_n/(G_1 G_2 ... G_(n-1)))^2, powers in mW, gains linear (Agilent, VanDyke 2007, p. 2). Stages are listed from
 * the input. Always at or above the coherent result.
 */
export function cascadeThirdOrderInterceptIncoherent(stages: readonly InterceptStage[]): CascadeIntercept {
  return cascade(stages, 2);
}
