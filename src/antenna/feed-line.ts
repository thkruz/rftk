/**
 * Frequency-dependent loss of a feed line.
 * Model: Steer, Fundamentals of Microwave and RF Design, chapter 2 (transmission-line RLGC model, skin depth, loss tangent);
 * derivation in docs/validation/derivations.md, section "coax-attenuation".
 */
import { SPEED_OF_LIGHT_M_PER_S } from '../core/constants';
import { RftkDomainError, requireFinite, requireNonNegative, requirePositive } from '../core/validate';

/** Vacuum permeability, H/m, as 4 pi 1e-7 (the pre-2019 exact value; the 2019 SI value differs by 5e-10 relative). */
const MU_0 = 4 * Math.PI * 1e-7;
const NP_TO_DB = 20 / Math.LN10;

export interface CoaxialLineParams {
  frequencyHz: number;
  /** Outer diameter of the inner conductor, m. */
  innerDiameterM: number;
  /** Inner diameter of the outer conductor, m (> inner). */
  outerDiameterM: number;
  /** Relative permittivity of the dielectric (>= 1). */
  relativePermittivity: number;
  /** Dielectric loss tangent tan(delta) (>= 0), at `frequencyHz`; the caller supplies its frequency dependence. */
  lossTangent: number;
  /** Conductivity of both conductors, S/m (> 0). */
  conductivitySPerM: number;
}

export interface CoaxialLineAttenuation {
  /** Lossless characteristic impedance, ohm. */
  characteristicImpedanceOhm: number;
  /** Attenuation constant alpha, Np/m, from the full complex propagation constant. */
  attenuationNpPerM: number;
  attenuationDbPerM: number;
  /** Low-loss conductor term R / (2 Z0), Np/m. */
  conductorNpPerM: number;
  /** Low-loss dielectric term G Z0 / 2, Np/m. */
  dielectricNpPerM: number;
}

/**
 * Attenuation of a coaxial line from its geometry and materials. Per-unit-length elements: R = Rs / (2 pi) (1 / a + 1 / b)
 * with Rs = sqrt(pi f mu0 / sigma) (skin effect, both conductors nonmagnetic), L = mu0 / (2 pi) ln(b / a), C = 2 pi eps0 er /
 * ln(b / a), G = 2 pi f C tan(delta) (a = inner radius, b = outer radius). alpha = Re sqrt((R + j w L)(G + j w C)). The
 * internal inductance of the conductors, surface roughness and the frequency dependence of tan(delta) are not modelled.
 */
export function coaxialLineAttenuation(params: CoaxialLineParams): CoaxialLineAttenuation {
  requirePositive('frequencyHz', params.frequencyHz, 'Hz');
  requirePositive('innerDiameterM', params.innerDiameterM, 'm');
  requirePositive('outerDiameterM', params.outerDiameterM, 'm');
  if (!(params.outerDiameterM > params.innerDiameterM)) {
    throw new RftkDomainError(`outerDiameterM = ${params.outerDiameterM} must exceed innerDiameterM = ${params.innerDiameterM}`);
  }
  requireFinite('relativePermittivity', params.relativePermittivity);
  if (params.relativePermittivity < 1) throw new RftkDomainError(`relativePermittivity = ${params.relativePermittivity} must be >= 1`);
  requireNonNegative('lossTangent', params.lossTangent, '');
  requirePositive('conductivitySPerM', params.conductivitySPerM, 'S/m');
  const w = 2 * Math.PI * params.frequencyHz;
  const a = params.innerDiameterM / 2;
  const b = params.outerDiameterM / 2;
  const ln = Math.log(b / a);
  const eps0 = 1 / (MU_0 * SPEED_OF_LIGHT_M_PER_S * SPEED_OF_LIGHT_M_PER_S);
  const rs = Math.sqrt((Math.PI * params.frequencyHz * MU_0) / params.conductivitySPerM);
  const r = (rs / (2 * Math.PI)) * (1 / a + 1 / b);
  const l = (MU_0 / (2 * Math.PI)) * ln;
  const c = (2 * Math.PI * eps0 * params.relativePermittivity) / ln;
  const g = w * c * params.lossTangent;
  // sqrt of the product of two complex numbers z1 = r + j w l, z2 = g + j w c
  const pr = r * g - w * l * w * c;
  const pi = r * w * c + w * l * g;
  const mod = Math.hypot(pr, pi);
  const alpha = Math.sqrt((mod + pr) / 2);
  const z0 = Math.sqrt(l / c);
  return {
    characteristicImpedanceOhm: z0,
    attenuationNpPerM: alpha,
    attenuationDbPerM: alpha * NP_TO_DB,
    conductorNpPerM: r / (2 * z0),
    dielectricNpPerM: (g * z0) / 2,
  };
}

/**
 * Scales a line's loss from a datasheet reference frequency: the conductor part with sqrt(f) (skin effect) and the
 * dielectric part with f (constant loss tangent), in dB, per whatever length the reference values are given for.
 * Returns conductor + dielectric at `frequencyHz`.
 */
export function scaleLineLossDb(params: {
  frequencyHz: number;
  referenceFrequencyHz: number;
  referenceConductorLossDb: number;
  referenceDielectricLossDb: number;
}): number {
  requirePositive('frequencyHz', params.frequencyHz, 'Hz');
  requirePositive('referenceFrequencyHz', params.referenceFrequencyHz, 'Hz');
  requireNonNegative('referenceConductorLossDb', params.referenceConductorLossDb, 'dB');
  requireNonNegative('referenceDielectricLossDb', params.referenceDielectricLossDb, 'dB');
  const ratio = params.frequencyHz / params.referenceFrequencyHz;
  return params.referenceConductorLossDb * Math.sqrt(ratio) + params.referenceDielectricLossDb * ratio;
}
