import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  besselBandstopPowerRatio,
  besselLowpassGroupDelayS,
  besselLowpassPhaseRad,
  besselLowpassPowerRatio,
  RftkDomainError,
} from '../src';

/**
 * Bessel orders 1 to 20. Bessel expected values come from validation/reference/bessel-mpmath.py
 * (60-digit evaluation of the reverse Bessel polynomial, no roots, nothing from rftk). Tolerances are those of the
 * existing Bessel rows: power rel 1e-10, phase 1e-9 on cos/sin, delay rel 1e-10.
 */
interface Row {
  w: number;
  p: number;
  c: number;
  s: number;
  tau: number;
}
const ref = JSON.parse(readFileSync(new URL('../validation/reference/bessel-mpmath-reference.json', import.meta.url), 'utf8')) as {
  n: number;
  norm: 'delay' | 'phase' | 'magnitude';
  rows: Row[];
}[];
const TAU_SCALE = 2 * Math.PI;
const NORMS = ['delay', 'phase', 'magnitude'] as const;

describe('Bessel low-pass, orders 1 to 20, all normalisations, against the 60-digit reference', () => {
  it('power, phase and group delay match at every order and normalisation', () => {
    expect(ref).toHaveLength(60);
    for (const c of ref) {
      for (const r of c.rows) {
        const q = { frequencyHz: r.w, cornerHz: 1, order: c.n, normalization: c.norm };
        const p = besselLowpassPowerRatio(q);
        const ph = besselLowpassPhaseRad(q);
        const tau = besselLowpassGroupDelayS(q) * TAU_SCALE;
        expect(Math.abs(p / r.p - 1), `p n=${c.n} ${c.norm} w=${r.w}`).toBeLessThan(1e-10);
        expect(Math.abs(Math.cos(ph) - r.c), `cos n=${c.n} ${c.norm} w=${r.w}`).toBeLessThan(1e-9);
        expect(Math.abs(Math.sin(ph) - r.s), `sin n=${c.n} ${c.norm} w=${r.w}`).toBeLessThan(1e-9);
        expect(Math.abs(tau / r.tau - 1), `tau n=${c.n} ${c.norm} w=${r.w}`).toBeLessThan(1e-10);
      }
    }
  });

  it('DC power is 1 within 1e-13 at every order (was 3e-11 at 13, 2e-9 at 15, 2e-7 at 20) and the corner is -3 dB for magnitude', () => {
    for (let n = 1; n <= 20; n++) {
      for (const normalization of NORMS) {
        const dc = besselLowpassPowerRatio({ frequencyHz: 0, cornerHz: 1, order: n, normalization });
        expect(Math.abs(dc - 1), `n=${n} ${normalization}`).toBeLessThan(1e-13);
      }
      const half = besselLowpassPowerRatio({ frequencyHz: 1, cornerHz: 1, order: n, normalization: 'magnitude' });
      expect(Math.abs(half / 0.5 - 1), `n=${n}`).toBeLessThan(1e-12);
    }
  });

  it('has no NaN or overflow at tiny, zero and huge frequency ratios at the order boundaries', () => {
    for (const n of [1, 12, 13, 20]) {
      for (const normalization of NORMS) {
        const q = { cornerHz: 1, order: n, normalization };
        expect(besselLowpassPowerRatio({ ...q, frequencyHz: 1e-300 })).toBeCloseTo(1, 12);
        expect(besselLowpassPowerRatio({ ...q, frequencyHz: 0 })).toBeCloseTo(1, 12);
        const huge = besselLowpassPowerRatio({ ...q, frequencyHz: 1e300 });
        expect(huge).toBeGreaterThanOrEqual(0);
        expect(huge).toBeLessThan(1e-100);
        expect(Number.isFinite(besselLowpassPhaseRad({ ...q, frequencyHz: 1e300 }))).toBe(true);
        expect(Number.isFinite(besselLowpassGroupDelayS({ ...q, frequencyHz: 1e300 }))).toBe(true);
        expect(Number.isFinite(besselLowpassPhaseRad({ ...q, frequencyHz: 1e-300 }))).toBe(true);
        // a tiny corner makes the ratio huge, a huge corner makes it tiny
        expect(besselLowpassPowerRatio({ ...q, frequencyHz: 1, cornerHz: 1e-300 })).toBeLessThan(1e-100);
        expect(besselLowpassPowerRatio({ ...q, frequencyHz: 1, cornerHz: 1e300 })).toBeCloseTo(1, 12);
      }
    }
  });

  it('rejects orders 0 and 21', () => {
    const ok = { frequencyHz: 1, cornerHz: 1, normalization: 'delay' as const };
    expect(() => besselLowpassPowerRatio({ ...ok, order: 0 })).toThrow(RftkDomainError);
    expect(() => besselLowpassPowerRatio({ ...ok, order: 21 })).toThrow(RftkDomainError);
  });
});

describe('Bessel band-stop, orders 1 to 20 (the order-12 cap is lifted)', () => {
  const base = { centreHz: 100, bandwidthHz: 20 };
  const omega = (f: number): number => (base.bandwidthHz * f) / Math.abs(base.centreHz ** 2 - f * f);
  it('equals the 60-digit low-pass reference at Omega = B f / |f0^2 - f^2| for every order and normalisation', () => {
    for (const c of ref) {
      for (const r of c.rows) {
        if (r.w === 0) continue;
        // pick f below the centre with Omega = r.w: B f = w (f0^2 - f^2)  ->  w f^2 + B f - w f0^2 = 0
        const f =
          (2 * r.w * base.centreHz ** 2) / (base.bandwidthHz + Math.sqrt(base.bandwidthHz ** 2 + 4 * r.w * r.w * base.centreHz ** 2));
        const got = besselBandstopPowerRatio({ ...base, frequencyHz: f, order: c.n, normalization: c.norm });
        // Omega recovered from f agrees with r.w to rounding; the power then follows the reference at r.w
        expect(Math.abs(omega(f) / r.w - 1)).toBeLessThan(1e-13);
        expect(Math.abs(got / r.p - 1), `n=${c.n} ${c.norm} w=${r.w}`).toBeLessThan(1e-10);
      }
    }
  });

  it('DC, far away, centre and edge cases, at orders 1, 12, 13 and 20', () => {
    for (const order of [1, 12, 13, 20]) {
      for (const normalization of NORMS) {
        const q = { ...base, order, normalization };
        expect(Math.abs(besselBandstopPowerRatio({ ...q, frequencyHz: 0 }) - 1)).toBeLessThan(1e-13);
        expect(besselBandstopPowerRatio({ ...q, frequencyHz: 1e-300 })).toBeCloseTo(1, 12);
        expect(besselBandstopPowerRatio({ ...q, frequencyHz: 1e300 })).toBeCloseTo(1, 12);
        expect(besselBandstopPowerRatio({ ...q, frequencyHz: 100 })).toBe(0);
        const near = besselBandstopPowerRatio({ ...q, frequencyHz: 100 * (1 + 1e-12) });
        expect(near).toBeGreaterThanOrEqual(0);
        expect(near).toBeLessThan(1e-3);
      }
    }
    expect(() => besselBandstopPowerRatio({ ...base, frequencyHz: 90, order: 21, normalization: 'phase' })).toThrow(RftkDomainError);
  });
});
