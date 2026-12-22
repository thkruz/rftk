import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  downconvertIfFrequencyHz,
  downconvertInvertsSpectrum,
  effectiveLoFrequencyHz,
  imageFrequencyHz,
  loFrequencyErrorHz,
  mixerSidebandFrequencyHz,
  RftkDomainError,
  upconvertInvertsSpectrum,
} from '../src';

describe('mixer frequency plan [analytical]', () => {
  it('C-band down-conversion, low-side LO: RF 4.0 GHz, LO 5.15 GHz -> IF 1.15 GHz, inverted', () => {
    const p = { rfHz: 4.0e9, loHz: 5.15e9 };
    expect(downconvertIfFrequencyHz(p)).toBe(1.15e9);
    expect(downconvertInvertsSpectrum(p)).toBe(true);
  });
  it('Ku-band, LO below RF: RF 12.2 GHz, LO 10.6 GHz -> IF 1.6 GHz, not inverted', () => {
    const p = { rfHz: 12.2e9, loHz: 10.6e9 };
    expect(downconvertIfFrequencyHz(p)).toBeCloseTo(1.6e9, 0);
    expect(downconvertInvertsSpectrum(p)).toBe(false);
  });
  it('image is 2 LO - RF and lies on the other side of the LO at the same IF', () => {
    const rf = 12.2e9;
    const lo = 10.6e9;
    const image = imageFrequencyHz({ rfHz: rf, loHz: lo });
    expect(image).toBeCloseTo(9.0e9, 0);
    expect(downconvertIfFrequencyHz({ rfHz: image, loHz: lo })).toBeCloseTo(downconvertIfFrequencyHz({ rfHz: rf, loHz: lo }), 0);
    expect(downconvertInvertsSpectrum({ rfHz: image, loHz: lo })).toBe(!downconvertInvertsSpectrum({ rfHz: rf, loHz: lo }));
  });
  it('image symmetry: the image of the image is the RF, and RF/image straddle the LO equally', () => {
    fc.assert(
      fc.property(fc.double({ min: 1e8, max: 4e10, noNaN: true }), fc.double({ min: 1e8, max: 4e10, noNaN: true }), (rf, lo) => {
        fc.pre(2 * lo - rf > 1);
        const img = imageFrequencyHz({ rfHz: rf, loHz: lo });
        expect(Math.abs(imageFrequencyHz({ rfHz: img, loHz: lo }) - rf)).toBeLessThan(1e-3);
        expect(Math.abs(Math.abs(rf - lo) - Math.abs(img - lo))).toBeLessThan(1e-3);
      }),
    );
  });
  it('the two RF frequencies mapping to an IF are LO +/- IF (wanted and image)', () => {
    const lo = 10.6e9;
    const ifHz = 1.6e9;
    const up = mixerSidebandFrequencyHz({ ifHz, loHz: lo, sideband: 'upper' });
    const down = mixerSidebandFrequencyHz({ ifHz, loHz: lo, sideband: 'lower' });
    expect(up).toBeCloseTo(12.2e9, 0);
    expect(down).toBeCloseTo(9.0e9, 0);
    expect(down).toBeCloseTo(imageFrequencyHz({ rfHz: up, loHz: lo }), 0);
  });
  it('BUC up-conversion: IF 1.1 GHz with LO 5.3 GHz -> 6.4 GHz (upper, kept) or 4.2 GHz (lower, inverted)', () => {
    expect(mixerSidebandFrequencyHz({ ifHz: 1.1e9, loHz: 5.3e9, sideband: 'upper' })).toBeCloseTo(6.4e9, 0);
    expect(mixerSidebandFrequencyHz({ ifHz: 1.1e9, loHz: 5.3e9, sideband: 'lower' })).toBeCloseTo(4.2e9, 0);
    expect(upconvertInvertsSpectrum('upper')).toBe(false);
    expect(upconvertInvertsSpectrum('lower')).toBe(true);
  });
  it('mutation check: image as RF - 2 LO or LO - RF would not equal 9.0 GHz', () => {
    const image = imageFrequencyHz({ rfHz: 12.2e9, loHz: 10.6e9 });
    expect(Math.abs(image - 9.0e9)).toBeLessThan(1);
    expect(Math.abs(image - (12.2e9 - 2 * 10.6e9))).toBeGreaterThan(1e9);
    expect(Math.abs(image - (12.2e9 - 10.6e9))).toBeGreaterThan(1e9);
  });
  it('LO error: 1 ppm of 10.6 GHz is 10.6 kHz; effective LO adds it', () => {
    expect(loFrequencyErrorHz({ loHz: 10.6e9, fractionalError: 1e-6 })).toBeCloseTo(10600, 6);
    expect(effectiveLoFrequencyHz({ loHz: 10.6e9, fractionalError: -2e-12 })).toBeCloseTo(10.6e9 - 0.0212, 4);
  });
  it('mutation check: ppm not scaled (1 instead of 1e-6) would give 10.6 GHz error', () => {
    expect(loFrequencyErrorHz({ loHz: 10.6e9, fractionalError: 1e-6 })).toBeLessThan(1e5);
  });
  it('equal RF and LO: 0 Hz IF, no inversion', () => {
    expect(downconvertIfFrequencyHz({ rfHz: 5e9, loHz: 5e9 })).toBe(0);
    expect(downconvertInvertsSpectrum({ rfHz: 5e9, loHz: 5e9 })).toBe(false);
  });
  it('rejects invalid input', () => {
    expect(() => imageFrequencyHz({ rfHz: 11e9, loHz: 5e9 })).toThrow(RftkDomainError);
    expect(() => imageFrequencyHz({ rfHz: 10e9, loHz: 5e9 })).toThrow(RftkDomainError);
    expect(() => downconvertIfFrequencyHz({ rfHz: 0, loHz: 5e9 })).toThrow(RftkDomainError);
    expect(() => downconvertIfFrequencyHz({ rfHz: 1e9, loHz: -5e9 })).toThrow(RftkDomainError);
    expect(() => mixerSidebandFrequencyHz({ ifHz: 6e9, loHz: 5e9, sideband: 'lower' })).toThrow(RftkDomainError);
    expect(() => mixerSidebandFrequencyHz({ ifHz: 1e9, loHz: 5e9, sideband: 'both' as 'upper' })).toThrow(RftkDomainError);
    expect(() => upconvertInvertsSpectrum('x' as 'upper')).toThrow(RftkDomainError);
    expect(() => loFrequencyErrorHz({ loHz: 5e9, fractionalError: Number.NaN })).toThrow(RftkDomainError);
  });
});
