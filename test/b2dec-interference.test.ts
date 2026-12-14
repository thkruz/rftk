import { describe, expect, it } from 'vitest';
import { interferencePowerInBandW } from '../src';

// Expected values: validation/benchmarks/link-b2dec.py (mpmath, 50 digits; numerical integration of a flat PSD for
// the interference cases). Sources: ITU-R SM.337-6 eq. (2); ITU Handbook on Satellite Communications (FSS), 3rd ed.
// 2002, sections 2.1.5.2, 2.3.4.1 to 2.3.4.3, relations (34) and (35). Derivations: docs/validation/derivations.md.

const M = 1e6;
const inBand = (powerW: number, ci: number, bi: number, cr: number, br: number) =>
  interferencePowerInBandW({
    interfererPowerW: powerW,
    interferer: { centerHz: ci * M, bandwidthHz: bi * M },
    receiver: { centerHz: cr * M, bandwidthHz: br * M },
  });

describe('B2 decision 2: interference power in band against numerical integration of a flat PSD', () => {
  it('interferencePowerInBandW: partial overlap (10 MHz at 100 MHz over a 4 MHz receiver at 103 MHz) passes 0.8 of 2 W, FDR 3.9794000867 dB', () => {
    expect(inBand(2, 100, 10, 103, 4)).toBeCloseTo(0.8, 12);
    expect(10 * Math.log10(2 / inBand(2, 100, 10, 103, 4))).toBeCloseTo(3.979400086720376, 10);
  });

  it('interferencePowerInBandW: partial overlap on the lower side (10 MHz at 100 MHz over 6 MHz at 96 MHz) passes 1.2 of 3 W', () => {
    expect(inBand(3, 100, 10, 96, 6)).toBeCloseTo(1.2, 12);
  });

  it('interferencePowerInBandW: full containment passes all power (2 MHz interferer inside an 8 MHz receiver) and a wide interferer passes the width ratio (5 of 20 MHz)', () => {
    expect(inBand(5, 100, 2, 101, 8)).toBeCloseTo(5, 12);
    expect(inBand(4, 100, 20, 100, 5)).toBeCloseTo(1, 12);
    expect(10 * Math.log10(4 / inBand(4, 100, 20, 100, 5))).toBeCloseTo(6.020599913279624, 10);
  });

  it('interferencePowerInBandW: no overlap (4 MHz at 100 MHz over 4 MHz at 110 MHz) passes exactly zero', () => {
    expect(inBand(1, 100, 4, 110, 4)).toBe(0);
  });
});
