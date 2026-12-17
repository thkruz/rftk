/**
 * Butterworth band-pass and second-order notch power responses, filter insertion loss and noise bandwidth.
 *
 * The band-pass is the exact analog low-pass to band-pass transform of the Butterworth prototype
 * |H|^2 = 1 / (1 + Omega^(2n)) with the band-pass substitution s -> (s^2 + w0^2) / (s B):
 *
 *   Omega = |(f^2 - f0^2) / (B f)|,  f0 = sqrt(f1 f2),  B = f2 - f1,
 *
 * where f0 = centreHz is the frequency of peak transmission (the geometric centre of the two -3.0103 dB edges,
 * f0 = sqrt(f1 f2)) and B = bandwidthHz = f2 - f1 is the separation of the edges. The edges are
 * f1,2 = (-/+ B + sqrt(B^2 + 4 f0^2)) / 2 (see {@link bandpassEdges}), and the response is symmetric about f0 on a
 * logarithmic frequency axis. Any B > 0 is valid, including B > 2 f0.
 * Sources: SciPy scipy.signal.lp2bp_zpk Notes (s -> (s^2 + w0^2) / (s BW), the independent implementation) and the
 * standard low-pass to band-pass transformation of Williams and Taylor, Electronic Filter Design Handbook, and
 * Zverev, Handbook of Filter Synthesis; see docs/validation/filters-notes.md. Amplitude response only: group
 * delay is not modelled.
 */

import { BOLTZMANN_J_PER_K } from '../core/constants';
import { RftkDomainError, requireFinite, requireNonNegative, requirePositive } from '../core/validate';
import { bandpassVariable, powerOfTwoScale } from './prototype-response';

function requireOrder(order: number): void {
  requireFinite('order', order);
  if (!Number.isInteger(order) || order < 1) {
    throw new RftkDomainError(`order = ${order} must be an integer >= 1`);
  }
}

export interface BandpassParams {
  /** Frequency at which the response is evaluated, Hz. */
  frequencyHz: number;
  /** Frequency of peak transmission (0 dB), Hz: the geometric centre sqrt(f1 f2) of the two -3.0103 dB edges. */
  centreHz: number;
  /** Separation of the two -3.0103 dB edges B = f2 - f1, Hz (> 0; no upper limit relative to centreHz). */
  bandwidthHz: number;
  /** Number of poles of the low-pass prototype (integer >= 1). */
  order: number;
}

function requireBandpassFilter(centreHz: number, bandwidthHz: number, order: number): void {
  requireFinite('centreHz', centreHz);
  requirePositive('centreHz', centreHz, 'Hz');
  requirePositive('bandwidthHz', bandwidthHz, 'Hz');
  requireOrder(order);
}

/**
 * Lower and upper -3.0103 dB edges of a Butterworth band-pass from its peak frequency (geometric centre) and edge
 * separation: f1,2 = (-/+ B + sqrt(B^2 + 4 f0^2)) / 2. The lower edge is computed as 2 f0^2 / (B + sqrt(B^2 + 4 f0^2))
 * (the same value) so that it does not cancel when B is much larger than f0. Inverse of {@link bandpassFromEdges}.
 */
export function bandpassEdges(p: { centreHz: number; bandwidthHz: number }): { lowerHz: number; upperHz: number } {
  requirePositive('centreHz', p.centreHz, 'Hz');
  requirePositive('bandwidthHz', p.bandwidthHz, 'Hz');
  // evaluated on values divided by a power of two (exact), so f0^2 neither overflows nor underflows at any representable scale
  const s = powerOfTwoScale(Math.max(p.centreHz, p.bandwidthHz));
  const c = p.centreHz / s;
  const b = p.bandwidthHz / s;
  const root = Math.hypot(b, 2 * c);
  return { lowerHz: (s * (2 * c * c)) / (b + root), upperHz: (s * (b + root)) / 2 };
}

/**
 * Peak frequency (geometric centre f0 = sqrt(f1 f2)) and edge separation (B = f2 - f1) of a band-pass from its two
 * -3.0103 dB edges. Inverse of {@link bandpassEdges}. Needs 0 < lowerHz < upperHz.
 */
export function bandpassFromEdges(p: { lowerHz: number; upperHz: number }): { centreHz: number; bandwidthHz: number } {
  requirePositive('lowerHz', p.lowerHz, 'Hz');
  requirePositive('upperHz', p.upperHz, 'Hz');
  if (!(p.upperHz > p.lowerHz)) {
    throw new RftkDomainError(`upperHz = ${p.upperHz} Hz must be greater than lowerHz = ${p.lowerHz} Hz`);
  }
  return { centreHz: Math.sqrt(p.lowerHz) * Math.sqrt(p.upperHz), bandwidthHz: p.upperHz - p.lowerHz };
}

/**
 * Normalised band-pass variable Omega = |(f^2 - f0^2) / (B f)| with f0 = centreHz. Infinite at
 * f = 0 (the response is zero at DC). Shared by every band-pass evaluation so that the pointwise and prepared forms
 * are bit-identical. The real filter is even in f, so a negative frequency is evaluated at |f|.
 */
function bandpassOmega(frequencyHz: number, centreHz: number, bandwidthHz: number): number {
  const f = Math.abs(frequencyHz);
  if (f === 0) return Number.POSITIVE_INFINITY;
  // f^2 - f0^2 written as (f - f0)(f + f0) to avoid cancellation near the band.
  return Math.abs(bandpassVariable(f, centreHz, bandwidthHz));
}

function omegaToPower(omega: number, order: number): number {
  return 1 / (1 + omega ** (2 * order));
}

function omegaToAttenuationDb(omega: number, order: number): number {
  const t = omega ** (2 * order);
  // log1p keeps precision where the response is within a few ulp of 1; the log form avoids overflow far out.
  if (Number.isFinite(t)) return (10 * Math.log1p(t)) / Math.LN10;
  return Number.isFinite(omega) ? 20 * order * Math.log10(omega) : Number.POSITIVE_INFINITY;
}

/**
 * Butterworth band-pass power transmission |H|^2 (linear): 1 at centreHz, 1/2 at the two edges
 * from {@link bandpassEdges}, 0 at DC. Exact analog low-pass to band-pass transform (see the module comment).
 */
export function butterworthBandpassPowerRatio(p: BandpassParams): number {
  requireFinite('frequencyHz', p.frequencyHz);
  requireBandpassFilter(p.centreHz, p.bandwidthHz, p.order);
  return omegaToPower(bandpassOmega(p.frequencyHz, p.centreHz, p.bandwidthHz), p.order);
}

/** Butterworth band-pass attenuation relative to the peak, dB (>= 0): 10 log10(1 + Omega^(2n)). Infinite at DC. */
export function butterworthBandpassAttenuationDb(p: BandpassParams): number {
  requireFinite('frequencyHz', p.frequencyHz);
  requireBandpassFilter(p.centreHz, p.bandwidthHz, p.order);
  return omegaToAttenuationDb(bandpassOmega(p.frequencyHz, p.centreHz, p.bandwidthHz), p.order);
}

/** Asymptotic stop-band roll-off of an n-pole Butterworth response, dB per decade of offset: 20 n. */
export function butterworthRolloffDbPerDecade(order: number): number {
  requireOrder(order);
  return 20 * order;
}

/**
 * Net transmission of a filter, dB (negative = loss): the flat insertion loss plus the band-pass shape.
 * Insertion loss is the caller's value (a datasheet figure); rftk does not tabulate it against bandwidth.
 */
export function bandpassTransmissionDb(p: BandpassParams & { insertionLossDb: number }): number {
  requireNonNegative('insertionLossDb', p.insertionLossDb, 'dB');
  return -p.insertionLossDb - butterworthBandpassAttenuationDb(p);
}

/**
 * Prepared Butterworth band-pass power transmission for many frequencies through one filter: validates centre,
 * bandwidth and order once and returns f -> |H(f)|^2, the same arithmetic as {@link butterworthBandpassPowerRatio}
 * (bit-identical). Use it inside integrals and sweeps, where per-call validation dominates the cost.
 */
export function prepareButterworthBandpass(p: Omit<BandpassParams, 'frequencyHz'>): (frequencyHz: number) => number {
  requireBandpassFilter(p.centreHz, p.bandwidthHz, p.order);
  const { centreHz, bandwidthHz, order } = p;
  return (frequencyHz: number): number => {
    if (!Number.isFinite(frequencyHz)) requireFinite('frequencyHz', frequencyHz);
    return omegaToPower(bandpassOmega(frequencyHz, centreHz, bandwidthHz), order);
  };
}

export interface NotchParams {
  /** Frequency at which the response is evaluated, Hz. */
  frequencyHz: number;
  /** Notch centre f0, Hz: the frequency of the zeros, and the geometric mean of the two -3.0103 dB points. */
  centreHz: number;
  /** Full -3.0103 dB bandwidth f2 - f1 between the two half-power points either side of the notch, Hz. */
  bandwidthHz: number;
}

export interface FiniteDepthNotchParams extends NotchParams {
  /** Depth of the notch at its centre, dB; must be greater than 10 log10(2) = 3.0103 dB. */
  depthDb: number;
}

/** Depth below which no -3.0103 dB bandwidth exists (the response never falls below half power), dB. */
const MIN_NOTCH_DEPTH_DB = 10 * Math.log10(2);

function requireNotchFilter(centreHz: number, bandwidthHz: number): void {
  requireFinite('centreHz', centreHz);
  requirePositive('centreHz', centreHz, 'Hz');
  requirePositive('bandwidthHz', bandwidthHz, 'Hz');
}

function requireNotchDepth(depthDb: number): void {
  requireFinite('depthDb', depthDb);
  if (depthDb <= MIN_NOTCH_DEPTH_DB) {
    throw new RftkDomainError(`depthDb = ${depthDb} must be greater than 10 log10(2) = ${MIN_NOTCH_DEPTH_DB} dB`);
  }
}

/**
 * Finite-depth pole and zero damping terms 1/Qp = g and 1/Qz = g 10^(-D/20), with g = (BW/f0) / sqrt(1 - 2 10^(-D/10)),
 * chosen so that the half-power points are exactly BW apart (derivation in docs/validation/filters-notes.md).
 */
function finiteDepthDamping(bandwidthHz: number, centreHz: number, depthDb: number): { poleDamping: number; zeroDamping: number } {
  const poleDamping = bandwidthHz / centreHz / Math.sqrt(1 - 2 * 10 ** (-depthDb / 10));
  return { poleDamping, zeroDamping: poleDamping * 10 ** (-depthDb / 20) };
}

/**
 * |H|^2 = (d^2 + (f f0 / Qz)^2) / (d^2 + (f f0 / Qp)^2), d = f0^2 - f^2: H(s) = (s^2 + (w0/Qz) s + w0^2) /
 * (s^2 + (w0/Qp) s + w0^2) on s = j 2 pi f. Qz = infinity (zeroDamping 0) is the ideal notch. A negative frequency is
 * evaluated at its magnitude.
 */
function notchPower(frequencyHz: number, centreHz: number, poleDamping: number, zeroDamping: number): number {
  const f = Math.abs(frequencyHz);
  // both sides scale as s^4: evaluated on values divided by a power of two (exact) so nothing overflows at large scales
  const s = powerOfTwoScale(Math.max(f, centreHz));
  const a = f / s;
  const c = centreHz / s;
  const d = (c - a) * (c + a);
  const d2 = d * d;
  const fw = a * c;
  return (d2 + (fw * zeroDamping) ** 2) / (d2 + (fw * poleDamping) ** 2);
}

/**
 * Ideal second-order notch power transmission |H|^2, H(s) = (s^2 + w0^2) / (s^2 + (w0/Q) s + w0^2) with
 * Q = f0 / BW: exactly 0 at the centre (infinite rejection), 1/2 at the two points whose spacing is bandwidthHz and
 * whose geometric mean is centreHz, 1 at DC and far away. Symmetric on a log frequency axis. Source: R. Bristow-Johnson,
 * Audio EQ Cookbook, "notch" analog prototype H(s) = (s^2 + 1) / (s^2 + s/Q + 1); SciPy freqs as the independent
 * implementation (docs/validation/filters-notes.md).
 */
export function notchPowerRatio(p: NotchParams): number {
  requireFinite('frequencyHz', p.frequencyHz);
  requireNotchFilter(p.centreHz, p.bandwidthHz);
  return notchPower(p.frequencyHz, p.centreHz, p.bandwidthHz / p.centreHz, 0);
}

/** Ideal notch attenuation, dB (>= 0): -10 log10 of {@link notchPowerRatio}; Infinity at the centre. */
export function notchAttenuationDb(p: NotchParams): number {
  return -10 * Math.log10(notchPowerRatio(p));
}

/** Prepared ideal notch power transmission (see {@link prepareButterworthBandpass}); bit-identical to {@link notchPowerRatio}. */
export function prepareNotch(p: Omit<NotchParams, 'frequencyHz'>): (frequencyHz: number) => number {
  requireNotchFilter(p.centreHz, p.bandwidthHz);
  const { centreHz } = p;
  const poleDamping = p.bandwidthHz / centreHz;
  return (frequencyHz: number): number => {
    if (!Number.isFinite(frequencyHz)) requireFinite('frequencyHz', frequencyHz);
    return notchPower(frequencyHz, centreHz, poleDamping, 0);
  };
}

/**
 * Finite-depth second-order notch power transmission, H(s) = (s^2 + (w0/Qz) s + w0^2) / (s^2 + (w0/Qp) s + w0^2),
 * the notch case of the Audio EQ Cookbook "peakingEQ" prototype (Qz = Q/A, Qp = A Q, A < 1). The centre power is
 * 10^(-D/10) (amplitude Qp/Qz) and the half-power points are bandwidthHz apart with geometric mean centreHz, which
 * fixes Qp = (f0/BW) sqrt(1 - 2 10^(-D/10)) and Qz = Qp 10^(D/20); this needs D > 3.0103 dB. Tends to
 * {@link notchPowerRatio} as D grows. Derivation: docs/validation/filters-notes.md.
 */
export function finiteDepthNotchPowerRatio(p: FiniteDepthNotchParams): number {
  requireFinite('frequencyHz', p.frequencyHz);
  requireNotchFilter(p.centreHz, p.bandwidthHz);
  requireNotchDepth(p.depthDb);
  const { poleDamping, zeroDamping } = finiteDepthDamping(p.bandwidthHz, p.centreHz, p.depthDb);
  return notchPower(p.frequencyHz, p.centreHz, poleDamping, zeroDamping);
}

/** Finite-depth notch attenuation, dB (>= 0): -10 log10 of {@link finiteDepthNotchPowerRatio}. */
export function finiteDepthNotchAttenuationDb(p: FiniteDepthNotchParams): number {
  return -10 * Math.log10(finiteDepthNotchPowerRatio(p));
}

/** Prepared finite-depth notch power transmission; bit-identical to {@link finiteDepthNotchPowerRatio}. */
export function prepareFiniteDepthNotch(p: Omit<FiniteDepthNotchParams, 'frequencyHz'>): (frequencyHz: number) => number {
  requireNotchFilter(p.centreHz, p.bandwidthHz);
  requireNotchDepth(p.depthDb);
  const { centreHz } = p;
  const { poleDamping, zeroDamping } = finiteDepthDamping(p.bandwidthHz, centreHz, p.depthDb);
  return (frequencyHz: number): number => {
    if (!Number.isFinite(frequencyHz)) requireFinite('frequencyHz', frequencyHz);
    return notchPower(frequencyHz, centreHz, poleDamping, zeroDamping);
  };
}

/**
 * Equivalent noise bandwidth of the n-pole Butterworth band-pass, Hz: the width of the rectangle of height
 * |H(f0)|^2 = 1 with the same area, W * (pi / 2n) / sin(pi / 2n). 1.5708 W for n = 1, tending to W as n grows.
 */
export function butterworthEquivalentNoiseBandwidthHz(params: { bandwidthHz: number; order: number }): number {
  requirePositive('bandwidthHz', params.bandwidthHz, 'Hz');
  requireOrder(params.order);
  const a = Math.PI / (2 * params.order);
  return (params.bandwidthHz * a) / Math.sin(a);
}

/**
 * White thermal noise power, W, at the output of a Butterworth band-pass, k T ENBW G, with passband power gain
 * G (linear; a loss is G < 1). The noise is taken as white (flat density kT) across the whole response.
 */
export function butterworthFilteredNoisePowerW(params: {
  temperatureK: number;
  bandwidthHz: number;
  order: number;
  passbandGainLinear?: number;
}): number {
  requireNonNegative('temperatureK', params.temperatureK, 'K');
  const gain = params.passbandGainLinear ?? 1;
  requireNonNegative('passbandGainLinear', gain, 'ratio');
  return BOLTZMANN_J_PER_K * params.temperatureK * butterworthEquivalentNoiseBandwidthHz(params) * gain;
}
