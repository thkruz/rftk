/**
 * Butterworth band-pass and notch power responses, filter insertion loss and noise bandwidth.
 *
 * The band-pass is the exact analog low-pass to band-pass transform of the Butterworth prototype
 * |H|^2 = 1 / (1 + Omega^(2n)) with the band-pass substitution s -> (s^2 + w0^2) / (s B):
 *
 *   Omega = |(f^2 - f0^2) / (B f)|,  f0 = sqrt(f1 f2),  B = f2 - f1,
 *
 * where f1 = centreHz - bandwidthHz / 2 and f2 = centreHz + bandwidthHz / 2 are the two -3.0103 dB edges (so
 * centreHz is the midpoint of the edges, bandwidthHz their spacing). The response peaks at the geometric centre
 * f0 = sqrt(f1 f2), which is slightly below centreHz, and is symmetric about f0 on a logarithmic frequency axis.
 * Sources: SciPy scipy.signal.lp2bp_zpk Notes (s -> (s^2 + w0^2) / (s BW), the independent implementation) and the
 * standard low-pass to band-pass transformation of Williams and Taylor, Electronic Filter Design Handbook, and
 * Zverev, Handbook of Filter Synthesis; see docs/validation/filters-notes.md. Amplitude response only: group
 * delay is not modelled.
 */

import { BOLTZMANN_J_PER_K } from '../core/constants';
import { RftkDomainError, requireFinite, requireNonNegative, requirePositive } from '../core/validate';

function requireOrder(order: number): void {
  requireFinite('order', order);
  if (!Number.isInteger(order) || order < 1) {
    throw new RftkDomainError(`order = ${order} must be an integer >= 1`);
  }
}

export interface BandpassParams {
  /** Frequency at which the response is evaluated, Hz. */
  frequencyHz: number;
  /** Midpoint of the two -3.0103 dB edges, Hz (the edges are centreHz +/- bandwidthHz / 2). */
  centreHz: number;
  /** Full -3.0103 dB bandwidth W = f2 - f1, Hz; must be less than 2 centreHz so that the lower edge is above DC. */
  bandwidthHz: number;
  /** Number of poles of the low-pass prototype (integer >= 1). */
  order: number;
}

function requireBandpassFilter(centreHz: number, bandwidthHz: number, order: number): void {
  requireFinite('centreHz', centreHz);
  requirePositive('centreHz', centreHz, 'Hz');
  requirePositive('bandwidthHz', bandwidthHz, 'Hz');
  if (bandwidthHz >= 2 * centreHz) {
    throw new RftkDomainError(
      `bandwidthHz = ${bandwidthHz} must be less than 2 centreHz = ${2 * centreHz} (the lower -3 dB edge must be above DC)`,
    );
  }
  requireOrder(order);
}

/**
 * Normalised band-pass variable Omega = |(f^2 - f0^2) / (B f)| with f0^2 = f1 f2 = centreHz^2 - W^2 / 4. Infinite at
 * f = 0 (the response is zero at DC). Shared by every band-pass evaluation so that the pointwise and prepared forms
 * are bit-identical. The real filter is even in f, so a negative frequency is evaluated at |f|.
 */
function bandpassOmega(frequencyHz: number, centreHz: number, bandwidthHz: number): number {
  const f = Math.abs(frequencyHz);
  if (f === 0) return Number.POSITIVE_INFINITY;
  // f^2 - f0^2 written as (f - c)(f + c) + W^2 / 4 to avoid cancellation near the band.
  const num = (f - centreHz) * (f + centreHz) + (bandwidthHz * bandwidthHz) / 4;
  return Math.abs(num) / (bandwidthHz * f);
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
 * Butterworth band-pass power transmission |H|^2 (linear): 1 at the geometric centre sqrt(f1 f2), 1/2 at the edges
 * centreHz +/- bandwidthHz / 2, 0 at DC. Exact analog low-pass to band-pass transform (see the module comment).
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
 * Narrow-band Butterworth shape 1 / (1 + |x|^(2n)), x = (f - f0) / (W / 2): the band-pass model used before the
 * exact transform. Kept only for the notch below, which is replaced in a separate change.
 */
function narrowbandShape(p: BandpassParams): number {
  requireFinite('frequencyHz', p.frequencyHz);
  requireFinite('centreHz', p.centreHz);
  requirePositive('bandwidthHz', p.bandwidthHz, 'Hz');
  requireOrder(p.order);
  const x = (p.frequencyHz - p.centreHz) / (p.bandwidthHz / 2);
  return 1 / (1 + Math.abs(x) ** (2 * p.order));
}

export interface NotchParams extends BandpassParams {
  /** Depth at the notch centre, dB (>= 0; 0 is no notch). */
  depthDb: number;
}

/**
 * Notch power transmission: the complement of the Butterworth shape,
 * |H|^2 = 1 - (1 - 10^(-D/10)) * B(f). Equals 10^(-D/10) at the centre and tends to 1 far away; at f0 +/- W/2
 * it is (1 + 10^(-D/10)) / 2, so W is the half-power-of-the-notch-depth width, not a -3 dB width.
 */
export function notchPowerRatio(p: NotchParams): number {
  requireNonNegative('depthDb', p.depthDb, 'dB');
  const floor = 10 ** (-p.depthDb / 10);
  return 1 - (1 - floor) * narrowbandShape(p);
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

/** Prepared notch power transmission (see {@link prepareButterworthBandpass}); bit-identical to {@link notchPowerRatio}. */
export function prepareNotch(p: Omit<NotchParams, 'frequencyHz'>): (frequencyHz: number) => number {
  requireNonNegative('depthDb', p.depthDb, 'dB');
  const shape = (frequencyHz: number): number => narrowbandShape({ ...p, frequencyHz });
  const notchFraction = 1 - 10 ** (-p.depthDb / 10);
  return (frequencyHz: number): number => 1 - notchFraction * shape(frequencyHz);
}

/** Notch attenuation, dB (>= 0): -10 log10 of {@link notchPowerRatio}. */
export function notchAttenuationDb(p: NotchParams): number {
  return -10 * Math.log10(notchPowerRatio(p));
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
