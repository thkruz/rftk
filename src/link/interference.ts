/**
 * Interference falling in a receiver passband and carrier-to-(noise + interference).
 * Frequencies in Hz, powers in W (linear) unless the name carries a dB unit. Reference plane: the caller states
 * it; carrier, noise and interference must all be taken at the same plane.
 */
import { BOLTZMANN_J_PER_K } from '../core/constants';
import { RftkDomainError, requireFinite, requireNonNegative, requirePositive } from '../core/validate';

export interface SpectralBand {
  /** Centre frequency, Hz. */
  centerHz: number;
  /** Occupied (flat-spectrum) bandwidth, Hz. 0 is an unmodulated carrier (a single spectral line). */
  bandwidthHz: number;
}

function checkBand(name: string, b: SpectralBand): void {
  requireFinite(`${name}.centerHz`, b.centerHz);
  requireNonNegative(`${name}.bandwidthHz`, b.bandwidthHz, 'Hz');
}

/** Width, Hz, of the frequency interval common to two bands (0 if they do not overlap). */
export function spectralOverlapHz(a: SpectralBand, b: SpectralBand): number {
  checkBand('a', a);
  checkBand('b', b);
  const low = Math.max(a.centerHz - a.bandwidthHz / 2, b.centerHz - b.bandwidthHz / 2);
  const high = Math.min(a.centerHz + a.bandwidthHz / 2, b.centerHz + b.bandwidthHz / 2);
  return Math.max(0, high - low);
}

/**
 * Power, W, of an interferer that falls inside a receiver passband. The interferer's power is spread uniformly
 * over its bandwidth (flat power spectral density, P/B), so the in-band power is (P/B) x overlap.
 * Derived from ITU-R SM.337-6 equation (2) (frequency-dependent rejection, the ratio of the interferer power to
 * the power passed by the receiver) for a flat PSD and a unit-gain brick-wall receiver; see
 * docs/validation/derivations.md.
 * A zero-bandwidth interferer is one spectral line: all of its power counts if the line lies inside the passband
 * (closed interval), none otherwise. The receiver passband is an ideal brick-wall filter; the caller applies any
 * selectivity (adjacent-channel rejection) separately.
 */
export function interferencePowerInBandW(params: { interfererPowerW: number; interferer: SpectralBand; receiver: SpectralBand }): number {
  requireNonNegative('interfererPowerW', params.interfererPowerW, 'W');
  checkBand('interferer', params.interferer);
  checkBand('receiver', params.receiver);
  const { interferer, receiver } = params;
  if (interferer.bandwidthHz === 0) {
    const inside = Math.abs(interferer.centerHz - receiver.centerHz) <= receiver.bandwidthHz / 2;
    return inside ? params.interfererPowerW : 0;
  }
  return (params.interfererPowerW * spectralOverlapHz(interferer, receiver)) / interferer.bandwidthHz;
}

/**
 * Carrier to noise-plus-interference, linear power ratio: C / (N + sum of I). All powers in W at one plane and
 * in the same bandwidth. Independent noise and interference powers add.
 */
export function carrierToNoisePlusInterference(params: { carrierW: number; noiseW: number; interferenceW?: readonly number[] }): number {
  requireNonNegative('carrierW', params.carrierW, 'W');
  requireNonNegative('noiseW', params.noiseW, 'W');
  let total = params.noiseW;
  for (const i of params.interferenceW ?? []) {
    requireNonNegative('interferenceW', i, 'W');
    total += i;
  }
  if (total === 0) throw new RftkDomainError('noise plus interference is zero: C/(N+I) is undefined');
  return params.carrierW / total;
}

/** C/(N+I) in dB, same inputs as {@link carrierToNoisePlusInterference}. */
export function carrierToNoisePlusInterferenceDb(params: { carrierW: number; noiseW: number; interferenceW?: readonly number[] }): number {
  requirePositive('carrierW', params.carrierW, 'W');
  return 10 * Math.log10(carrierToNoisePlusInterference(params));
}

/**
 * Interference expressed as an equivalent noise temperature, K: Ti = P / (k B), the temperature of a thermal noise
 * source that delivers the interference power `interferencePowerW` in the bandwidth `bandwidthHz` (flat power
 * spectral density P/B, so Ti = (P/B)/k). Source: ITU-R P.372 section 1.2.1 eq. (2), pn = k T b, solved for T.
 * Derivation: docs/validation/derivations.md#noise-temperature-rise.
 */
export function interferenceNoiseTemperatureK(params: { interferencePowerW: number; bandwidthHz: number }): number {
  requireNonNegative('interferencePowerW', params.interferencePowerW, 'W');
  requirePositive('bandwidthHz', params.bandwidthHz, 'Hz');
  return params.interferencePowerW / (BOLTZMANN_J_PER_K * params.bandwidthHz);
}

/**
 * Fractional increase of the system noise temperature caused by an interference source, Delta T / T = Ti / Tsys,
 * dimensionless. The system temperature is the one without the interference. Both temperatures must be at the same
 * plane. Any coordination threshold is a regulatory policy value and stays with the caller. Throws for Tsys <= 0 or Ti < 0.
 */
export function deltaTOverT(params: { interferenceTemperatureK: number; systemTemperatureK: number }): number {
  requireNonNegative('interferenceTemperatureK', params.interferenceTemperatureK, 'K');
  requirePositive('systemTemperatureK', params.systemTemperatureK, 'K');
  return params.interferenceTemperatureK / params.systemTemperatureK;
}
