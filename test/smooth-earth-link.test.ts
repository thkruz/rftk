import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { RftkDomainError, smoothEarthBasicTransmissionLoss } from '../src/index';

type Link = {
  f: number;
  d: number;
  h1: number;
  h2: number;
  pol: 'H' | 'V';
  ground: 'land' | 'sea' | 'dry';
  ae: number;
  freeSpace: number;
  p452Form: number;
  diffraction: number;
  total: number;
  beyondHorizon: boolean;
};
const ref = JSON.parse(readFileSync(new URL('../validation/reference/p526-diffraction-reference.json', import.meta.url), 'utf8')) as {
  links: Link[];
};
const GROUNDS = { land: [22, 0.003], sea: [80, 5], dry: [3, 1e-4] } as const;
const input = (c: Link) => ({
  frequencyHz: c.f,
  distanceKm: c.d,
  antenna1HeightM: c.h1,
  antenna2HeightM: c.h2,
  polarization: (c.pol === 'H' ? 'horizontal' : 'vertical') as 'horizontal' | 'vertical',
  ground: { relativePermittivity: GROUNDS[c.ground][0], conductivitySPerM: GROUNDS[c.ground][1] },
  effectiveEarthRadiusFactor: c.ae / 6371,
});

describe('smooth-Earth basic transmission loss (P.452-18 eq. 43 composition)', () => {
  it('free space plus P.526-16 section 3.2 diffraction matches the 40-digit and transcribed references on 30 links', () => {
    expect(ref.links.some((c) => c.beyondHorizon)).toBe(true);
    expect(ref.links.some((c) => !c.beyondHorizon && c.diffraction > 0)).toBe(true);
    expect(ref.links.some((c) => !c.beyondHorizon && c.diffraction === 0)).toBe(true);
    for (const c of ref.links) {
      const r = smoothEarthBasicTransmissionLoss(input(c));
      expect(r.beyondHorizon, JSON.stringify(c)).toBe(c.beyondHorizon);
      expect(Math.abs(r.freeSpaceDb - c.freeSpace), JSON.stringify(c)).toBeLessThan(1e-11);
      expect(Math.abs(r.diffractionDb - c.diffraction), JSON.stringify(c)).toBeLessThan(1e-8);
      expect(Math.abs(r.totalDb - c.total), JSON.stringify(c)).toBeLessThan(1e-8);
    }
  });
  it('the free-space term agrees with the P.452-18 equation 8 form 92.5 + 20 log f + 20 log d within its rounding of 0.053 dB', () => {
    for (const c of ref.links) {
      const r = smoothEarthBasicTransmissionLoss(input(c));
      expect(Math.abs(r.freeSpaceDb - c.p452Form)).toBeLessThan(0.053);
    }
  });
  it('requires k and rejects non-physical inputs', () => {
    const c = ref.links[0] as Link;
    const { effectiveEarthRadiusFactor: _k, ...rest } = input(c);
    // @ts-expect-error required parameter
    expect(() => smoothEarthBasicTransmissionLoss(rest)).toThrow(RftkDomainError);
    expect(() => smoothEarthBasicTransmissionLoss({ ...input(c), effectiveEarthRadiusFactor: 0 })).toThrow(RftkDomainError);
    expect(() => smoothEarthBasicTransmissionLoss({ ...input(c), distanceKm: -1 })).toThrow(RftkDomainError);
  });
});
