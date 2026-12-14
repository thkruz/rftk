import { describe, expect, it } from 'vitest';
import {
  downconvertIfFrequencyHz,
  downconvertInvertsSpectrum,
  effectiveLoFrequencyHz,
  eirpDbw,
  imageFrequencyHz,
  loFrequencyErrorHz,
  mixerSidebandFrequencyHz,
  RftkDomainError,
  spectralOverlapHz,
  upconvertInvertsSpectrum,
} from '../src';

// Published: NAWCWD TP 8347 4th ed. p. 5-2.1/5-7.3 (low-side mixing, 8.5 and 9.5 GHz RF with a 6 GHz LO),
// p. 4-2.2 (EIRP in dBm = Pt + Gt, 50 + 10 = 60 dBm); NEETS Module 12 Fig. 1-18 and ch. 1 (heterodyne sum and
// difference, 100 kHz carrier with 5 kHz: 95 and 105 kHz); NEETS Module 17 ch. 2 (an image differs from the tuned
// frequency by twice the IF). Analytical values from validation/benchmarks/link-core-p2.py.

describe('P2 mixers: frequency plan', () => {
  it('downconvertIfFrequencyHz: TP 8347 p. 5-7.3 prints IF = RF - LO = 8.5 - 6 = 2.5 GHz and 9.5 - 6 = 3.5 GHz', () => {
    expect(downconvertIfFrequencyHz({ rfHz: 8.5e9, loHz: 6e9 })).toBe(2.5e9);
    expect(downconvertIfFrequencyHz({ rfHz: 9.5e9, loHz: 6e9 })).toBe(3.5e9);
  });

  it('downconvertIfFrequencyHz: NEETS 12 Fig. 1-18 difference of 10 Hz and 11 Hz is 1 Hz, in either order; equal inputs give 0 Hz', () => {
    expect(downconvertIfFrequencyHz({ rfHz: 11, loHz: 10 })).toBe(1);
    expect(downconvertIfFrequencyHz({ rfHz: 10, loHz: 11 })).toBe(1);
    expect(downconvertIfFrequencyHz({ rfHz: 5e9, loHz: 5e9 })).toBe(0);
  });

  it('downconvertIfFrequencyHz: zero, negative and NaN frequencies throw', () => {
    expect(() => downconvertIfFrequencyHz({ rfHz: 0, loHz: 1e9 })).toThrow(RftkDomainError);
    expect(() => downconvertIfFrequencyHz({ rfHz: 1e9, loHz: -1 })).toThrow(RftkDomainError);
    expect(() => downconvertIfFrequencyHz({ rfHz: Number.NaN, loHz: 1e9 })).toThrow(RftkDomainError);
  });

  it('downconvertInvertsSpectrum: RF 4 GHz under LO 5.15 GHz gives IF = LO - RF, which falls as RF rises, so it inverts; RF above LO does not', () => {
    // Derived from IF = |RF - LO|: d(IF)/d(RF) = -1 when LO > RF, +1 when RF > LO.
    expect(downconvertInvertsSpectrum({ rfHz: 4e9, loHz: 5.15e9 })).toBe(true);
    expect(downconvertInvertsSpectrum({ rfHz: 8.5e9, loHz: 6e9 })).toBe(false);
    const ifAt = (rf: number) => downconvertIfFrequencyHz({ rfHz: rf, loHz: 5.15e9 });
    expect(ifAt(4.0e9) > ifAt(4.1e9)).toBe(true); // slope -1 on the inverting side
    const ifHigh = (rf: number) => downconvertIfFrequencyHz({ rfHz: rf, loHz: 6e9 });
    expect(ifHigh(8.5e9) < ifHigh(8.6e9)).toBe(true); // slope +1 on the non-inverting side
  });

  it('downconvertInvertsSpectrum: RF equal to LO is not inverted, invalid frequencies throw', () => {
    expect(downconvertInvertsSpectrum({ rfHz: 6e9, loHz: 6e9 })).toBe(false);
    expect(() => downconvertInvertsSpectrum({ rfHz: 0, loHz: 6e9 })).toThrow(RftkDomainError);
    expect(() => downconvertInvertsSpectrum({ rfHz: 6e9, loHz: Number.NaN })).toThrow(RftkDomainError);
  });

  it('imageFrequencyHz: NEETS 17 says the image lies twice the IF from the tuned frequency: RF 8.5 GHz, LO 6 GHz, IF 2.5 GHz gives 3.5 GHz', () => {
    expect(imageFrequencyHz({ rfHz: 8.5e9, loHz: 6e9 })).toBe(3.5e9);
    expect(8.5e9 - imageFrequencyHz({ rfHz: 8.5e9, loHz: 6e9 })).toBe(2 * 2.5e9);
    expect(imageFrequencyHz({ rfHz: 4e9, loHz: 5.15e9 })).toBeCloseTo(6.3e9, 0);
  });

  it('imageFrequencyHz: the image of the image is the RF, and equal RF and LO give the LO itself', () => {
    expect(imageFrequencyHz({ rfHz: imageFrequencyHz({ rfHz: 8.5e9, loHz: 6e9 }), loHz: 6e9 })).toBe(8.5e9);
    expect(imageFrequencyHz({ rfHz: 6e9, loHz: 6e9 })).toBe(6e9);
  });

  it('imageFrequencyHz: RF at or above twice the LO has no positive image and throws, invalid input throws', () => {
    expect(() => imageFrequencyHz({ rfHz: 12e9, loHz: 6e9 })).toThrow(RftkDomainError);
    expect(() => imageFrequencyHz({ rfHz: 13e9, loHz: 6e9 })).toThrow(RftkDomainError);
    expect(imageFrequencyHz({ rfHz: 11.999e9, loHz: 6e9 })).toBeCloseTo(1e6, 0);
    expect(() => imageFrequencyHz({ rfHz: Number.NaN, loHz: 6e9 })).toThrow(RftkDomainError);
  });

  it('mixerSidebandFrequencyHz: NEETS 12 prints a 100 kHz carrier with 5 kHz giving 105 kHz upper and 95 kHz lower side frequencies', () => {
    expect(mixerSidebandFrequencyHz({ ifHz: 5e3, loHz: 100e3, sideband: 'upper' })).toBe(105e3);
    expect(mixerSidebandFrequencyHz({ ifHz: 5e3, loHz: 100e3, sideband: 'lower' })).toBe(95e3);
  });

  it('mixerSidebandFrequencyHz: NEETS 12 Fig. 1-18 sum of 10 Hz and 11 Hz is 21 Hz (IF 11 on LO 10); lower sideband at IF = LO is rejected', () => {
    expect(mixerSidebandFrequencyHz({ ifHz: 11, loHz: 10, sideband: 'upper' })).toBe(21);
    expect(() => mixerSidebandFrequencyHz({ ifHz: 10, loHz: 10, sideband: 'lower' })).toThrow(RftkDomainError);
    expect(() => mixerSidebandFrequencyHz({ ifHz: 11, loHz: 10, sideband: 'lower' })).toThrow(RftkDomainError);
    expect(mixerSidebandFrequencyHz({ ifHz: 1.1e9, loHz: 5.3e9, sideband: 'upper' })).toBeCloseTo(6.4e9, 0);
  });

  it('mixerSidebandFrequencyHz: an unknown sideband name and non-positive frequencies throw', () => {
    expect(() => mixerSidebandFrequencyHz({ ifHz: 1, loHz: 10, sideband: 'middle' as 'upper' })).toThrow(RftkDomainError);
    expect(() => mixerSidebandFrequencyHz({ ifHz: 0, loHz: 10, sideband: 'upper' })).toThrow(RftkDomainError);
    expect(() => mixerSidebandFrequencyHz({ ifHz: 1, loHz: -10, sideband: 'upper' })).toThrow(RftkDomainError);
  });

  it('upconvertInvertsSpectrum: the lower sideband LO - IF falls as IF rises, so it inverts; the upper sideband LO + IF does not', () => {
    // Derived from f_RF = LO +/- IF: d(f_RF)/d(IF) = -1 for the lower, +1 for the upper sideband.
    expect(upconvertInvertsSpectrum('lower')).toBe(true);
    expect(upconvertInvertsSpectrum('upper')).toBe(false);
    const f = (ifHz: number, sideband: 'upper' | 'lower') => mixerSidebandFrequencyHz({ ifHz, loHz: 5.3e9, sideband });
    expect(f(1.2e9, 'lower') < f(1.1e9, 'lower')).toBe(true);
    expect(f(1.2e9, 'upper') > f(1.1e9, 'upper')).toBe(true);
    expect(() => upconvertInvertsSpectrum('middle' as 'upper')).toThrow(RftkDomainError);
  });

  it('loFrequencyErrorHz: 1 ppm of 10.6 GHz is 10.6 kHz and -2.5 ppm of 12.8 GHz is -32 kHz (ppm = 1e-6 of the LO)', () => {
    expect(loFrequencyErrorHz({ loHz: 10.6e9, fractionalError: 1e-6 })).toBeCloseTo(10600, 6);
    expect(loFrequencyErrorHz({ loHz: 12.8e9, fractionalError: -2.5e-6 })).toBeCloseTo(-32000, 6);
    expect(loFrequencyErrorHz({ loHz: 10.6e9, fractionalError: 0 })).toBe(0);
  });

  it('loFrequencyErrorHz: non-positive LO and non-finite error throw', () => {
    expect(() => loFrequencyErrorHz({ loHz: 0, fractionalError: 1e-6 })).toThrow(RftkDomainError);
    expect(() => loFrequencyErrorHz({ loHz: 1e9, fractionalError: Number.NaN })).toThrow(RftkDomainError);
    expect(() => loFrequencyErrorHz({ loHz: 1e9, fractionalError: Number.POSITIVE_INFINITY })).toThrow(RftkDomainError);
  });

  it('effectiveLoFrequencyHz: LO plus fractional error times LO, 10.6 GHz at 1 ppm is 10600010600 Hz, zero error leaves the LO unchanged', () => {
    expect(effectiveLoFrequencyHz({ loHz: 10.6e9, fractionalError: 1e-6 })).toBeCloseTo(10_600_010_600, 4);
    expect(effectiveLoFrequencyHz({ loHz: 10.6e9, fractionalError: 0 })).toBe(10.6e9);
    expect(() => effectiveLoFrequencyHz({ loHz: -1, fractionalError: 0 })).toThrow(RftkDomainError);
  });
});

describe('NIST 2683 Eq. (1) worked examples: f_off = (f_meas - f_nom) / f_nom', () => {
  // Expected values typed from M. A. Lombardi, NIST 2683, section 3 (p. 6): "if f_off is 1e-6 then the frequency offset
  // would be 1 Hz for an oscillator with a nominal frequency of 1 MHz, or 10 Hz for an oscillator with a nominal
  // frequency of 10 MHz". Eq. (1) solved for f_meas gives f_nom + f_off f_nom. Not computed with rftk.
  it('NIST 2683 example: f_off = 1e-6 is 1 Hz at a nominal 1 MHz', () => {
    expect(loFrequencyErrorHz({ loHz: 1e6, fractionalError: 1e-6 })).toBeCloseTo(1, 9);
    expect(effectiveLoFrequencyHz({ loHz: 1e6, fractionalError: 1e-6 })).toBeCloseTo(1_000_001, 6);
  });
  it('NIST 2683 example: f_off = 1e-6 is 10 Hz at a nominal 10 MHz', () => {
    expect(loFrequencyErrorHz({ loHz: 10e6, fractionalError: 1e-6 })).toBeCloseTo(10, 9);
    expect(effectiveLoFrequencyHz({ loHz: 10e6, fractionalError: 1e-6 })).toBeCloseTo(10_000_010, 6);
  });
  it('NIST 2683 Eq. (1) round trip: (f_meas - f_nom) / f_nom recovers f_off from the effective LO', () => {
    const fOff = 3.5e-7;
    const fMeas = effectiveLoFrequencyHz({ loHz: 10e6, fractionalError: fOff });
    // 10 MHz x 3.5e-7 = 3.5 Hz, so f_meas = 10 000 003.5 Hz (hand arithmetic)
    expect(fMeas).toBeCloseTo(10_000_003.5, 6);
    expect((fMeas - 10e6) / 10e6).toBeCloseTo(fOff, 13);
  });
});

describe('P2 link: EIRP and spectral overlap', () => {
  it('eirpDbw: TP 8347 p. 4-2.2 prints Pt 100 W (50 dBm) with Gt 10 dB giving EIRP 60 dBm, which is 30 dBW', () => {
    expect(eirpDbw({ txPowerDbw: 20, antennaGainDbi: 10 })).toBe(30);
  });

  it('eirpDbw: feed losses subtract, 20 dBW with 45 dBi and 5 dB of loss is 60 dBW (TP 8347 p. 4-3.9 combines cable loss into gain)', () => {
    expect(eirpDbw({ txPowerDbw: 20, antennaGainDbi: 45, lossesDb: 5 })).toBe(60);
    expect(eirpDbw({ txPowerDbw: 20, antennaGainDbi: 45, lossesDb: 0 })).toBe(65);
    expect(eirpDbw({ txPowerDbw: -10, antennaGainDbi: -1, lossesDb: 2 })).toBe(-13);
  });

  it('eirpDbw: negative losses and non-finite inputs throw', () => {
    expect(() => eirpDbw({ txPowerDbw: 20, antennaGainDbi: 10, lossesDb: -1 })).toThrow(RftkDomainError);
    expect(() => eirpDbw({ txPowerDbw: Number.NaN, antennaGainDbi: 10 })).toThrow(RftkDomainError);
    expect(() => eirpDbw({ txPowerDbw: 20, antennaGainDbi: Number.POSITIVE_INFINITY })).toThrow(RftkDomainError);
  });

  it('spectralOverlapHz: the intersection of 8..12 MHz and 10..16 MHz is 2 MHz, symmetric; disjoint and touching bands give 0', () => {
    const a = { centerHz: 10e6, bandwidthHz: 4e6 };
    const b = { centerHz: 13e6, bandwidthHz: 6e6 };
    expect(spectralOverlapHz(a, b)).toBe(2e6);
    expect(spectralOverlapHz(b, a)).toBe(2e6);
    expect(spectralOverlapHz(a, { centerHz: 20e6, bandwidthHz: 2e6 })).toBe(0);
    expect(spectralOverlapHz(a, { centerHz: 14e6, bandwidthHz: 4e6 })).toBe(0);
  });

  it('spectralOverlapHz: a contained band overlaps by its own width, a zero-width band overlaps by 0, invalid bands throw', () => {
    const wide = { centerHz: 100e6, bandwidthHz: 10e6 };
    expect(spectralOverlapHz(wide, { centerHz: 101e6, bandwidthHz: 2e6 })).toBe(2e6);
    expect(spectralOverlapHz(wide, { centerHz: 100e6, bandwidthHz: 0 })).toBe(0);
    expect(() => spectralOverlapHz({ centerHz: 1, bandwidthHz: -1 }, wide)).toThrow(RftkDomainError);
    expect(() => spectralOverlapHz({ centerHz: Number.NaN, bandwidthHz: 1 }, wide)).toThrow(RftkDomainError);
  });
});
