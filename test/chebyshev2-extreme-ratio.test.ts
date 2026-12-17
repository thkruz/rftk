import { describe, expect, it } from 'vitest';
import {
  chebyshevIIBandstopPowerRatio,
  chebyshevIILowpassGroupDelayS,
  chebyshevIILowpassPhaseRad,
  chebyshevIILowpassPowerRatio,
} from '../src';

/**
 * Chebyshev II low-pass at extreme frequency ratios (NaN for a ratio below about 1e-155 at order 1, 1e-77 at order 2,
 * 1e-31 at order 5 before the stable form). Expected values are limits and the restated closed form of the definition.
 */
describe('Chebyshev II low-pass: stable form at extreme frequency ratios', () => {
  const stop = (frequencyHz: number, order: number, edge = 1, stopbandDb = 40) => ({
    frequencyHz,
    stopbandEdgeHz: edge,
    order,
    stopbandDb,
  });
  it('is 1 (not NaN) far below the edge, from the reported 1e-150 down to 1e-300 and 0, for orders 1 to 30', () => {
    for (const n of [1, 2, 3, 5, 8, 12, 20, 30]) {
      for (const f of [1e-50, 1e-61, 1e-100, 1e-150, 1e-155, 1e-200, 1e-300, 5e-324, 0]) {
        const p = chebyshevIILowpassPowerRatio(stop(f, n));
        expect(Number.isNaN(p), `n=${n} f=${f}`).toBe(false);
        expect(p).toBeGreaterThan(1 - 1e-12);
        expect(p).toBeLessThanOrEqual(1);
      }
    }
    // tiny ratio made by a huge stop-band edge
    expect(chebyshevIILowpassPowerRatio(stop(1, 5, 1e300))).toBe(1);
  });

  it('is finite and inside the stop-band floor far above the edge, and 0 at a transmission zero', () => {
    for (const n of [1, 2, 5, 20]) {
      for (const f of [1e10, 1e100, 1e300]) {
        const p = chebyshevIILowpassPowerRatio(stop(f, n));
        // stop band: at most the 40 dB floor 1e-4 (odd orders go to 0)
        expect(p).toBeGreaterThanOrEqual(0);
        expect(p).toBeLessThanOrEqual(1.0001e-4);
      }
      expect(chebyshevIILowpassPowerRatio(stop(1, n))).toBeCloseTo(10 ** -4, 12);
    }
    // transmission zero of the order-3 filter at 1 / cos(pi / 6)
    expect(chebyshevIILowpassPowerRatio(stop(1 / Math.cos(Math.PI / 6), 3))).toBeLessThan(1e-28);
  });

  it('still matches the closed form eps^2 T^2 / (1 + eps^2 T^2) where that form is finite (order 5, 40 dB)', () => {
    const e2 = 1 / (10 ** 4 - 1);
    for (const w of [0.1, 0.5, 0.9, 1, 1.2, 3, 10, 1e3]) {
      const x = 1 / w;
      const t = x <= 1 ? Math.cos(5 * Math.acos(x)) : Math.cosh(5 * Math.acosh(x));
      const want = (e2 * t * t) / (1 + e2 * t * t);
      expect(Math.abs(chebyshevIILowpassPowerRatio(stop(w, 5)) - want)).toBeLessThan(1e-13);
    }
  });

  it('phase and group delay stay finite at tiny and huge ratios', () => {
    for (const f of [1e-300, 1e-150, 1e300]) {
      expect(Number.isFinite(chebyshevIILowpassPhaseRad(stop(f, 5)))).toBe(true);
      expect(Number.isFinite(chebyshevIILowpassGroupDelayS(stop(f, 5)))).toBe(true);
    }
  });

  it('band-stop agrees at tiny, zero and huge frequency and near the centre', () => {
    const q = { centreHz: 100, bandwidthHz: 20, order: 5, stopbandDb: 40 };
    expect(chebyshevIIBandstopPowerRatio({ ...q, frequencyHz: 1e-300 })).toBeCloseTo(1, 12);
    expect(chebyshevIIBandstopPowerRatio({ ...q, frequencyHz: 0 })).toBe(1);
    expect(chebyshevIIBandstopPowerRatio({ ...q, frequencyHz: 1e300 })).toBeCloseTo(1, 12);
    expect(Number.isNaN(chebyshevIIBandstopPowerRatio({ ...q, frequencyHz: 100 * (1 + 1e-12) }))).toBe(false);
  });
});
