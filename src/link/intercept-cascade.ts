/**
 * Cascaded third-order intercept point (IP3) of several stages, in two named models.
 * Source: M. Steer, Microwave and RF Design IV: Modules, section 7.2 "Nonlinear Distortion of a Cascaded System",
 * subsections "Organized Cascade Intercept Method" (eqs. 7.2.10 to 7.2.13) and "Unorganized Cascade Intercept Method"
 * (eqs. 7.2.14 to 7.2.16).
 *
 * Both are approximations of the combined third-order distortion of the stages (the book calls the first a good estimate
 * and says it is often far too conservative). Neither is exact: the true result depends on the phase of the distortion
 * products, which the stage intercept points do not carry. The caller chooses the model.
 */
import { RftkDomainError, requireFinite } from '../core/validate';

export interface InterceptStage {
  /** Linear (small-signal) power gain of the stage, dB; a passive loss is negative. */
  gainDb: number;
  /** Output third-order intercept point of the stage alone, dBm. */
  oip3Dbm: number;
}

export interface CascadeIntercept {
  /** Total small-signal gain of the cascade, dB. */
  gainDb: number;
  /** Output third-order intercept point of the cascade, dBm. */
  oip3Dbm: number;
  /** Input third-order intercept point of the cascade, dBm (OIP3 minus total gain). */
  iip3Dbm: number;
}

/**
 * Sum over stages of w(g_after_i x oip3_i) where g_after_i is the linear gain of every stage after stage i, which refers
 * each stage's OIP3 to the cascade output (eq. 7.2.12 and 7.2.15). `exponent` is -1/2 (coherent) or -1 (incoherent).
 */
function cascade(stages: readonly InterceptStage[], exponent: number): CascadeIntercept {
  if (stages.length === 0) throw new RftkDomainError('cascade needs at least one stage');
  for (const s of stages) {
    requireFinite('gainDb', s.gainDb);
    requireFinite('oip3Dbm', s.oip3Dbm);
  }
  let sum = 0;
  let gainAfter = 1;
  for (let i = stages.length - 1; i >= 0; i--) {
    const s = stages[i] as InterceptStage;
    // OIP3 in mW, referred to the cascade output.
    sum += (gainAfter * 10 ** (s.oip3Dbm / 10)) ** exponent;
    gainAfter *= 10 ** (s.gainDb / 10);
  }
  const oip3Dbm = (10 / exponent) * Math.log10(sum);
  const gainDb = 10 * Math.log10(gainAfter);
  return { gainDb, oip3Dbm, iip3Dbm: oip3Dbm - gainDb };
}

/**
 * Coherent (worst-case, "organized") cascade intercept: the third-order products of the stages add in phase as voltages.
 * (OIP3_T)^(-1/2) = (G_m ... G_2 OIP3_1)^(-1/2) + ... + (G_m OIP3_(m-1))^(-1/2) + (OIP3_m)^(-1/2), powers in mW, gains
 * linear (Steer, Microwave and RF Design IV: Modules, section 7.2, eq. 7.2.12). Stages are listed from the input.
 * Gives the lowest intercept of the two models.
 */
export function cascadeThirdOrderInterceptCoherent(stages: readonly InterceptStage[]): CascadeIntercept {
  return cascade(stages, -0.5);
}

/**
 * Incoherent (random-phase, "unorganized") cascade intercept: the distortion contributions of the stages are combined
 * without regard to phase. (OIP3_T)^(-1) = (G_m ... G_2 OIP3_1)^(-1) + ... + (G_m OIP3_(m-1))^(-1) + (OIP3_m)^(-1), powers
 * in mW, gains linear (Steer, Microwave and RF Design IV: Modules, section 7.2, eq. 7.2.15). Stages are listed from the
 * input. Always at or above the coherent result.
 */
export function cascadeThirdOrderInterceptIncoherent(stages: readonly InterceptStage[]): CascadeIntercept {
  return cascade(stages, -1);
}
