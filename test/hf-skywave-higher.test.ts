import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  absorptionLossDbP533,
  diurnalAbsorptionFactorP533,
  f2BasicMufP533,
  f2MirrorHeightHopKmP533,
  higherOrderF2BasicMufControlPointsP533,
  higherOrderF2BasicMufP533,
  longitudinalGyrofrequencyMHzP533,
  P533_BASIC_MUF_DMAX_CAP_KM,
  RftkDomainError,
} from '../src/index';

type Mir = {
  foF2: number;
  foE: number;
  m3000: number;
  r12: number;
  f: number;
  d: number;
  hr: string;
  branch: string;
  H: string;
  dM: string;
};
type Hi = {
  foF2: number;
  foE: number;
  m3000: number;
  fH: number;
  D: number;
  n: number;
  n0: number;
  mufMHz: string;
  ratio: string;
  base: string;
  dMax: string;
};
type Hi2 = {
  points: { foF2: number; foE: number; m3000: number; fH: number }[];
  D: number;
  n: number;
  n0: number;
  mufMHz: string;
  minBase: string;
  minRatio: string;
  perPointMin: string;
  differs: boolean;
  splitMinima: boolean;
};
type Pt = { at: number; chi: number; chiNoon: number; fL: number; phi: number; p: number };
type Ab = { f: number; inc: number; r12: number; points: Pt[]; lossDb: string };
const ref = JSON.parse(readFileSync(new URL('../validation/reference/p533-hf-higher-reference.json', import.meta.url), 'utf8')) as {
  mirror: Mir[];
  higher: Hi[];
  higher2: Hi2[];
  absorption: Ab[];
};
const rel = (a: number, b: number) => Math.abs(a - b) / Math.max(Math.abs(b), 1e-300);

describe('ITU-R P.533-14 F2 mirror height (equations 14 to 16)', () => {
  it('matches the 40-digit transcription in all three printed cases (45 seeded cases plus the 800 km cap)', () => {
    const seen = new Set<string>();
    for (const c of ref.mirror) {
      const r = f2MirrorHeightHopKmP533({
        foF2MHz: c.foF2,
        foEMHz: c.foE,
        m3000F2: c.m3000,
        sunspotR12: c.r12,
        frequencyMHz: c.f,
        hopLengthKm: c.d,
      });
      seen.add(r.branch);
      expect(r.branch).toBe(c.branch);
      expect(rel(r.mirrorHeightKm, Number(c.hr)), `hr ${JSON.stringify(c)}`).toBeLessThan(1e-12);
      expect(rel(r.hKm, Number(c.H))).toBeLessThan(1e-12);
      expect(Math.abs(r.deltaM - Number(c.dM))).toBeLessThan(1e-14);
    }
    expect([...seen].sort()).toEqual(['a', 'b', 'c']);
    expect(ref.mirror.some((c) => Number(c.hr) === 800)).toBe(true);
  });
  it('rejects non-physical inputs', () => {
    const ok = { foF2MHz: 8, foEMHz: 2, m3000F2: 3, sunspotR12: 50, frequencyMHz: 10, hopLengthKm: 1000 };
    expect(() => f2MirrorHeightHopKmP533({ ...ok, hopLengthKm: -1 })).toThrow(RftkDomainError);
    expect(() => f2MirrorHeightHopKmP533({ ...ok, foEMHz: 0 })).toThrow(RftkDomainError);
    expect(() => f2MirrorHeightHopKmP533({ ...ok, m3000F2: -5 })).toThrow(RftkDomainError);
  });
});

describe('ITU-R P.533-14 higher-order F2 modes beyond d_max (equations 7 and 8)', () => {
  it('matches the 40-digit transcription (25 seeded cases, D 4 000 to 9 000 km, n0 to n0 + 3 hops)', () => {
    for (const c of ref.higher) {
      const r = higherOrderF2BasicMufP533({
        foF2MHz: c.foF2,
        foEMHz: c.foE,
        m3000F2: c.m3000,
        gyrofrequencyMHz: c.fH,
        pathLengthKm: c.D,
        hops: c.n,
        lowestOrderHops: c.n0,
      });
      expect(rel(r.mufMHz, Number(c.mufMHz)), JSON.stringify(c)).toBeLessThan(1e-12);
      expect(rel(r.modeRatio, Number(c.ratio))).toBeLessThan(1e-12);
      expect(rel(r.lowestOrderMufMHz, Number(c.base))).toBeLessThan(1e-12);
      expect(rel(r.dMaxKm, Number(c.dMax))).toBeLessThan(1e-11);
    }
  });
  it('the lowest-order mode reproduces n0 F2(d_max) MUF (ratio 1) and the limit changes equation 3 only when d_max exceeds it', () => {
    const c = ref.higher[0]!;
    const r = higherOrderF2BasicMufP533({
      foF2MHz: c.foF2,
      foEMHz: c.foE,
      m3000F2: c.m3000,
      gyrofrequencyMHz: c.fH,
      pathLengthKm: c.D,
      hops: c.n0,
      lowestOrderHops: c.n0,
    });
    expect(r.modeRatio).toBe(1);
    expect(r.mufMHz).toBe(r.lowestOrderMufMHz);
    const p = { foF2MHz: 8, foEMHz: 2, m3000F2: 3.2, gyrofrequencyMHz: 1.2, hopLengthKm: 1000 };
    const free = f2BasicMufP533(p);
    const capped = f2BasicMufP533({ ...p, dMaxLimitKm: free.dMaxKm + 500 });
    expect(capped.mufMHz).toBe(free.mufMHz);
    expect(f2BasicMufP533({ ...p, dMaxLimitKm: 2000 }).dMaxKm).toBe(2000);
    expect(P533_BASIC_MUF_DMAX_CAP_KM).toBe(4000);
  });
  it('two control points: min(B1,B2) * min(R1,R2) matches the 40-digit script, including cases where it differs from min(B1 R1, B2 R2)', () => {
    let different = 0;
    for (const c of ref.higher2) {
      const r = higherOrderF2BasicMufControlPointsP533({
        controlPoints: c.points.map((q) => ({ foF2MHz: q.foF2, foEMHz: q.foE, m3000F2: q.m3000, gyrofrequencyMHz: q.fH })),
        pathLengthKm: c.D,
        hops: c.n,
        lowestOrderHops: c.n0,
      });
      expect(rel(r.mufMHz, Number(c.mufMHz)), JSON.stringify(c)).toBeLessThan(1e-12);
      expect(rel(r.lowestOrderMufMHz, Number(c.minBase))).toBeLessThan(1e-12);
      expect(rel(r.modeRatio, Number(c.minRatio))).toBeLessThan(1e-12);
      if (c.differs && c.splitMinima) {
        different++;
        const perPointMin = Math.min(...r.perPoint.map((p) => p.mufMHz));
        expect(rel(perPointMin, Number(c.perPointMin))).toBeLessThan(1e-12);
        expect(Math.abs(r.mufMHz - perPointMin)).toBeGreaterThan(1e-6);
      }
    }
    expect(different).toBeGreaterThanOrEqual(10);
  });
  it('a single control point reduces to the single-point function', () => {
    const c = ref.higher[0]!;
    const pt = { foF2MHz: c.foF2, foEMHz: c.foE, m3000F2: c.m3000, gyrofrequencyMHz: c.fH };
    const r = higherOrderF2BasicMufControlPointsP533({ controlPoints: [pt], pathLengthKm: c.D, hops: c.n, lowestOrderHops: c.n0 });
    expect(rel(r.mufMHz, Number(c.mufMHz))).toBeLessThan(1e-12);
    expect(() =>
      higherOrderF2BasicMufControlPointsP533({ controlPoints: [], pathLengthKm: c.D, hops: c.n, lowestOrderHops: c.n0 }),
    ).toThrow(RftkDomainError);
  });
  it('rejects bad hop counts and paths above 9 000 km', () => {
    const p = { foF2MHz: 8, foEMHz: 2, m3000F2: 3.2, gyrofrequencyMHz: 1.2, pathLengthKm: 6000, hops: 2, lowestOrderHops: 2 };
    expect(() => higherOrderF2BasicMufP533({ ...p, hops: 1 })).toThrow(RftkDomainError);
    expect(() => higherOrderF2BasicMufP533({ ...p, pathLengthKm: 9500 })).toThrow(RftkDomainError);
    expect(() => higherOrderF2BasicMufP533({ ...p, hops: 2.5 })).toThrow(RftkDomainError);
  });
});

describe('ITU-R P.533-14 D-layer absorption (equations 20, 21, 23)', () => {
  it('equation 20 sum matches the 40-digit transcription (20 seeded cases, 1 to 6 penetration points, chi up to 125 deg)', () => {
    for (const c of ref.absorption) {
      const loss = absorptionLossDbP533({
        frequencyMHz: c.f,
        incidenceDeg: c.inc,
        sunspotR12: c.r12,
        points: c.points.map((p) => ({
          absorptionFactorNoon: p.at,
          solarZenithDeg: p.chi,
          solarZenithNoonDeg: p.chiNoon,
          longitudinalGyrofrequencyMHz: p.fL,
          penetrationFactor: p.phi,
          diurnalExponent: p.p,
        })),
      });
      expect(rel(loss, Number(c.lossDb)), JSON.stringify(c)).toBeLessThan(1e-12);
    }
  });
  it('equation 21 floor of 0.02 and the exponent: hand values', () => {
    expect(diurnalAbsorptionFactorP533(0, 1.3)).toBe(1);
    expect(diurnalAbsorptionFactorP533(102, 1)).toBe(0.02); // cos(89.862 deg) = 0.0024 < 0.02
    expect(diurnalAbsorptionFactorP533(60, 2)).toBeCloseTo(Math.cos((0.881 * 60 * Math.PI) / 180) ** 2, 15);
  });
  it('equation 23: f_L = |f_H sin I|, 0 at the dip equator and f_H at the poles', () => {
    expect(longitudinalGyrofrequencyMHzP533(1.3, 0)).toBe(0);
    expect(longitudinalGyrofrequencyMHzP533(1.3, -90)).toBeCloseTo(1.3, 15);
    expect(longitudinalGyrofrequencyMHzP533(1.3, 30)).toBeCloseTo(0.65, 15);
  });
  it('rejects zenith angle above 102 in the factor, empty point lists and grazing incidence', () => {
    expect(() => diurnalAbsorptionFactorP533(103, 1)).toThrow(RftkDomainError);
    expect(() => absorptionLossDbP533({ frequencyMHz: 10, incidenceDeg: 30, sunspotR12: 0, points: [] })).toThrow(RftkDomainError);
    expect(() =>
      absorptionLossDbP533({
        frequencyMHz: 10,
        incidenceDeg: 90,
        sunspotR12: 0,
        points: [
          {
            absorptionFactorNoon: 100,
            solarZenithDeg: 10,
            solarZenithNoonDeg: 10,
            longitudinalGyrofrequencyMHz: 1,
            penetrationFactor: 1,
            diurnalExponent: 1,
          },
        ],
      }),
    ).toThrow(RftkDomainError);
  });
});
