/**
 * Phase and group delay of the Butterworth band-pass of {@link BandpassParams}.
 *
 * The band-pass is the exact low-pass to band-pass substitution s -> (s^2 + w0^2) / (s B) of the analog Butterworth
 * low-pass prototype (the one {@link butterworthBandpassPowerRatio} uses for the magnitude), so on the j-omega axis the
 * band-pass response equals the low-pass response at the real variable Omega = (f^2 - f0^2) / (B f) (signed here,
 * where the magnitude uses |Omega|). The low-pass poles are p_k = exp(j pi (2k + n + 1) / (2n)), k = 0 .. n-1, and
 *   phase(f) = - sum_k atan2(Omega - Im p_k, - Re p_k)        (each term lies in (-pi/2, pi/2): continuous, no unwrapping)
 *   tau(f)   = (1 / (2 pi B)) (1 + f0^2 / f^2) sum_k |Re p_k| / (Re p_k^2 + (Omega - Im p_k)^2).
 * Phase is the argument of the transmission (so a delay gives negative phase); group delay is -d(phase)/d(omega), in
 * seconds. Zero phase at the centre frequency; at the centre tau = (1 / (2 pi B)) 2 sum |Re p_k| / ... . The filter is an
 * ideal lossless prototype (no finite-Q loss); only the Butterworth family is covered. Source: the low-pass prototype
 * and transform are textbook (SciPy documents the same construction, scipy.signal.butter and lp2bp_zpk); the test
 * references use SciPy's zpk form built from the band edges, not these formulas.
 */
import { RftkDomainError, requireFinite, requirePositive } from '../core/validate';
import type { BandpassParams } from './butterworth';

function lowPassPoles(order: number): { re: number; im: number }[] {
  if (!Number.isInteger(order) || order < 1) throw new RftkDomainError(`order = ${order} must be an integer >= 1`);
  const poles: { re: number; im: number }[] = [];
  for (let k = 0; k < order; k++) {
    const a = (Math.PI * (2 * k + order + 1)) / (2 * order);
    poles.push({ re: Math.cos(a), im: Math.sin(a) });
  }
  return poles;
}

function prepare(p: BandpassParams): { omega: number; poles: { re: number; im: number }[] } {
  requireFinite('frequencyHz', p.frequencyHz);
  requirePositive('frequencyHz', p.frequencyHz, 'Hz');
  requirePositive('centreHz', p.centreHz, 'Hz');
  requirePositive('bandwidthHz', p.bandwidthHz, 'Hz');
  const f = p.frequencyHz;
  const omega = ((f - p.centreHz) * (f + p.centreHz)) / (p.bandwidthHz * f);
  return { omega, poles: lowPassPoles(p.order) };
}

/** Phase of the band-pass transmission, radians (0 at the centre, positive below it, negative above). Needs frequencyHz > 0. */
export function butterworthBandpassPhaseRad(p: BandpassParams): number {
  const { omega, poles } = prepare(p);
  let phase = 0;
  for (const q of poles) phase -= Math.atan2(omega - q.im, -q.re);
  return phase;
}

/** Group delay -d(phase)/d(omega) of the band-pass, seconds. Needs frequencyHz > 0. */
export function butterworthBandpassGroupDelayS(p: BandpassParams): number {
  const { omega, poles } = prepare(p);
  let sum = 0;
  for (const q of poles) {
    const d = omega - q.im;
    sum += -q.re / (q.re * q.re + d * d);
  }
  const ratio = p.centreHz / p.frequencyHz;
  return ((1 + ratio * ratio) * sum) / (2 * Math.PI * p.bandwidthHz);
}
