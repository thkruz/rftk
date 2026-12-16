import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  bullingtonDiffractionLoss,
  deltaBullingtonDiffractionLoss,
  fresnelIntegralsCS,
  knifeEdgeLossDb,
  knifeEdgeLossExactDb,
  knifeEdgeNu,
  RftkDomainError,
} from '../src/index';

type Prof = {
  d: number[];
  h: number[];
  hta: number;
  hra: number;
  f: number;
  pol: 'H' | 'V';
  ground: 'land' | 'sea' | 'dry';
  re: number;
  los: boolean;
  luc: number;
  lb: number;
  lba: number;
  lbs: number;
  lsph: number;
  hst: number;
  hsr: number;
  loss: number;
};
const ref = JSON.parse(readFileSync(new URL('../validation/reference/p526-diffraction-reference.json', import.meta.url), 'utf8')) as {
  knife: { nu: number; exact: number; approx: number }[];
  geometry: { h: number; d1: number; d2: number; lambda: number; nu: number }[];
  profiles: Prof[];
};
const GROUNDS = { land: [22, 0.003], sea: [80, 5], dry: [3, 1e-4] } as const;
const smooth = (c: Prof) => ({
  polarization: (c.pol === 'H' ? 'horizontal' : 'vertical') as 'horizontal' | 'vertical',
  ground: { relativePermittivity: GROUNDS[c.ground][0], conductivitySPerM: GROUNDS[c.ground][1] },
});
const base = (c: Prof) => ({
  profile: { distancesKm: c.d, heightsM: c.h },
  transmitterHeightM: c.hta,
  receiverHeightM: c.hra,
  frequencyHz: c.f,
  effectiveEarthRadiusKm: c.re,
});

describe('ITU-R P.526-16 knife edge (section 4.1)', () => {
  it('eq 30 matches 40-digit mpmath Fresnel integrals within 1e-11 dB for nu from -5 to 30', () => {
    for (const k of ref.knife) expect(Math.abs(knifeEdgeLossExactDb(k.nu) - k.exact), `nu ${k.nu}`).toBeLessThan(1e-11);
  });
  it('eq 31 matches the printed expression at 40 digits within 1e-12 dB and is zero at and below -0.78', () => {
    for (const k of ref.knife) expect(Math.abs(knifeEdgeLossDb(k.nu) - k.approx), `nu ${k.nu}`).toBeLessThan(1e-12);
    expect(knifeEdgeLossDb(-0.78)).toBe(0);
    expect(knifeEdgeLossDb(-3)).toBe(0);
  });
  it('eq 31 stays within 0.13 dB of eq 30 for nu above -0.78 (the Recommendation calls it an approximation)', () => {
    for (let nu = -0.77; nu <= 30; nu += 0.37) expect(Math.abs(knifeEdgeLossDb(nu) - knifeEdgeLossExactDb(nu))).toBeLessThan(0.13);
  });
  it('J(0) is 6.0206 dB (a ray grazing the edge loses half the field amplitude) and C, S obey eq 7 limits', () => {
    expect(knifeEdgeLossExactDb(0)).toBeCloseTo(20 * Math.log10(2), 12);
    const big = fresnelIntegralsCS(100);
    expect(Math.abs(big.c - 0.5)).toBeLessThan(4e-3);
    expect(Math.abs(big.s - 0.5)).toBeLessThan(4e-3);
    const neg = fresnelIntegralsCS(-1.3);
    const pos = fresnelIntegralsCS(1.3);
    expect(neg.c).toBe(-pos.c);
    expect(neg.s).toBe(-pos.s);
  });
  it('eq 26 nu matches the typed formula', () => {
    for (const g of ref.geometry) {
      const nu = knifeEdgeNu({ heightM: g.h, distance1M: g.d1, distance2M: g.d2, wavelengthM: g.lambda });
      expect(Math.abs(nu - g.nu)).toBeLessThan(1e-12 * Math.max(1, Math.abs(g.nu)));
    }
  });
  it('rejects non-physical inputs', () => {
    expect(() => knifeEdgeNu({ heightM: 1, distance1M: 0, distance2M: 1, wavelengthM: 1 })).toThrow(RftkDomainError);
    expect(() => knifeEdgeLossDb(Number.NaN)).toThrow(RftkDomainError);
    expect(() => fresnelIntegralsCS(1e3)).toThrow(RftkDomainError);
  });
});

describe('ITU-R P.526-16 Bullington and delta-Bullington (section 4.5)', () => {
  it('Bullington eqs 49 to 57 match the 40-digit transcription on 70 profiles (LoS and trans-horizon)', () => {
    expect(ref.profiles.some((c) => c.los)).toBe(true);
    expect(ref.profiles.some((c) => !c.los)).toBe(true);
    for (const c of ref.profiles) {
      const r = bullingtonDiffractionLoss(base(c));
      expect(r.lineOfSight).toBe(c.los);
      expect(Math.abs(r.knifeEdgeLossDb - c.luc), JSON.stringify(c.d)).toBeLessThan(1e-9);
      expect(Math.abs(r.lossDb - c.lb), JSON.stringify(c.d)).toBeLessThan(1e-9);
    }
  });
  it('delta-Bullington eqs 58 to 66 match the transcription on 70 profiles within 1e-8 dB', () => {
    for (const c of ref.profiles) {
      const r = deltaBullingtonDiffractionLoss({ ...base(c), smoothEarth: smooth(c) });
      expect(Math.abs(r.actualBullingtonDb - c.lba)).toBeLessThan(1e-8);
      expect(Math.abs(r.smoothBullingtonDb - c.lbs)).toBeLessThan(1e-8);
      expect(Math.abs(r.sphericalEarthDb - c.lsph), JSON.stringify(c.d)).toBeLessThan(1e-8);
      expect(Math.abs(r.smoothSurfaceHeightsM.transmitter - c.hst)).toBeLessThan(1e-8);
      expect(Math.abs(r.smoothSurfaceHeightsM.receiver - c.hsr)).toBeLessThan(1e-8);
      expect(Math.abs(r.lossDb - c.loss), JSON.stringify(c.d)).toBeLessThan(1e-8);
    }
  });
  it('a single peak with Ce = 0 limit reduces to eq 26 and eq 31 (closed form, flat Earth)', () => {
    // flat-Earth limit: very large effective radius, one peak at mid-path 60 m above the line of sight
    const f = 3e9;
    const lambda = 299792458 / f;
    const dKm = 20;
    const r = bullingtonDiffractionLoss({
      profile: { distancesKm: [0, 10, 20], heightsM: [0, 100, 0] },
      transmitterHeightM: 40,
      receiverHeightM: 40,
      frequencyHz: f,
      effectiveEarthRadiusKm: 1e12,
    });
    // edge top 100 m, line of sight at 40 m, so h = 60 m, d1 = d2 = 10 km
    const nu = 60 * Math.sqrt((2 / lambda) * (1 / 1e4 + 1 / 1e4));
    const luc = 6.9 + 20 * Math.log10(Math.sqrt((nu - 0.1) ** 2 + 1) + nu - 0.1);
    expect(r.lineOfSight).toBe(false);
    expect(Math.abs(r.knifeEdgeLossDb - luc)).toBeLessThan(1e-6);
    expect(Math.abs(r.lossDb - (luc + (1 - Math.exp(-luc / 6)) * (10 + 0.02 * dKm)))).toBeLessThan(1e-6);
  });
  it('a flat profile gives the spherical-Earth loss when it exceeds the Bullington loss (smooth path limit)', () => {
    // Flat profile: L = L_ba + max(L_sph - L_bs, 0)
    // with L_ba = L_bs, so L = max(L_sph, L_bs).
    const prof = { distancesKm: [0, 20, 40, 60, 80, 100], heightsM: [0, 0, 0, 0, 0, 0] };
    const r = deltaBullingtonDiffractionLoss({
      profile: prof,
      transmitterHeightM: 30,
      receiverHeightM: 30,
      frequencyHz: 1e9,
      effectiveEarthRadiusKm: 8500,
      smoothEarth: { polarization: 'horizontal', ground: { relativePermittivity: 22, conductivitySPerM: 0.003 } },
    });
    expect(r.lossDb).toBeCloseTo(Math.max(r.sphericalEarthDb, r.smoothBullingtonDb), 9);
    expect(r.actualBullingtonDb).toBeCloseTo(r.smoothBullingtonDb, 9);
  });
  it('requires the effective Earth radius and a valid profile', () => {
    const c = ref.profiles[0] as Prof;
    const { effectiveEarthRadiusKm: _r, ...rest } = base(c);
    // @ts-expect-error required parameter
    expect(() => bullingtonDiffractionLoss(rest)).toThrow(RftkDomainError);
    expect(() => bullingtonDiffractionLoss({ ...base(c), profile: { distancesKm: [0, 5], heightsM: [0, 0] } })).toThrow(RftkDomainError);
    expect(() => bullingtonDiffractionLoss({ ...base(c), profile: { distancesKm: [0, 5, 5, 9], heightsM: [0, 0, 0, 0] } })).toThrow(
      RftkDomainError,
    );
    expect(() => bullingtonDiffractionLoss({ ...base(c), profile: { distancesKm: [1, 5, 9], heightsM: [0, 0, 0] } })).toThrow(
      RftkDomainError,
    );
  });
});
