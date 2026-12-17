/**
 * Memoryless power-amplifier AM/AM and AM/PM curves: Saleh (TWTA) and Rapp (SSPA).
 *
 * - Saleh, "Frequency-independent and frequency-dependent nonlinear models of TWT amplifiers", IEEE Trans.
 *   Commun. 29(11), 1981, eqs. (1)-(2): A(r) = aA r / (1 + bA r^2), Phi(r) = aP r^2 / (1 + bP r^2).
 * - Rapp, "Effects of HPA-nonlinearity on a 4-DPSK/OFDM-signal for a digital sound broadcasting system",
 *   1991: A(r) = g r / (1 + (g r / Asat)^(2s))^(1/(2s)); no AM/PM.
 *
 * Powers are dBm and are the instantaneous envelope power (amplitude squared, mW). Envelope amplitudes are in
 * sqrt(mW). Both models are parameterised by the small-signal gain and the saturated output power; nothing is
 * clamped. The input must be finite (rftk throws RftkDomainError instead of clamping).
 */
import { RftkDomainError, requireFinite, requireNonNegative, requirePositive } from '../core/validate';

/** Saleh AM/PM coefficients in input amplitude normalised to the saturating input (u^2 = bA r^2). */
export interface SalehAmPm {
  /** aP / bA, rad */
  readonly alphaPhi: number;
  /** bP / bA, dimensionless */
  readonly betaPhi: number;
}

export interface AmplifierModel {
  readonly kind: 'rapp' | 'saleh';
  /** Small-signal power gain, dB */
  readonly gainDb: number;
  /** Saturated (peak) output power, dBm */
  readonly psatDbm: number;
  /** Rapp smoothness s > 0 (a hard limiter as s -> infinity). Ignored for Saleh. */
  readonly smoothness: number;
  /** Saleh AM/PM, normalised to the saturating input. Absent = no phase shift. Ignored for Rapp. */
  readonly amPm?: SalehAmPm;
}

const dbmToMw = (dbm: number): number => 10 ** (dbm / 10);
const mwToDbm = (mw: number): number => (mw > 0 ? 10 * Math.log10(mw) : Number.NEGATIVE_INFINITY);

function validateModel(model: AmplifierModel): void {
  requireFinite('gainDb', model.gainDb);
  requireFinite('psatDbm', model.psatDbm);
  if (model.kind === 'rapp') requirePositive('smoothness', model.smoothness, '');
  if (model.kind !== 'rapp' && model.kind !== 'saleh') throw new RftkDomainError(`unknown amplifier kind ${String(model.kind)}`);
}

/** Saleh AM/AM, eq. (1): output amplitude for input amplitude r >= 0 and coefficients aA, bA. */
export function salehAmplitude(r: number, alphaA: number, betaA: number): number {
  requireNonNegative('r', r, 'sqrt(mW)');
  requirePositive('alphaA', alphaA, '');
  requirePositive('betaA', betaA, '');
  return (alphaA * r) / (1 + betaA * r * r);
}

/**
 * Saleh AM/PM, eq. (2): phase shift (rad) for input amplitude r >= 0 and coefficients aP, bP.
 *
 * The unit is radians. Rapp 1991 does not state the unit of Phi in the text: it is inferred from Fig. 1 (asymptote
 * aPhi/bPhi = 0.26/0.25 = 1.04 rad = 59.6 degrees against the 0 to 60 degree axis, 42.6 degrees at +10 dB input),
 * which is checked independently in test/refs-amplifier.test.ts.
 */
export function salehPhaseRad(r: number, alphaP: number, betaP: number): number {
  requireNonNegative('r', r, 'sqrt(mW)');
  requireFinite('alphaP', alphaP);
  requireNonNegative('betaP', betaP, '');
  return (alphaP * r * r) / (1 + betaP * r * r);
}

/** Rapp AM/AM: output amplitude for input amplitude r >= 0, amplitude gain g, saturation amplitude Asat, smoothness s. */
export function rappAmplitude(r: number, gainAmplitude: number, saturationAmplitude: number, smoothness: number): number {
  requireNonNegative('r', r, 'sqrt(mW)');
  requirePositive('gainAmplitude', gainAmplitude, '');
  requirePositive('saturationAmplitude', saturationAmplitude, 'sqrt(mW)');
  requirePositive('smoothness', smoothness, '');
  const linear = gainAmplitude * r;
  const q = linear / saturationAmplitude;
  // For q > 1 use Asat / (1 + q^(-2s))^(1/(2s)): the same value without overflowing q^(2s) at strong overdrive
  if (q > 1) return saturationAmplitude / (1 + q ** (-2 * smoothness)) ** (1 / (2 * smoothness));
  return linear / (1 + q ** (2 * smoothness)) ** (1 / (2 * smoothness));
}

/**
 * Output envelope amplitude (sqrt mW) and phase (rad) for an input envelope amplitude r (sqrt mW).
 * Saleh: aA = amplitude gain, bA = (aA / (2 Asat))^2 so the peak of A(r), aA / (2 sqrt(bA)), is Asat.
 */
export function envelopeResponse(model: AmplifierModel, r: number): { amplitude: number; phase: number } {
  validateModel(model);
  requireNonNegative('r', r, 'sqrt(mW)');
  const g = Math.sqrt(dbmToMw(model.gainDb));
  const vsat = Math.sqrt(dbmToMw(model.psatDbm));
  if (model.kind === 'rapp') return { amplitude: rappAmplitude(r, g, vsat, model.smoothness), phase: 0 };
  const beta = (g / (2 * vsat)) ** 2;
  const phase = model.amPm ? salehPhaseRad(Math.sqrt(beta) * r, model.amPm.alphaPhi, model.amPm.betaPhi) : 0;
  return { amplitude: salehAmplitude(r, g, beta), phase };
}

/** Single-carrier (CW) output power (dBm) for an input power (dBm). */
export function outputPowerDbm(model: AmplifierModel, inputDbm: number): number {
  requireFinite('inputDbm', inputDbm);
  const { amplitude } = envelopeResponse(model, Math.sqrt(dbmToMw(inputDbm)));
  return mwToDbm(amplitude * amplitude);
}

/** Gain compression (small-signal gain minus actual gain) at an input power, dB. */
export function compressionDb(model: AmplifierModel, inputDbm: number): number {
  return model.gainDb - (outputPowerDbm(model, inputDbm) - inputDbm);
}

/**
 * How far the 1 dB compression output point sits below the saturated output power, dB, for a curve shape.
 * Saleh: with x = bA r^2 at 1 dB compression, 1/(1+x) = 10^(-1/20); P/Psat = 4x/(1+x)^2.
 * Rapp: with u = g r / Asat, 1 dB compression is (1 + u^(2s))^(1/s) = 10^0.1 in power, so
 * u^(2s) = 10^(0.1 s) - 1 and Pout/Psat = u^2 / 10^0.1, evaluated as -(10/ln10) ln(1 - 10^(-0.1 s)) / s to avoid overflow
 * (Rapp, 2nd European Conf. on Satellite Communications, 1991, AM/AM eq.; 4.115 dB for Saleh, 2.16 dB for Rapp s = 2; the gap
 * falls to 0 as s -> infinity, a hard limiter).
 */
export function p1dbBelowPsatDb(kind: 'rapp' | 'saleh', smoothness = 2): number {
  if (kind === 'saleh') {
    const x = 10 ** 0.05 - 1;
    return -10 * Math.log10((4 * x) / (1 + x) ** 2);
  }
  requirePositive('smoothness', smoothness, '');
  // Stable form: with x = s ln10 / 10, ln u^2 = (1/s) ln(e^x - 1) = ln10/10 + ln(1 - e^-x)/s, so the 1 dB terms cancel and
  // gap = -(10 / ln10) ln(1 - e^-x) / s. -expm1(-x) is exact for small x, log1p(-exp(-x)) for large x; no overflow, and the
  // gap tends to 0 (hard limiter) as s grows.
  const x = (smoothness * Math.LN10) / 10;
  const lnOneMinusE = x < Math.LN2 ? Math.log(-Math.expm1(-x)) : Math.log1p(-Math.exp(-x));
  return (-(10 / Math.LN10) * lnOneMinusE) / smoothness;
}

/** The model's own output-referred P1dB, dBm. */
export function p1dbDbm(model: AmplifierModel): number {
  validateModel(model);
  return model.psatDbm - p1dbBelowPsatDb(model.kind, model.smoothness);
}

/**
 * Rapp smoothness that puts P1dB `gapDb` below Psat. The gap falls monotonically with s, so bisection brackets
 * the root; the gap must lie between the values at s = 30 and s = 0.2 (it throws outside that range).
 */
export function rappSmoothnessForGap(gapDb: number): number {
  requireFinite('gapDb', gapDb);
  let lo = 0.2;
  let hi = 30;
  if (!(gapDb < p1dbBelowPsatDb('rapp', lo) && gapDb > p1dbBelowPsatDb('rapp', hi))) {
    throw new RftkDomainError(
      `gapDb = ${gapDb} dB is outside (${p1dbBelowPsatDb('rapp', hi)}, ${p1dbBelowPsatDb('rapp', lo)}) dB reachable with smoothness 0.2-30`,
    );
  }
  for (let i = 0; i < 100; i++) {
    const mid = (lo + hi) / 2;
    if (p1dbBelowPsatDb('rapp', mid) > gapDb) lo = mid;
    else hi = mid;
  }
  return (lo + hi) / 2;
}

/**
 * Model from datasheet figures. Saleh: Psat = P1dB + the exact closed-form gap (no rounded constant). Rapp: the
 * smoothness follows from the stated P1dB-to-Psat gap (psatDbm required).
 */
export function amplifierFromDatasheet(params: {
  kind: 'rapp' | 'saleh';
  gainDb: number;
  p1dbDbm: number;
  psatDbm?: number;
  amPm?: SalehAmPm;
}): AmplifierModel {
  requireFinite('gainDb', params.gainDb);
  requireFinite('p1dbDbm', params.p1dbDbm);
  if (params.kind === 'saleh') {
    const psatDbm = params.p1dbDbm + p1dbBelowPsatDb('saleh');
    if (params.psatDbm !== undefined) {
      requireFinite('psatDbm', params.psatDbm);
      // The Saleh family has one P1dB-to-Psat gap, so a stated Psat is either that value or unrealisable. Tolerance:
      // the gap is evaluated as 10^0.05 - 1 (about 1e-16 absolute, 1e-15 relative after the subtraction), amplified by
      // d(gap)/dx ~ 28 dB per unit x, so the gap carries up to about 4.5e-15 dB (20 eps); the sum and the difference
      // add a few ulps of the largest operand. 32 eps x max(1, |P1dB|, |Psat|) covers both and nothing more (1.3e-13 dB
      // at 37 dBm), so a Psat that is merely rounded to a printed figure is rejected.
      const tol = 32 * Number.EPSILON * Math.max(1, Math.abs(params.p1dbDbm), Math.abs(params.psatDbm));
      if (Math.abs(params.psatDbm - psatDbm) > tol) {
        throw new RftkDomainError(
          `psatDbm ${params.psatDbm} is not realisable by a Saleh curve: P1dB ${params.p1dbDbm} dBm fixes Psat at ${psatDbm} dBm (P1dB + ${p1dbBelowPsatDb('saleh')} dB); omit psatDbm or use kind 'rapp'`,
        );
      }
    }
    return {
      kind: 'saleh',
      gainDb: params.gainDb,
      psatDbm,
      smoothness: 1,
      ...(params.amPm ? { amPm: params.amPm } : {}),
    };
  }
  if (params.psatDbm === undefined) throw new RftkDomainError('psatDbm is required for a Rapp datasheet model');
  requireFinite('psatDbm', params.psatDbm);
  return {
    kind: 'rapp',
    gainDb: params.gainDb,
    psatDbm: params.psatDbm,
    smoothness: rappSmoothnessForGap(params.psatDbm - params.p1dbDbm),
  };
}

/**
 * Input power (dBm) that gives `targetOutputDbm` on the rising branch, closed form.
 * With o = Aout/Asat: Saleh u = (1 - sqrt(1 - o^2)) / o = o / (1 + sqrt(1 - o^2)) (evaluated in the second form, in logs), u = r / r_sat, r_sat = 2 Asat / aA (peak of A);
 * Rapp z^(2s) = o^(2s) / (1 - o^(2s)), z = g r / Asat.
 * Throws if the target is not below Psat (unreachable).
 */
export function inputForOutputDbm(model: AmplifierModel, targetOutputDbm: number): number {
  validateModel(model);
  requireFinite('targetOutputDbm', targetOutputDbm);
  if (!(targetOutputDbm < model.psatDbm)) {
    throw new RftkDomainError(`targetOutputDbm = ${targetOutputDbm} dBm must be below psatDbm = ${model.psatDbm} dBm`);
  }
  // Work with ln o, o = Aout/Asat, so that neither o nor 1 - o^k is formed by subtraction or underflows:
  // 1 - o^k = -expm1(k ln o).
  const lnO = ((targetOutputDbm - model.psatDbm) / 20) * Math.LN10;
  const toDb = 20 / Math.LN10;
  if (model.kind === 'saleh') {
    // u = (1 - sqrt(1 - o^2)) / o = o / (1 + sqrt(1 - o^2)): the second form has no cancellation for small o
    const lnU = lnO - Math.log1p(Math.sqrt(-Math.expm1(2 * lnO)));
    return model.psatDbm - model.gainDb + 10 * Math.log10(4) + toDb * lnU;
  }
  const s = model.smoothness;
  const t = 2 * s * lnO; // ln o^(2s) < 0
  const lnZ = (t - Math.log(-Math.expm1(t))) / (2 * s); // z^(2s) = o^(2s) / (1 - o^(2s))
  return model.psatDbm - model.gainDb + toDb * lnZ;
}

// ---- Back-off. Every name states its reference; there is no unqualified "back-off". ----

/** Input power (dBm) at which a Saleh curve peaks (single-carrier saturation): Psat - G + 10 log10 4. */
export function salehSaturationInputDbm(model: AmplifierModel): number {
  validateModel(model);
  if (model.kind !== 'saleh') throw new RftkDomainError('only a Saleh curve has a finite saturating input; use linearInterceptInputDbm');
  return model.psatDbm - model.gainDb + 10 * Math.log10(4);
}

/** Input power (dBm) where the small-signal (linear) gain line reaches Psat: Psat - G. */
export function linearInterceptInputDbm(model: AmplifierModel): number {
  validateModel(model);
  return model.psatDbm - model.gainDb;
}

/** Output back-off from P1dB (HPA/SSPA rating convention), dB: P1dB - Pout. Negative when driven past P1dB. */
export function outputBackoffFromP1dbDb(model: AmplifierModel, inputDbm: number): number {
  return p1dbDbm(model) - outputPowerDbm(model, inputDbm);
}

/** Output back-off from single-carrier saturation (transponder convention), dB: Psat - Pout >= 0. */
export function outputBackoffFromSaturationDb(model: AmplifierModel, inputDbm: number): number {
  validateModel(model);
  return model.psatDbm - outputPowerDbm(model, inputDbm);
}

/** Input back-off from the Saleh saturating input, dB (negative = beyond saturation). */
export function inputBackoffFromSaturationDb(model: AmplifierModel, inputDbm: number): number {
  requireFinite('inputDbm', inputDbm);
  return salehSaturationInputDbm(model) - inputDbm;
}

/** Input back-off from the linear-gain intercept with Psat, dB (the reference for a Rapp curve, which never peaks). */
export function inputBackoffFromLinearInterceptDb(model: AmplifierModel, inputDbm: number): number {
  requireFinite('inputDbm', inputDbm);
  return linearInterceptInputDbm(model) - inputDbm;
}

/**
 * Input power (dBm) that gives an output back-off from saturation of `outputBackoffDb` (>= 0, rising branch).
 * Closed form (inputForOutputDbm); the caller subtracts it from the reference it wants.
 */
export function inputForOutputBackoffFromSaturationDb(model: AmplifierModel, outputBackoffDb: number): number {
  requireNonNegative('outputBackoffDb', outputBackoffDb, 'dB');
  validateModel(model);
  if (outputBackoffDb === 0) {
    if (model.kind === 'saleh') return salehSaturationInputDbm(model);
    throw new RftkDomainError('a Rapp curve reaches saturation only at infinite input');
  }
  return inputForOutputDbm(model, model.psatDbm - outputBackoffDb);
}

/** Input back-off from Saleh saturation that yields an output back-off from saturation (>= 0), dB; inverse of the pair above. */
export function inputBackoffFromSaturationForOutputBackoffDb(model: AmplifierModel, outputBackoffDb: number): number {
  return salehSaturationInputDbm(model) - inputForOutputBackoffFromSaturationDb(model, outputBackoffDb);
}

/** Same, with the linear-intercept input reference (any model). */
export function inputBackoffFromLinearInterceptForOutputBackoffDb(model: AmplifierModel, outputBackoffDb: number): number {
  return linearInterceptInputDbm(model) - inputForOutputBackoffFromSaturationDb(model, outputBackoffDb);
}
