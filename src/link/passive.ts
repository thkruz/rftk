/**
 * Ideal passive components: matched resistive attenuator pads, a lossless matched directional coupler and the
 * equal power split. Impedances in ohm, losses and couplings in dB (positive numbers).
 * Source: M. Steer, Microwave and RF Design III: Networks, section 5.5.2 (attenuators, T and Pi pads) and section 2.9
 * (directional coupler scattering matrix), and Microwave and RF Design IV: Modules, section 4.3 (an attenuator).
 * Derivations: docs/validation/derivations.md#passive-components.
 */
import { RftkDomainError, requireFinite, requireNonNegative, requirePositive } from '../core/validate';

export interface TeePad {
  /** Each series arm, ohm: Z0 (K - 1)/(K + 1). */
  seriesOhms: number;
  /** Shunt arm, ohm: 2 Z0 K / (K^2 - 1). */
  shuntOhms: number;
}
export interface PiPad {
  /** Series arm, ohm: Z0 (K^2 - 1)/(2 K). */
  seriesOhms: number;
  /** Each shunt arm, ohm: Z0 (K + 1)/(K - 1). */
  shuntOhms: number;
}

/** a = ln K = A ln(10) / 20, with K = 10^(A/20) the amplitude ratio; the pad formulas below are written in hyperbolic functions of a. */
function logAmplitudeRatio(attenuationDb: number): number {
  requireFinite('attenuationDb', attenuationDb);
  if (!(attenuationDb > 0)) throw new RftkDomainError(`attenuationDb = ${attenuationDb} must be > 0 (a 0 dB pad is a through connection)`);
  return (attenuationDb * Math.LN10) / 20;
}

/**
 * Resistors of a symmetric T pad matched to `impedanceOhms` at both ports with `attenuationDb` insertion loss
 * (S11 = S22 = 0, |S21| = 10^(-A/20)), with K = 10^(A/20). Throws for A <= 0.
 */
export function teeAttenuatorPad(params: { attenuationDb: number; impedanceOhms: number }): TeePad {
  requirePositive('impedanceOhms', params.impedanceOhms, 'ohm');
  const a = logAmplitudeRatio(params.attenuationDb);
  const z0 = params.impedanceOhms;
  // (K - 1)/(K + 1) = tanh(a/2) and 2K/(K^2 - 1) = 1/sinh(a): no 1 - 1 cancellation for a small attenuation.
  return { seriesOhms: z0 * Math.tanh(a / 2), shuntOhms: z0 / Math.sinh(a) };
}

/** Resistors of a symmetric Pi pad matched to `impedanceOhms` with `attenuationDb` insertion loss, K = 10^(A/20). Throws for A <= 0. */
export function piAttenuatorPad(params: { attenuationDb: number; impedanceOhms: number }): PiPad {
  requirePositive('impedanceOhms', params.impedanceOhms, 'ohm');
  const a = logAmplitudeRatio(params.attenuationDb);
  const z0 = params.impedanceOhms;
  // (K^2 - 1)/(2K) = sinh(a) and (K + 1)/(K - 1) = 1/tanh(a/2).
  return { seriesOhms: z0 * Math.sinh(a), shuntOhms: z0 / Math.tanh(a / 2) };
}

/**
 * Through-path loss, dB, of a lossless matched directional coupler with infinite directivity and coupling
 * `couplingDb` (> 0): |S21|^2 = 1 - |S31|^2, so the loss is -10 log10(1 - 10^(-C/10)). A real coupler adds its own
 * dissipative insertion loss, which the caller adds. Throws for C <= 0.
 */
export function couplerThroughLossDb(couplingDb: number): number {
  requireFinite('couplingDb', couplingDb);
  if (!(couplingDb > 0)) throw new RftkDomainError(`couplingDb = ${couplingDb} must be > 0`);
  // -10 log10(1 - e^-c) with c = C ln(10)/10: expm1 for c < ln 2, log1p for a weak coupling.
  const c = (couplingDb * Math.LN10) / 10;
  const ln1m = c < Math.LN2 ? Math.log(-Math.expm1(-c)) : Math.log1p(-Math.exp(-c));
  return (-10 * ln1m) / Math.LN10;
}

/**
 * Loss, dB, of one output of an ideal equal power split into `ways` outputs: 10 log10(ways). It is the power
 * division only. A lossless matched reciprocal three-port does not exist, so for ways > 2 a practical divider
 * dissipates more than this, and the caller adds that insertion loss (a two-way Wilkinson divider is the 3.01 dB case).
 */
export function equalSplitLossDb(ways: number): number {
  requireNonNegative('ways', ways, '');
  if (!Number.isInteger(ways) || ways < 1) throw new RftkDomainError(`ways = ${ways} must be an integer >= 1`);
  return 10 * Math.log10(ways);
}
