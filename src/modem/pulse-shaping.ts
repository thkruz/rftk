/**
 * Raised-cosine (RC) and root-raised-cosine (RRC) pulse shaping, matched-filter noise bandwidth and the
 * Es/N0 <-> C/N relations of a Nyquist-shaped carrier.
 *
 * Convention. A carrier of symbol rate Rs (symbols/s) and roll-off a in [0, 1] is shaped by a transmit RRC and
 * received through a matched RRC, so the end-to-end pulse spectrum is the raised cosine RC(f) (unit peak):
 *   RC(f) = 1                                            |f| <= (1 - a) Rs / 2
 *         = 0.5 [1 + cos(pi / (a Rs) (|f| - (1 - a) Rs / 2))]   (1 - a) Rs / 2 < |f| < (1 + a) Rs / 2
 *         = 0                                            |f| >= (1 + a) Rs / 2
 * RC meets the Nyquist criterion: sum_m RC(f + m Rs) = 1, so the pulse has zero intersymbol interference (ISI)
 * at the symbol instants. The power response of the matched RRC is RC(f); its amplitude response is sqrt(RC(f)).
 * Reference: Proakis and Salehi, Digital Communications, 5th ed., sec. 9.2 (raised cosine, eq. 9.2-26 to 9.2-27)
 * and sec. 10.1 for the matched filter; formulas below are re-derived, not copied.
 */
import { requireFinite, requireNonNegative, requirePositive, requireRange } from '../core/validate';

function requireRollOff(rollOff: number): void {
  requireRange('rollOff', rollOff, 0, 1, '');
}

/** Raised-cosine spectrum RC(f), unit peak (dimensionless). Offset from the carrier centre, either sign. */
export function raisedCosineSpectrum(params: { offsetHz: number; symbolRateHz: number; rollOff: number }): number {
  const { offsetHz, symbolRateHz, rollOff } = params;
  requireFinite('offsetHz', offsetHz);
  requirePositive('symbolRateHz', symbolRateHz, 'Hz');
  requireRollOff(rollOff);
  const a = Math.abs(offsetHz);
  const inner = ((1 - rollOff) * symbolRateHz) / 2;
  const outer = ((1 + rollOff) * symbolRateHz) / 2;
  // Roll-off 0 is the brick wall: its edge value is the midpoint 0.5, so the Nyquist sum stays 1 there too.
  if (rollOff === 0 && a === inner) return 0.5;
  if (a <= inner) return 1;
  if (a >= outer) return 0;
  return 0.5 * (1 + Math.cos((Math.PI / (rollOff * symbolRateHz)) * (a - inner)));
}

/** Root-raised-cosine amplitude response sqrt(RC(f)), unit peak. */
export function rootRaisedCosineSpectrum(params: { offsetHz: number; symbolRateHz: number; rollOff: number }): number {
  return Math.sqrt(raisedCosineSpectrum(params));
}

/**
 * Unit-energy RRC amplitude spectrum H(f) = sqrt(RC(f) / Rs), in 1/sqrt(Hz): the integral of |H|^2 over all
 * frequency is 1 (RC integrates to Rs).
 */
export function rootRaisedCosineUnitEnergySpectrum(params: { offsetHz: number; symbolRateHz: number; rollOff: number }): number {
  return Math.sqrt(raisedCosineSpectrum(params) / params.symbolRateHz);
}

function sinc(x: number): number {
  return x === 0 ? 1 : Math.sin(Math.PI * x) / (Math.PI * x);
}

/**
 * Raised-cosine impulse response p(t), unit peak at t = 0 and zero at every other multiple of the symbol
 * period 1/Rs: p = sinc(x) cos(pi a x) / (1 - (2 a x)^2), x = t Rs.
 */
export function raisedCosineImpulse(params: { timeS: number; symbolRateHz: number; rollOff: number }): number {
  const { timeS, symbolRateHz, rollOff } = params;
  requireFinite('timeS', timeS);
  requirePositive('symbolRateHz', symbolRateHz, 'Hz');
  requireRollOff(rollOff);
  const x = timeS * symbolRateHz;
  if (rollOff > 0 && Math.abs(Math.abs(2 * rollOff * x) - 1) < 1e-9) {
    return (Math.PI / 4) * sinc(1 / (2 * rollOff));
  }
  return (sinc(x) * Math.cos(Math.PI * rollOff * x)) / (1 - (2 * rollOff * x) ** 2);
}

/**
 * Unit-energy root-raised-cosine impulse response h(t) in 1/sqrt(s): the integral of h^2 dt is 1 and
 * the integral of h(t) h(t - k/Rs) dt is 0 for every non-zero integer k (zero ISI after the matched filter).
 *   h = sqrt(Rs) [sin(pi x (1 - a)) + 4 a x cos(pi x (1 + a))] / [pi x (1 - (4 a x)^2)], x = t Rs.
 */
export function rootRaisedCosineImpulse(params: { timeS: number; symbolRateHz: number; rollOff: number }): number {
  const { timeS, symbolRateHz, rollOff } = params;
  requireFinite('timeS', timeS);
  requirePositive('symbolRateHz', symbolRateHz, 'Hz');
  requireRollOff(rollOff);
  const x = timeS * symbolRateHz;
  const scale = Math.sqrt(symbolRateHz);
  const a = rollOff;
  if (Math.abs(x) < 1e-12) return scale * (1 - a + (4 * a) / Math.PI);
  if (a > 0 && Math.abs(Math.abs(4 * a * x) - 1) < 1e-9) {
    const arg = Math.PI / (4 * a);
    return scale * (a / Math.SQRT2) * ((1 + 2 / Math.PI) * Math.sin(arg) + (1 - 2 / Math.PI) * Math.cos(arg));
  }
  const num = Math.sin(Math.PI * x * (1 - a)) + 4 * a * x * Math.cos(Math.PI * x * (1 + a));
  return (scale * num) / (Math.PI * x * (1 - (4 * a * x) ** 2));
}

/** Occupied (null-to-null, two-sided) bandwidth of an RC/RRC-shaped carrier: Rs (1 + a), Hz. */
export function occupiedBandwidthHz(params: { symbolRateHz: number; rollOff: number }): number {
  requirePositive('symbolRateHz', params.symbolRateHz, 'Hz');
  requireRollOff(params.rollOff);
  return params.symbolRateHz * (1 + params.rollOff);
}

/** Symbol rate of a carrier of known occupied bandwidth and roll-off: B / (1 + a), Hz. */
export function symbolRateFromOccupiedBandwidthHz(params: { occupiedBandwidthHz: number; rollOff: number }): number {
  requirePositive('occupiedBandwidthHz', params.occupiedBandwidthHz, 'Hz');
  requireRollOff(params.rollOff);
  return params.occupiedBandwidthHz / (1 + params.rollOff);
}

/**
 * Equivalent noise bandwidth of the RRC matched filter, Hz: the integral of |H(f)|^2 = RC(f) over all f
 * (referred to unit peak) equals the symbol rate for every roll-off. Hence Es/N0 = C/(N0 Rs), whatever a is;
 * the occupied bandwidth Rs (1 + a) is not the noise bandwidth.
 */
export function matchedFilterNoiseBandwidthHz(params: { symbolRateHz: number; rollOff: number }): number {
  requirePositive('symbolRateHz', params.symbolRateHz, 'Hz');
  requireRollOff(params.rollOff);
  return params.symbolRateHz;
}

/**
 * Integral of RC(f) between two offsets from the carrier centre, Hz: the part of a flat noise or interference
 * density that passes the RRC matched filter (over the whole band it is Rs). Closed form per skirt segment.
 */
export function raisedCosinePowerIntegralHz(params: {
  lowOffsetHz: number;
  highOffsetHz: number;
  symbolRateHz: number;
  rollOff: number;
}): number {
  const { lowOffsetHz, highOffsetHz, symbolRateHz, rollOff } = params;
  requireFinite('lowOffsetHz', lowOffsetHz);
  requireFinite('highOffsetHz', highOffsetHz);
  if (highOffsetHz < lowOffsetHz) throw new RangeError('highOffsetHz must be >= lowOffsetHz');
  requirePositive('symbolRateHz', symbolRateHz, 'Hz');
  requireRollOff(rollOff);
  const flatEdge = ((1 - rollOff) * symbolRateHz) / 2;
  const skirt = rollOff * symbolRateHz;
  // Signed integral of RC from 0 to f.
  const fromCentre = (f: number): number => {
    const a = Math.abs(f);
    let g: number;
    if (a <= flatEdge) g = a;
    else if (skirt === 0 || a >= flatEdge + skirt) g = symbolRateHz / 2;
    else {
      const k = Math.PI / skirt;
      g = flatEdge + 0.5 * (a - flatEdge + Math.sin(k * (a - flatEdge)) / k);
    }
    return Math.sign(f) * g;
  };
  return fromCentre(highOffsetHz) - fromCentre(lowOffsetHz);
}

/**
 * Es/N0 (dB) from C/N (dB) measured in a stated noise bandwidth: Es/N0 = C/N x (B_noise / Rs).
 * Pass the bandwidth the C/N refers to; for a C/N taken in the RRC matched filter use matchedFilterNoiseBandwidthHz
 * (which is Rs, so the two are equal), never the occupied bandwidth or a fixed 1.2 factor.
 */
export function esN0DbFromCnDb(params: { cnDb: number; noiseBandwidthHz: number; symbolRateHz: number }): number {
  requireFinite('cnDb', params.cnDb);
  requirePositive('noiseBandwidthHz', params.noiseBandwidthHz, 'Hz');
  requirePositive('symbolRateHz', params.symbolRateHz, 'Hz');
  return params.cnDb + 10 * Math.log10(params.noiseBandwidthHz / params.symbolRateHz);
}

/** C/N (dB) in a stated noise bandwidth from Es/N0 (dB): the inverse of esN0DbFromCnDb. */
export function cnDbFromEsN0Db(params: { esN0Db: number; noiseBandwidthHz: number; symbolRateHz: number }): number {
  requireFinite('esN0Db', params.esN0Db);
  requirePositive('noiseBandwidthHz', params.noiseBandwidthHz, 'Hz');
  requirePositive('symbolRateHz', params.symbolRateHz, 'Hz');
  return params.esN0Db - 10 * Math.log10(params.noiseBandwidthHz / params.symbolRateHz);
}

/** Es/N0 (dB) from carrier power and noise density at the same reference plane: Es/N0 = C / (N0 Rs). */
export function esN0DbFromCarrierPower(params: { carrierPowerDbw: number; noiseDensityDbwPerHz: number; symbolRateHz: number }): number {
  requireFinite('carrierPowerDbw', params.carrierPowerDbw);
  requireFinite('noiseDensityDbwPerHz', params.noiseDensityDbwPerHz);
  requirePositive('symbolRateHz', params.symbolRateHz, 'Hz');
  return params.carrierPowerDbw - params.noiseDensityDbwPerHz - 10 * Math.log10(params.symbolRateHz);
}

/**
 * Eb/N0 (dB) from Es/N0 (dB): Eb = Es / (bits per symbol x code rate), the information bit. Coding only: framing
 * overhead (headers, pilots, outer code, padding) is not included, so for a framed standard such as DVB-S2 this is
 * about 0.03 to 0.05 dB too low. Use ebN0DbFromEsN0DbAtEfficiency with eta_tot (dvbS2SpectralEfficiency) there.
 */
export function ebN0DbFromEsN0Db(params: { esN0Db: number; bitsPerSymbol: number; codeRate: number }): number {
  requireFinite('esN0Db', params.esN0Db);
  requirePositive('bitsPerSymbol', params.bitsPerSymbol, 'bit/symbol');
  requireRange('codeRate', params.codeRate, Number.MIN_VALUE, 1, '');
  return params.esN0Db - 10 * Math.log10(params.bitsPerSymbol * params.codeRate);
}

/** Es/N0 (dB) from Eb/N0 (dB); inverse of ebN0DbFromEsN0Db. */
export function esN0DbFromEbN0Db(params: { ebN0Db: number; bitsPerSymbol: number; codeRate: number }): number {
  requireFinite('ebN0Db', params.ebN0Db);
  requirePositive('bitsPerSymbol', params.bitsPerSymbol, 'bit/symbol');
  requireRange('codeRate', params.codeRate, Number.MIN_VALUE, 1, '');
  return params.ebN0Db + 10 * Math.log10(params.bitsPerSymbol * params.codeRate);
}

/** Information bit rate, bit/s: Rs x bits per symbol x code rate. Coding only, no framing overhead (see informationRateBpsAtEfficiency). */
export function informationRateBps(params: { symbolRateHz: number; bitsPerSymbol: number; codeRate: number }): number {
  requireNonNegative('symbolRateHz', params.symbolRateHz, 'Hz');
  requirePositive('bitsPerSymbol', params.bitsPerSymbol, 'bit/symbol');
  requireRange('codeRate', params.codeRate, Number.MIN_VALUE, 1, '');
  return params.symbolRateHz * params.bitsPerSymbol * params.codeRate;
}

/**
 * Eb/N0 (dB) from Es/N0 (dB) given the total spectral efficiency eta_tot (information bits per symbol, framing
 * included): Eb/N0 = Es/N0 - 10 log10(eta_tot). ETSI EN 302 307-1 V1.4.1 Table 13 note.
 */
export function ebN0DbFromEsN0DbAtEfficiency(params: { esN0Db: number; spectralEfficiency: number }): number {
  requireFinite('esN0Db', params.esN0Db);
  requirePositive('spectralEfficiency', params.spectralEfficiency, 'bit/symbol');
  return params.esN0Db - 10 * Math.log10(params.spectralEfficiency);
}

/** Es/N0 (dB) from Eb/N0 (dB) given eta_tot; inverse of ebN0DbFromEsN0DbAtEfficiency. */
export function esN0DbFromEbN0DbAtEfficiency(params: { ebN0Db: number; spectralEfficiency: number }): number {
  requireFinite('ebN0Db', params.ebN0Db);
  requirePositive('spectralEfficiency', params.spectralEfficiency, 'bit/symbol');
  return params.ebN0Db + 10 * Math.log10(params.spectralEfficiency);
}

/** Information bit rate, bit/s, given eta_tot (framing included): Rs x eta_tot. */
export function informationRateBpsAtEfficiency(params: { symbolRateHz: number; spectralEfficiency: number }): number {
  requireNonNegative('symbolRateHz', params.symbolRateHz, 'Hz');
  requirePositive('spectralEfficiency', params.spectralEfficiency, 'bit/symbol');
  return params.symbolRateHz * params.spectralEfficiency;
}
