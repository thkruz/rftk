import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  nonGsoExceedancePercentP618,
  nonGsoRainExceedancePercentP618,
  nonGsoVisibilityStatisticsP618,
  RftkDomainError,
} from '../src/index';
import { loadFixture } from '../validation/lib/fixtures';
import { PRIVATE_ABSENT } from '../validation/lib/private-data';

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
  it.skipIf(PRIVATE_ABSENT)('rain exceedance of one increment at the SG3 ValEx point (cell U29 of A_Rain at 0.01 %) is 0.01 %', () => {
    const fx = loadFixture(
      'sg3-valex-8.3.0/p618-14-rain-attenuation.json',
      { lat: 'deg', hs: 'km', f: 'GHz', el: 'deg', tau: 'deg', p: '%', hR: 'km', R001: 'mm/h', Ap: 'dB', A001: 'dB' },
      64,
    );
    const w = (fx.rows.find((r) => r.sourceRow === 29) as { values: Record<string, number> }).values;
    const el = w.el!;
    const v = nonGsoVisibilityStatisticsP618({
      steps: [{ weight: 1, elevationsDeg: [el] }],
      minElevationDeg: el - 1,
      maxElevationDeg: el + 1,
      incrementDeg: 2,
      selection: 'highest',
    });
    const total = nonGsoRainExceedancePercentP618(v, {
      frequencyGHz: w.f!,
      tiltDeg: w.tau!,
      latitudeDeg: w.lat!,
      stationHeightKm: w.hs!,
      rainHeightKm: w.hR!,
      rainRate001MmPerH: w.R001!,
      marginDb: w.Ap!,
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

  describe('binning against the generated edges (audit item 1)', () => {
    const buf = new DataView(new ArrayBuffer(8));
    const step = (x: number, dir: 1 | -1) => {
      buf.setFloat64(0, x);
      buf.setBigUint64(0, buf.getBigUint64(0) + BigInt(dir));
      return buf.getFloat64(0);
    };
    const run = (lo: number, hi: number, inc: number, e: number) =>
      nonGsoVisibilityStatisticsP618({
        steps: [{ weight: 1, elevationsDeg: [e] }],
        minElevationDeg: lo,
        maxElevationDeg: hi,
        incrementDeg: inc,
        selection: 'highest',
      });
    const binOf = (r: ReturnType<typeof run>) => r.increments.findIndex((b) => b.visiblePercent === 100);

    it('puts every exact generated edge, and its adjacent doubles, in the bin the edge list implies', () => {
      for (const [lo, hi, inc] of [
        [5, 5.3, 0.1],
        [5, 90, 5],
        [0, 1, 0.1],
        [0.3, 3.7, 0.7],
        [10, 10.5, 0.05],
      ] as const) {
        const edges = run(lo, hi, inc, lo).increments;
        for (let k = 1; k < edges.length; k++) {
          const edge = edges[k]!.lowerDeg;
          expect(binOf(run(lo, hi, inc, edge))).toBe(k);
          expect(binOf(run(lo, hi, inc, step(edge, -1)))).toBe(k - 1);
          if (step(edge, 1) <= hi) expect(binOf(run(lo, hi, inc, step(edge, 1)))).toBe(k);
        }
        expect(binOf(run(lo, hi, inc, hi))).toBe(edges.length - 1);
      }
    });
    it('keeps a positive span below the old fixed subtraction as one bin', () => {
      const r = run(5, 5 + 1e-13, 1, 5);
      expect(r.increments).toHaveLength(1);
      expect(r.increments[0]!.visiblePercent).toBe(100);
    });
    it('normalises weights before scaling to percent (no overflow)', () => {
      const r = nonGsoVisibilityStatisticsP618({
        steps: [
          { weight: 1e307, elevationsDeg: [20] },
          { weight: 1e307, elevationsDeg: [] },
        ],
        minElevationDeg: 5,
        maxElevationDeg: 90,
        incrementDeg: 5,
        selection: 'highest',
      });
      expect(r.unservedPercent).toBe(50);
      expect(r.increments.reduce((a, b) => a + b.visiblePercent, 0)).toBeCloseTo(50, 12);
    });
    it('refuses an infeasible bin count', () => {
      expect(() => run(0, 90, 1e-300, 20)).toThrow(RftkDomainError);
    });
  });
});
