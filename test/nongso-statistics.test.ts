import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  nonGsoExceedancePercentP618,
  nonGsoRainExceedancePercentP618,
  nonGsoVisibilityStatisticsP618,
  RftkDomainError,
} from '../src/index';

type Case = {
  lo: number;
  hi: number;
  inc: number;
  steps: { w: number; els: number[] }[];
  lower: number[];
  upper: number[];
  visible: number[];
  unserved: number;
  exceedanceTotal: number;
};
const ref = JSON.parse(readFileSync(new URL('../validation/reference/p618-nongso-reference.json', import.meta.url), 'utf8')) as {
  cases: Case[];
};
const rel = (a: number, b: number) => Math.abs(a - b) / Math.max(Math.abs(b), 1e-300);

describe('ITU-R P.618-14 section 8 non-GSO visibility statistics and highest-elevation diversity', () => {
  it('matches the exact-rational script in 30 seeded records (1 to 5 satellites, boundary elevations, outside-range elevations)', () => {
    for (const c of ref.cases) {
      const v = nonGsoVisibilityStatisticsP618({
        steps: c.steps.map((s) => ({ weight: s.w, elevationsDeg: s.els })),
        minElevationDeg: c.lo,
        maxElevationDeg: c.hi,
        incrementDeg: c.inc,
        selection: 'highest',
      });
      expect(v.increments.length).toBe(c.visible.length);
      v.increments.forEach((b, k) => {
        expect(b.lowerDeg).toBe(c.lower[k]);
        expect(b.upperDeg).toBe(c.upper[k]);
        expect(Math.abs(b.visiblePercent - c.visible[k]!), `case ${JSON.stringify([c.lo, c.hi, c.inc])} bin ${k}`).toBeLessThan(1e-12);
      });
      expect(Math.abs(v.unservedPercent - c.unserved)).toBeLessThan(1e-12);
      const total = nonGsoExceedancePercentP618(v, (b) => 100 / (1 + b.centerDeg / 10));
      expect(rel(total, c.exceedanceTotal)).toBeLessThan(1e-12);
    }
  });
  it('hand values: two satellites, the higher one is used; 25 % of the time none is above the 5 degree minimum', () => {
    const v = nonGsoVisibilityStatisticsP618({
      steps: [
        { weight: 1, elevationsDeg: [12, 33] },
        { weight: 1, elevationsDeg: [8] },
        { weight: 1, elevationsDeg: [2, 4] },
        { weight: 1, elevationsDeg: [30, 14] },
      ],
      minElevationDeg: 5,
      maxElevationDeg: 45,
      incrementDeg: 10,
      selection: 'highest',
    });
    expect(v.increments.map((b) => b.visiblePercent)).toEqual([25, 0, 50, 0]);
    expect(v.unservedPercent).toBe(25);
    expect(v.increments[2]!.centerDeg).toBe(30);
  });
  it('a single satellite record bins its own elevation; more than one elevation per step is refused', () => {
    const base = { minElevationDeg: 0, maxElevationDeg: 90, incrementDeg: 30, selection: 'single' as const };
    const v = nonGsoVisibilityStatisticsP618({
      ...base,
      steps: [
        { weight: 3, elevationsDeg: [10] },
        { weight: 1, elevationsDeg: [90] },
      ],
    });
    expect(v.increments.map((b) => b.visiblePercent)).toEqual([75, 0, 25]);
    expect(() => nonGsoVisibilityStatisticsP618({ ...base, steps: [{ weight: 1, elevationsDeg: [10, 20] }] })).toThrow(RftkDomainError);
  });
  it('rain exceedance of one increment at the SG3 ValEx point (6.79807226654774 dB at 0.01 %, 31.076991235657 degrees) is 0.01 %', () => {
    const el = 31.076991235657;
    const v = nonGsoVisibilityStatisticsP618({
      steps: [{ weight: 1, elevationsDeg: [el] }],
      minElevationDeg: el - 1,
      maxElevationDeg: el + 1,
      incrementDeg: 2,
      selection: 'highest',
    });
    const total = nonGsoRainExceedancePercentP618(v, {
      frequencyGHz: 14.25,
      tiltDeg: 0,
      latitudeDeg: 51.5,
      stationHeightKm: 0.031382983999999,
      rainHeightKm: 2.45273333333333,
      rainRate001MmPerH: 26.48052,
      marginDb: 6.79807226654774,
    });
    expect(rel(total, 0.01)).toBeLessThan(1e-9);
  });
  it('rejects empty records, bad ranges and non-positive weights', () => {
    const ok = { minElevationDeg: 5, maxElevationDeg: 90, incrementDeg: 5, selection: 'highest' as const };
    const one = [{ weight: 1, elevationsDeg: [20] }];
    expect(() => nonGsoVisibilityStatisticsP618({ ...ok, steps: [] })).toThrow(RftkDomainError);
    expect(() => nonGsoVisibilityStatisticsP618({ ...ok, steps: one, maxElevationDeg: 95 })).toThrow(RftkDomainError);
    expect(() => nonGsoVisibilityStatisticsP618({ ...ok, steps: one, incrementDeg: 0 })).toThrow(RftkDomainError);
    expect(() => nonGsoVisibilityStatisticsP618({ ...ok, steps: [{ weight: 0, elevationsDeg: [20] }] })).toThrow(RftkDomainError);
  });
});
