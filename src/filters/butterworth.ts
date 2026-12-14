/**
 * Butterworth band-pass and notch power responses, filter insertion loss and noise bandwidth.
 *
 * The band-pass is the low-pass prototype |H(x)|^2 = 1 / (1 + x^(2n)) mapped to the band with
 * x = (f - f0) / (W / 2), W the full -3 dB bandwidth. This is the narrow-band mapping (W much smaller than f0);
 * it is symmetric about f0 on a linear frequency axis and ignores the geometric asymmetry of a true
 * band-pass transformation. Amplitude response only: group delay is not modelled.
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
  /** Centre frequency f0, Hz. */
  centreHz: number;
  /** Full -3 dB bandwidth W, Hz. */
  bandwidthHz: number;
  /** Number of poles of the low-pass prototype (integer >= 1). */
  order: number;
}

/** Butterworth band-pass power transmission |H|^2 (linear, 1 at centre, 1/2 at f0 +/- W/2). */
export function butterworthBandpassPowerRatio(p: BandpassParams): number {
  requireFinite('frequencyHz', p.frequencyHz);
  requireFinite('centreHz', p.centreHz);
  requirePositive('bandwidthHz', p.bandwidthHz, 'Hz');
  requireOrder(p.order);
  const x = (p.frequencyHz - p.centreHz) / (p.bandwidthHz / 2);
  return 1 / (1 + Math.abs(x) ** (2 * p.order));
}

/** Butterworth band-pass attenuation relative to the centre, dB (>= 0). Exact: 10 log10(1 + x^(2n)). */
export function butterworthBandpassAttenuationDb(p: BandpassParams): number {
  requireFinite('frequencyHz', p.frequencyHz);
  requireFinite('centreHz', p.centreHz);
  requirePositive('bandwidthHz', p.bandwidthHz, 'Hz');
  requireOrder(p.order);
  const x = Math.abs((p.frequencyHz - p.centreHz) / (p.bandwidthHz / 2));
  // log1p keeps precision where the response is within a few ulp of 1 (small x).
  return (10 * Math.log1p(x ** (2 * p.order))) / Math.LN10;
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
  return 1 - (1 - floor) * butterworthBandpassPowerRatio(p);
}

/**
 * Prepared Butterworth band-pass power transmission for many frequencies through one filter: validates centre,
 * bandwidth and order once and returns f -> |H(f)|^2, the same arithmetic as {@link butterworthBandpassPowerRatio}
 * (bit-identical). Use it inside integrals and sweeps, where per-call validation dominates the cost.
 */
export function prepareButterworthBandpass(p: Omit<BandpassParams, 'frequencyHz'>): (frequencyHz: number) => number {
  requireFinite('centreHz', p.centreHz);
  requirePositive('bandwidthHz', p.bandwidthHz, 'Hz');
  requireOrder(p.order);
  const { centreHz, order } = p;
  const halfWidthHz = p.bandwidthHz / 2;
  const twoN = 2 * order;
  return (frequencyHz: number): number => {
    if (!Number.isFinite(frequencyHz)) requireFinite('frequencyHz', frequencyHz);
    const x = (frequencyHz - centreHz) / halfWidthHz;
    return 1 / (1 + Math.abs(x) ** twoN);
  };
}

/** Prepared notch power transmission (see {@link prepareButterworthBandpass}); bit-identical to {@link notchPowerRatio}. */
export function prepareNotch(p: Omit<NotchParams, 'frequencyHz'>): (frequencyHz: number) => number {
  requireNonNegative('depthDb', p.depthDb, 'dB');
  const shape = prepareButterworthBandpass(p);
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
