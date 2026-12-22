import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  eLayerBasicMufMHzP533,
  eLayerScreeningFrequencyMHzP533,
  f2BasicMufP533,
  f2MirrorHeightKmP533,
  hopElevationAngleDegP533,
  incidenceAngleDegP533,
  ionosphericSupportProbabilityP533,
  P533_E_MODE_MIRROR_HEIGHT_KM,
  P533_EARTH_RADIUS_KM,
  RftkDomainError,
  verticalEquivalentFrequencyMHzP533,
} from '../src/index';

type Geo = { d: number; h: number; elevationDeg: string; incidenceDeg: string };
type Muf = {
  foF2: number;
  foE: number;
  m3000: number;
  fH: number;
  d: number;
  mufMHz: string;
  b: string;
  dMaxKm: string;
  cd: string;
  c3000: string;
};
const ref = JSON.parse(readFileSync(new URL('../validation/reference/p533-hf-skywave-reference.json', import.meta.url), 'utf8')) as {
  geometry: Geo[];
  f2muf: Muf[];
};
const rel = (a: number, b: number) => Math.abs(a - b) / Math.max(Math.abs(b), 1e-300);

describe('ITU-R P.533-14 hop geometry (equations 1, 11, 12, 13, 22)', () => {
  it('elevation angle (13) and incidence angle (12) match vector geometry at 40 digits (30 cases, 200 to 4500 km)', () => {
    for (const c of ref.geometry) {
      const e = hopElevationAngleDegP533(c.d, c.h);
      expect(Math.abs(e - Number(c.elevationDeg)), `elevation d=${c.d} h=${c.h}`).toBeLessThan(1e-11);
      expect(Math.abs(incidenceAngleDegP533(e, c.h) - Number(c.incidenceDeg)), `incidence d=${c.d} h=${c.h}`).toBeLessThan(1e-11);
    }
  });
  it('flat-limit and hand values: a short hop is near vertical and a 1000 km E hop has Delta = 10.05 deg and i = 75.5 deg', () => {
    expect(hopElevationAngleDegP533(1, 110)).toBeGreaterThan(89.5);
    // 1000 km hop, h = 110 km: Delta = arctan(12.7149 - 0.98303 x 12.7545) = 10.0 deg (13), i = arcsin(0.98303 cos Delta) = 75.5 deg by hand
    const e = hopElevationAngleDegP533(1000, 110);
    expect(e).toBeCloseTo(10.05, 0);
    expect(incidenceAngleDegP533(e, 110)).toBeCloseTo(75.5, 0);
    expect(P533_EARTH_RADIUS_KM).toBe(6371);
    expect(P533_E_MODE_MIRROR_HEIGHT_KM).toBe(110);
  });
  it('E basic MUF (1) equals foE sec i, E screening frequency (11) equals 1.05 foE sec i and f cos i (22) inverts it', () => {
    for (const c of ref.geometry.filter((g) => g.h === 110)) {
      const sec = 1 / Math.cos((Number(c.incidenceDeg) * Math.PI) / 180);
      expect(rel(eLayerBasicMufMHzP533(2.5, c.d), 2.5 * sec)).toBeLessThan(1e-12);
      expect(rel(eLayerScreeningFrequencyMHzP533(2.5, Number(c.elevationDeg)), 1.05 * 2.5 * sec)).toBeLessThan(1e-12);
      expect(rel(verticalEquivalentFrequencyMHzP533(eLayerBasicMufMHzP533(2.5, c.d), Number(c.incidenceDeg)), 2.5)).toBeLessThan(1e-12);
    }
  });
  it('rejects hop lengths and angles outside the geometry', () => {
    expect(() => hopElevationAngleDegP533(0, 110)).toThrow(RftkDomainError);
    expect(() => hopElevationAngleDegP533(20100, 110)).toThrow(RftkDomainError);
    expect(() => hopElevationAngleDegP533(1000, -1)).toThrow(RftkDomainError);
    expect(() => incidenceAngleDegP533(91, 110)).toThrow(RftkDomainError);
    expect(() => verticalEquivalentFrequencyMHzP533(10, 95)).toThrow(RftkDomainError);
    expect(() => eLayerBasicMufMHzP533(0, 1000)).toThrow(RftkDomainError);
  });
});

describe('ITU-R P.533-14 F2-layer basic MUF (equations 2 to 6)', () => {
  it('equation 3 to 6 match the 40-digit transcription (40 seeded cases)', () => {
    for (const c of ref.f2muf) {
      const r = f2BasicMufP533({ foF2MHz: c.foF2, foEMHz: c.foE, m3000F2: c.m3000, gyrofrequencyMHz: c.fH, hopLengthKm: c.d });
      expect(rel(r.mufMHz, Number(c.mufMHz)), 'muf').toBeLessThan(1e-12);
      expect(rel(r.b, Number(c.b)), 'B').toBeLessThan(1e-13);
      expect(rel(r.dMaxKm, Number(c.dMaxKm)), 'dmax').toBeLessThan(1e-11);
      expect(Math.abs(r.cd - Number(c.cd)), 'Cd').toBeLessThan(1e-12);
      expect(rel(r.c3000, Number(c.c3000)), 'C3000').toBeLessThan(1e-11);
    }
  });
  it('limits of the printed polynomial: d = 0 gives foF2 + fH/2 and d = d_max gives [1 + (B - 1)/C3000] foF2', () => {
    const p = { foF2MHz: 9, foEMHz: 3, m3000F2: 3.2, gyrofrequencyMHz: 1.3 };
    const v = f2BasicMufP533({ ...p, hopLengthKm: 0 });
    expect(Math.abs(v.mufMHz - (9 + 0.65))).toBeLessThan(1e-12);
    const w = f2BasicMufP533({ ...p, hopLengthKm: v.dMaxKm });
    expect(rel(w.mufMHz, (1 + (w.b - 1) / w.c3000) * 9)).toBeLessThan(1e-14);
  });
  it('mirror height equation 2: 1490/M - 176, capped at 500 km', () => {
    expect(f2MirrorHeightKmP533(3.5)).toBeCloseTo(1490 / 3.5 - 176, 12);
    expect(f2MirrorHeightKmP533(2)).toBe(500);
    expect(() => f2MirrorHeightKmP533(0)).toThrow(RftkDomainError);
  });
  it('rejects hop lengths beyond d_max and non-positive inputs', () => {
    const p = { foF2MHz: 9, foEMHz: 3, m3000F2: 3.2, gyrofrequencyMHz: 1.3 };
    const dmax = f2BasicMufP533({ ...p, hopLengthKm: 0 }).dMaxKm;
    expect(() => f2BasicMufP533({ ...p, hopLengthKm: dmax + 1 })).toThrow(RftkDomainError);
    expect(() => f2BasicMufP533({ ...p, hopLengthKm: -1 })).toThrow(RftkDomainError);
    expect(() => f2BasicMufP533({ ...p, foF2MHz: 0, hopLengthKm: 0 })).toThrow(RftkDomainError);
  });
});

describe('ITU-R P.533-14 probability of ionospheric support (equations 9 and 10)', () => {
  const base = { mufMedianMHz: 14, lowerDecileRatio: 0.85, upperDecileRatio: 1.2 };
  it('hits the defined deciles: 0.5 at MUF(50), 0.9 at MUF(90) = delta_l MUF(50) and 0.1 at MUF(10) = delta_u MUF(50)', () => {
    expect(Math.abs(ionosphericSupportProbabilityP533({ ...base, frequencyMHz: 14 }) - 0.5)).toBeLessThan(1e-15);
    expect(Math.abs(ionosphericSupportProbabilityP533({ ...base, frequencyMHz: 14 * 0.85 }) - 0.9)).toBeLessThan(1e-15);
    expect(Math.abs(ionosphericSupportProbabilityP533({ ...base, frequencyMHz: 14 * 1.2 }) - 0.1)).toBeLessThan(1e-15);
    for (const { dl, du } of [
      { dl: 0.95, du: 1.05 },
      { dl: 0.7, du: 1.4 },
    ]) {
      const p = { mufMedianMHz: 10, lowerDecileRatio: dl, upperDecileRatio: du };
      expect(Math.abs(ionosphericSupportProbabilityP533({ ...p, frequencyMHz: 10 * dl }) - 0.9)).toBeLessThan(1e-15);
      expect(Math.abs(ionosphericSupportProbabilityP533({ ...p, frequencyMHz: 10 * du }) - 0.1)).toBeLessThan(1e-15);
    }
  });
  it('applies the stated limits: 1 well below MUF(50), 0 well above, and is monotone decreasing in f', () => {
    expect(ionosphericSupportProbabilityP533({ ...base, frequencyMHz: 1 })).toBe(1);
    expect(ionosphericSupportProbabilityP533({ ...base, frequencyMHz: 100 })).toBe(0);
    let prev = 1;
    for (let f = 2; f <= 30; f += 0.5) {
      const p = ionosphericSupportProbabilityP533({ ...base, frequencyMHz: f });
      expect(p).toBeLessThanOrEqual(prev + 1e-15);
      prev = p;
    }
  });
  it('matches hand values: f = 0.5 MUF(50) with delta_l = 0.85 gives 1.3 - 0.8/(1 + 0.5/0.15) = 1 (cap), f = 1.1 MUF(50) gives 0.8/1.5 - 0.3', () => {
    expect(ionosphericSupportProbabilityP533({ ...base, frequencyMHz: 7 })).toBe(1);
    expect(Math.abs(ionosphericSupportProbabilityP533({ ...base, frequencyMHz: 15.4 }) - (0.8 / 1.5 - 0.3))).toBeLessThan(1e-14);
    expect(Math.abs(ionosphericSupportProbabilityP533({ ...base, frequencyMHz: 12.6 }) - (1.3 - 0.8 / (1 + 0.1 / 0.15)))).toBeLessThan(
      1e-14,
    );
  });
  it('requires decile ratios with delta_l < 1 < delta_u (no defaults)', () => {
    expect(() => ionosphericSupportProbabilityP533({ ...base, frequencyMHz: 10, lowerDecileRatio: 1.1 })).toThrow(RftkDomainError);
    expect(() => ionosphericSupportProbabilityP533({ ...base, frequencyMHz: 10, upperDecileRatio: 0.9 })).toThrow(RftkDomainError);
    expect(() => ionosphericSupportProbabilityP533({ ...base, frequencyMHz: 0 })).toThrow(RftkDomainError);
  });
});
