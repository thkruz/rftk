import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import * as rf from '../src';

/**
 * Main-lobe edge, scanned beamwidth, pointing separation, erf and the standard normal CDF. Expected values come from
 * validation/reference/antenna-pointing-erf.py (mpmath at 50 digits, written from the printed or defining relations) and
 * from hand values. Nothing is taken from rftk.
 */
interface Ref {
  edge: { gm: number; g1: number; bw: number; edge: number }[];
  scanClosed: { bw0: number; scan: number; bw: number }[];
  arrayBw: { n: number; a: number; scan: number; bw0: number; width: number }[];
  sep: { az1: number; el1: number; az2: number; el2: number; sep: number }[];
  erf: { x: number; erf: number }[];
  phi: { z: number; phi: number; tail: number }[];
  as7126: { worstAbsErf: number; worstAbsPhi: number; worstAbsPhiAtZ: number };
}
const ref = JSON.parse(
  readFileSync(new URL('../validation/reference/antenna-pointing-erf-reference.json', import.meta.url), 'utf8'),
) as Ref;
const rel = (a: number, b: number): number => Math.abs(a - b) / Math.max(Math.abs(b), 1e-300);

describe('dishMainLobeEdgeDeg', () => {
  it('equals the root of ITU-R S.672-4 eq. (1) G(psi) = G1 solved numerically in mpmath within 1e-12 relative', () => {
    for (const c of ref.edge) {
      const v = rf.dishMainLobeEdgeDeg({ peakGainDbi: c.gm, firstSidelobeDbi: c.g1, beamwidthDeg: c.bw });
      if (c.edge === 0) expect(v).toBe(0);
      else expect(rel(v, c.edge), JSON.stringify(c)).toBeLessThan(1e-12);
    }
  });
  it('analytical limit: a 12 dB drop puts the edge at one beamwidth, a 3 dB drop at half of it', () => {
    expect(rf.dishMainLobeEdgeDeg({ peakGainDbi: 42, firstSidelobeDbi: 30, beamwidthDeg: 0.8 })).toBeCloseTo(0.8, 12);
    expect(rf.dishMainLobeEdgeDeg({ peakGainDbi: 33, firstSidelobeDbi: 30, beamwidthDeg: 0.8 })).toBeCloseTo(0.4, 12);
  });
  it('is the inverse of dishMainLobeGainDbi: the gain at the edge is the sidelobe level', () => {
    const edge = rf.dishMainLobeEdgeDeg({ peakGainDbi: 47.3, firstSidelobeDbi: 31.1, beamwidthDeg: 0.37 });
    expect(rf.dishMainLobeGainDbi({ peakGainDbi: 47.3, offAxisDeg: edge, beamwidthDeg: 0.37 })).toBeCloseTo(31.1, 12);
  });
  it('rejects a peak below the sidelobe level, a non-positive beamwidth and non-finite input', () => {
    const ok = { peakGainDbi: 40, firstSidelobeDbi: 30, beamwidthDeg: 1 };
    expect(() => rf.dishMainLobeEdgeDeg({ ...ok, peakGainDbi: 29 })).toThrow(rf.RftkDomainError);
    expect(() => rf.dishMainLobeEdgeDeg({ ...ok, beamwidthDeg: 0 })).toThrow(RangeError);
    expect(() => rf.dishMainLobeEdgeDeg({ ...ok, beamwidthDeg: -1 })).toThrow(RangeError);
    expect(() => rf.dishMainLobeEdgeDeg({ ...ok, peakGainDbi: Number.NaN })).toThrow(RangeError);
    expect(() => rf.dishMainLobeEdgeDeg({ ...ok, firstSidelobeDbi: Number.POSITIVE_INFINITY })).toThrow(RangeError);
  });
  it('property: edge scales linearly with beamwidth and as sqrt of the drop (seeded)', () => {
    let s = 12345;
    const u = (): number => {
      s = (s * 1664525 + 1013904223) % 4294967296;
      return s / 4294967296;
    };
    for (let i = 0; i < 200; i++) {
      const g1 = 10 + 40 * u();
      const drop = 0.5 + 30 * u();
      const bw = 0.05 + 5 * u();
      const e = rf.dishMainLobeEdgeDeg({ peakGainDbi: g1 + drop, firstSidelobeDbi: g1, beamwidthDeg: bw });
      expect(rel(rf.dishMainLobeEdgeDeg({ peakGainDbi: g1 + drop, firstSidelobeDbi: g1, beamwidthDeg: 2 * bw }), 2 * e)).toBeLessThan(
        1e-14,
      );
      expect(rel(rf.dishMainLobeEdgeDeg({ peakGainDbi: g1 + 4 * drop, firstSidelobeDbi: g1, beamwidthDeg: bw }), 2 * e)).toBeLessThan(
        1e-13,
      );
    }
  });
});

describe('phasedArrayScannedBeamwidthDeg', () => {
  it('equals broadside beamwidth / cos(scan) in mpmath within 1e-13 relative', () => {
    for (const c of ref.scanClosed) {
      expect(
        rel(rf.phasedArrayScannedBeamwidthDeg({ broadsideBeamwidthDeg: c.bw0, scanAngleDeg: c.scan }), c.bw),
        JSON.stringify(c),
      ).toBeLessThan(1e-13);
    }
  });
  it('analytical limits: unchanged at broadside, doubled at 60 degrees, symmetric in the scan sign', () => {
    expect(rf.phasedArrayScannedBeamwidthDeg({ broadsideBeamwidthDeg: 2, scanAngleDeg: 0 })).toBe(2);
    expect(rf.phasedArrayScannedBeamwidthDeg({ broadsideBeamwidthDeg: 2, scanAngleDeg: 60 })).toBeCloseTo(4, 12);
    expect(rf.phasedArrayScannedBeamwidthDeg({ broadsideBeamwidthDeg: 2, scanAngleDeg: -60 })).toBeCloseTo(4, 12);
  });
  it('describes the half-power width of a steered uniform linear array (50-digit phasor sum, root-found) within 0.1 percent at 60 degrees, N = 100 and 400', () => {
    for (const c of ref.arrayBw) {
      const v = rf.phasedArrayScannedBeamwidthDeg({ broadsideBeamwidthDeg: c.bw0, scanAngleDeg: c.scan });
      expect(rel(v, c.width), JSON.stringify(c)).toBeLessThan(1e-3);
    }
  });
  it('rejects +-90 degrees, scans beyond +-90, a non-positive beamwidth and NaN', () => {
    const ok = { broadsideBeamwidthDeg: 1, scanAngleDeg: 30 };
    expect(() => rf.phasedArrayScannedBeamwidthDeg({ ...ok, scanAngleDeg: 90 })).toThrow(rf.RftkDomainError);
    expect(() => rf.phasedArrayScannedBeamwidthDeg({ ...ok, scanAngleDeg: -90 })).toThrow(rf.RftkDomainError);
    expect(() => rf.phasedArrayScannedBeamwidthDeg({ ...ok, scanAngleDeg: 91 })).toThrow(RangeError);
    expect(() => rf.phasedArrayScannedBeamwidthDeg({ ...ok, broadsideBeamwidthDeg: 0 })).toThrow(RangeError);
    expect(() => rf.phasedArrayScannedBeamwidthDeg({ ...ok, scanAngleDeg: Number.NaN })).toThrow(RangeError);
  });
});

describe('angularSeparationDeg', () => {
  const sep = (az1: number, el1: number, az2: number, el2: number): number =>
    rf.angularSeparationDeg({ azimuth1Deg: az1, elevation1Deg: el1, azimuth2Deg: az2, elevation2Deg: el2 });
  it('equals the angle between the unit vectors in mpmath (acos of the dot product, atan2 of the cross product)', () => {
    for (const c of ref.sep) {
      const v = sep(c.az1, c.el1, c.az2, c.el2);
      // absolute 1e-12 deg floor: the tiny-separation cases are exact to far better than that
      expect(Math.abs(v - c.sep), JSON.stringify(c)).toBeLessThan(Math.max(1e-12, 1e-12 * c.sep));
    }
  });
  it('analytical limits: 0 for the same direction, 90 for a quarter turn, 180 for antipodes, poles separate by 180', () => {
    expect(sep(10, 20, 10, 20)).toBe(0);
    expect(sep(0, 0, 90, 0)).toBeCloseTo(90, 12);
    expect(sep(0, 0, 0, 90)).toBeCloseTo(90, 12);
    expect(sep(30, 40, 210, -40)).toBeCloseTo(180, 12);
    expect(sep(0, 90, 123, -90)).toBeCloseTo(180, 12);
    expect(sep(0, 90, 77, 90)).toBeCloseTo(0, 12);
  });
  it('property: symmetric, azimuth wraps by 360, bounded by 0 and 180, satisfies the triangle inequality (seeded)', () => {
    let s = 987654321;
    const u = (): number => {
      s = (s * 1664525 + 1013904223) % 4294967296;
      return s / 4294967296;
    };
    const pt = (): [number, number] => [720 * u() - 360, 180 * u() - 90];
    for (let i = 0; i < 300; i++) {
      const [a1, e1] = pt();
      const [a2, e2] = pt();
      const [a3, e3] = pt();
      const d12 = sep(a1, e1, a2, e2);
      expect(d12).toBeGreaterThanOrEqual(0);
      expect(d12).toBeLessThanOrEqual(180);
      expect(Math.abs(d12 - sep(a2, e2, a1, e1))).toBeLessThan(1e-12);
      expect(Math.abs(d12 - sep(a1 + 360, e1, a2 - 720, e2))).toBeLessThan(1e-9);
      expect(sep(a1, e1, a3, e3)).toBeLessThanOrEqual(d12 + sep(a2, e2, a3, e3) + 1e-9);
    }
  });
  it('rejects elevations outside -90 to 90 and non-finite angles', () => {
    expect(() => sep(0, 91, 0, 0)).toThrow(RangeError);
    expect(() => sep(0, 0, 0, -90.5)).toThrow(RangeError);
    expect(() => sep(Number.NaN, 0, 0, 0)).toThrow(RangeError);
    expect(() => sep(0, 0, Number.POSITIVE_INFINITY, 0)).toThrow(RangeError);
  });
});

describe('erf and standardNormalCdf', () => {
  it('erf matches mpmath 40-digit values within 1e-13 relative, x from -6 to 8 across the series/erfc join at 2', () => {
    for (const c of ref.erf) {
      if (c.erf === 0) expect(rf.erf(c.x)).toBe(0);
      else expect(rel(rf.erf(c.x), c.erf), `x=${c.x}`).toBeLessThan(1e-13);
    }
  });
  it('erf analytical limits: odd, 0 at 0, saturates at 1, erf + erfc = 1', () => {
    expect(rf.erf(0)).toBe(0);
    expect(rf.erf(-0.7)).toBe(-rf.erf(0.7));
    expect(rf.erf(8)).toBe(1);
    for (const x of [0.1, 0.9, 1.7, 2.3]) expect(Math.abs(rf.erf(x) + rf.erfc(x) - 1)).toBeLessThan(2e-16);
  });
  it('standardNormalCdf matches mpmath Phi within 1e-13 relative from z = -8 (lower tail 6e-16) to 8', () => {
    for (const c of ref.phi) expect(rel(rf.standardNormalCdf(c.z), c.phi), `z=${c.z}`).toBeLessThan(1e-13);
  });
  it('standardNormalCdf published values: Phi(0) = 0.5 and Phi(1.959963984540054) = 0.975; Phi(z) + Phi(-z) = 1', () => {
    expect(rf.standardNormalCdf(0)).toBe(0.5);
    expect(rf.standardNormalCdf(1.959963984540054)).toBeCloseTo(0.975, 14);
    for (const z of [0.3, 1.1, 2.7]) expect(Math.abs(rf.standardNormalCdf(z) + rf.standardNormalCdf(-z) - 1)).toBeLessThan(2e-16);
  });
  it('rejects non-finite arguments', () => {
    expect(() => rf.erf(Number.NaN)).toThrow(RangeError);
    expect(() => rf.erf(Number.POSITIVE_INFINITY)).toThrow(RangeError);
    expect(() => rf.standardNormalCdf(Number.NaN)).toThrow(RangeError);
  });
  it('records the accuracy of Abramowitz and Stegun 7.1.26 that SignalRange uses: erf error up to 1.4e-7, Phi up to 7e-8', () => {
    expect(ref.as7126.worstAbsErf).toBeGreaterThan(1.3e-7);
    expect(ref.as7126.worstAbsErf).toBeLessThan(1.5e-7);
    expect(ref.as7126.worstAbsPhi).toBeLessThan(7.5e-8);
  });
});
