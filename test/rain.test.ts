import fc from 'fast-check';
import { afterAll, describe, expect, it } from 'vitest';
import {
  RftkDomainError,
  rainAttenuationP618,
  rainCoefficientsP838,
  rainPolarizationCoefficientsP838,
  rainSlantPathLengthKmP618,
  specificRainAttenuationP838,
} from '../src';
import { conflictingExpectations, distinctInputs, loadFixture, type Tolerance } from '../validation/lib/fixtures';
import { recorder } from '../validation/lib/recorder';

const rec = recorder('rain');
afterAll(() => rec.flush());

// Workbook values are IEEE doubles computed by Excel from the same closed-form equations. Reordering of
// floating-point operations and differing exp/log/pow implementations perturb results by a few ulp per
// operation; the longest chain here (P.618 steps 2-10, ~40 operations incl. pow of logs) stays well below
// 1e-12 relative in practice. 1e-10 relative leaves two orders of headroom and is far tighter than any
// physically meaningful difference. Any formula error (wrong coefficient, step, branch) exceeds it by orders.
const DOUBLE_REPRO: Tolerance = { abs: 1e-12, rel: 1e-10, why: 'double-precision reproduction of closed-form SG3 workbook formulas' };

describe('P.838-3 against SG3 ValEx rev 8.3.0 (same edition)', () => {
  const fx = loadFixture(
    'sg3-valex-8.3.0/p838-3-specific-attenuation.json',
    { el: 'deg', f: 'GHz', R: 'mm/h', tau: 'deg', kH: '1', kV: '1', alphaH: '1', alphaV: '1', k: '1', alpha: '1', gammaR: 'dB/km' },
    64,
  );

  it('fixture has no conflicting expectations and reports distinct tuples', () => {
    expect(conflictingExpectations(fx)).toEqual([]);
    expect(distinctInputs(fx)).toBe(16);
  });

  it.each(fx.rows.map((r) => [r.sourceRow, r] as const))('row %i', (_n, row) => {
    const v = row.values as Record<string, number>;
    const c = rainPolarizationCoefficientsP838({ frequencyGHz: v.f!, elevationDeg: v.el!, tiltDeg: v.tau! });
    rec.checkRow(fx, row, 'kH', c.kH, DOUBLE_REPRO);
    rec.checkRow(fx, row, 'kV', c.kV, DOUBLE_REPRO);
    rec.checkRow(fx, row, 'alphaH', c.alphaH, DOUBLE_REPRO);
    rec.checkRow(fx, row, 'alphaV', c.alphaV, DOUBLE_REPRO);
    rec.checkRow(fx, row, 'k', c.k, DOUBLE_REPRO);
    rec.checkRow(fx, row, 'alpha', c.alpha, DOUBLE_REPRO);
    const g = specificRainAttenuationP838({ frequencyGHz: v.f!, rainRateMmPerH: v.R!, elevationDeg: v.el!, tiltDeg: v.tau! });
    rec.checkRow(fx, row, 'gammaR', g, DOUBLE_REPRO);
  });
});

describe('P.618-14 section 2.2.1.1 against SG3 ValEx rev 8.3.0 (same edition)', () => {
  const fx = loadFixture(
    'sg3-valex-8.3.0/p618-14-rain-attenuation.json',
    { lat: 'deg', hs: 'km', f: 'GHz', el: 'deg', tau: 'deg', p: '%', hR: 'km', R001: 'mm/h', Ap: 'dB', A001: 'dB' },
    64,
  );

  it('London benchmark: sheet P.618-14 A_Rain cell U29 = 6.79807226654774 dB', () => {
    const row = fx.rows.find((r) => r.sourceRow === 29);
    expect(row?.values.Ap).toBe(6.79807226654774);
    const r = rainAttenuationP618({
      frequencyGHz: 14.25,
      elevationDeg: 31.076991235657,
      tiltDeg: 0,
      latitudeDeg: 51.5,
      stationHeightKm: 0.031382983999999,
      rainHeightKm: 2.45273333333333,
      rainRate001MmPerH: 26.48052,
      percent: 0.01,
    });
    expect(Math.abs(r.attenuationDb - 6.79807226654774)).toBeLessThan(1e-9);
  });

  it('fixture has no conflicting expectations', () => {
    expect(conflictingExpectations(fx)).toEqual([]);
  });

  it.each(fx.rows.map((r) => [r.sourceRow, r] as const))('row %i', (_n, row) => {
    const v = row.values as Record<string, number>;
    const r = rainAttenuationP618({
      frequencyGHz: v.f!,
      elevationDeg: v.el!,
      tiltDeg: v.tau!,
      latitudeDeg: v.lat!,
      stationHeightKm: v.hs!,
      rainHeightKm: v.hR!,
      rainRate001MmPerH: v.R001!,
      percent: v.p!,
    });
    rec.checkRow(fx, row, 'Ls', r.slantPathKm, DOUBLE_REPRO);
    rec.checkRow(fx, row, 'LG', r.horizontalProjectionKm, DOUBLE_REPRO);
    rec.checkRow(fx, row, 'gammaR', r.specificAttenuationDbPerKm, DOUBLE_REPRO);
    rec.checkRow(fx, row, 'r001', r.horizontalReduction001, DOUBLE_REPRO);
    rec.checkRow(fx, row, 'nu001', r.verticalAdjustment001, DOUBLE_REPRO);
    rec.checkRow(fx, row, 'LE', r.effectivePathKm, DOUBLE_REPRO);
    rec.checkRow(fx, row, 'A001', r.attenuation001Db, DOUBLE_REPRO);
    rec.checkRow(fx, row, 'beta', r.beta, DOUBLE_REPRO);
    rec.checkRow(fx, row, 'Ap', r.attenuationDb, DOUBLE_REPRO);
  });
});

describe('rain: analytical limits, properties and invalid input', () => {
  const base = {
    frequencyGHz: 14.25,
    elevationDeg: 31,
    tiltDeg: 0,
    latitudeDeg: 51.5,
    stationHeightKm: 0.03,
    rainHeightKm: 2.45,
    rainRate001MmPerH: 26.5,
    percent: 0.01,
  };

  it('zero rain rate gives exactly zero', () => {
    expect(specificRainAttenuationP838({ frequencyGHz: 12, rainRateMmPerH: 0, elevationDeg: 30, tiltDeg: 45 })).toBe(0);
    expect(rainAttenuationP618({ ...base, rainRate001MmPerH: 0 }).attenuationDb).toBe(0);
  });

  it('station at or above rain height gives exactly zero', () => {
    expect(rainAttenuationP618({ ...base, stationHeightKm: 2.45 }).attenuationDb).toBe(0);
    expect(rainAttenuationP618({ ...base, stationHeightKm: 3 }).attenuationDb).toBe(0);
  });

  it('vertical path (90 deg) is independent of tilt; tilt 45 lies between H and V', () => {
    const at = (tiltDeg: number, elevationDeg: number) =>
      specificRainAttenuationP838({ frequencyGHz: 20, rainRateMmPerH: 25, elevationDeg, tiltDeg });
    expect(at(0, 90)).toBeCloseTo(at(90, 90), 12);
    const h = at(0, 0);
    const v = at(90, 0);
    const c = at(45, 0);
    expect(c).toBeGreaterThan(Math.min(h, v));
    expect(c).toBeLessThan(Math.max(h, v));
    expect(h).toBeGreaterThan(v); // horizontal attenuates more than vertical for oblate drops
  });

  it('tilt 0 at 0 deg elevation reproduces pure horizontal coefficients; tilt 90 pure vertical', () => {
    const c = rainCoefficientsP838(30);
    const h = rainPolarizationCoefficientsP838({ frequencyGHz: 30, elevationDeg: 0, tiltDeg: 0 });
    const v = rainPolarizationCoefficientsP838({ frequencyGHz: 30, elevationDeg: 0, tiltDeg: 90 });
    expect(h.k).toBeCloseTo(c.kH, 15);
    expect(h.alpha).toBeCloseTo(c.alphaH, 15);
    expect(v.k).toBeCloseTo(c.kV, 14);
    expect(v.alpha).toBeCloseTo(c.alphaV, 14);
  });

  it('attenuation grows monotonically with rain rate and decreasing exceedance percent (seeded)', () => {
    fc.assert(
      fc.property(
        fc.double({ min: 1, max: 55, noNaN: true }),
        fc.double({ min: 5, max: 90, noNaN: true }),
        fc.double({ min: 1, max: 150, noNaN: true }),
        (f, el, r) => {
          const a = rainAttenuationP618({ ...base, frequencyGHz: f, elevationDeg: el, rainRate001MmPerH: r }).attenuationDb;
          const b = rainAttenuationP618({ ...base, frequencyGHz: f, elevationDeg: el, rainRate001MmPerH: r * 1.1 }).attenuationDb;
          const lessOften = rainAttenuationP618({ ...base, frequencyGHz: f, elevationDeg: el, rainRate001MmPerH: r, percent: 0.001 });
          return a > 0 && b > a && lessOften.attenuationDb > a;
        },
      ),
      { seed: 51, numRuns: 500 },
    );
  });

  it("low-elevation branch (theta < 5 deg): curved-Earth slant length, with the method's known step at 5 deg", () => {
    // P.618-14 step 2 switches from the curved-Earth expression to (hR-hs)/sin(theta) at 5 deg. The two are not
    // continuous: with hR-hs = 2.42 km the curved form is about 1.8 % shorter at 5 deg. This step belongs to the
    // Recommendation, not to the implementation; it is pinned here so a change in either branch is detected.
    const t = 2.45 - 0.03;
    const s = Math.sin((4.999999 * Math.PI) / 180);
    const expectedCurved = (2 * t) / (Math.sqrt(s * s + (2 * t) / 8500) + s);
    expect(rainAttenuationP618({ ...base, elevationDeg: 4.999999 }).slantPathKm).toBeCloseTo(expectedCurved, 12);
    expect(rainAttenuationP618({ ...base, elevationDeg: 5 }).slantPathKm).toBeCloseTo(t / Math.sin((5 * Math.PI) / 180), 12);
    expect(rainAttenuationP618({ ...base, elevationDeg: 2 }).attenuationDb).toBeGreaterThan(
      rainAttenuationP618({ ...base, elevationDeg: 10 }).attenuationDb,
    );
  });

  it('beta branch boundaries: |lat| = 36, p = 1 %, elevation 25 deg', () => {
    const at = (latitudeDeg: number, percent: number, elevationDeg: number) =>
      rainAttenuationP618({ ...base, latitudeDeg, percent, elevationDeg }).beta;
    expect(at(36, 0.1, 30)).toBe(0);
    expect(at(35, 1, 30)).toBe(0);
    expect(at(35, 0.1, 30)).toBeCloseTo(0.005, 15);
    expect(at(35, 0.1, 20)).toBeCloseTo(0.005 + 1.8 - 4.25 * Math.sin((20 * Math.PI) / 180), 14);
    expect(at(-35, 0.1, 30)).toBe(at(35, 0.1, 30)); // southern hemisphere symmetric
  });

  it('rejects invalid inputs instead of clamping', () => {
    const bad: Partial<typeof base>[] = [
      { frequencyGHz: 0.5 },
      { frequencyGHz: 56 },
      { percent: 0.0001 },
      { percent: 6 },
      { percent: 50 }, // percent vs fraction slip
      { elevationDeg: 0 },
      { elevationDeg: 91 },
      { latitudeDeg: 91 },
      { rainRate001MmPerH: -1 },
      { frequencyGHz: Number.NaN },
      { rainHeightKm: Number.POSITIVE_INFINITY },
    ];
    for (const b of bad) expect(() => rainAttenuationP618({ ...base, ...b }), JSON.stringify(b)).toThrow(RftkDomainError);
    expect(() => rainCoefficientsP838(1001)).toThrow(RftkDomainError);
    expect(() => specificRainAttenuationP838({ frequencyGHz: 12, rainRateMmPerH: -1, elevationDeg: 30, tiltDeg: 0 })).toThrow(
      RftkDomainError,
    );
  });
});

describe('rainSlantPathLengthKmP618 [analytical] P.618-14 2.2.1.1 step 2', () => {
  // Expected values from an independent python evaluation of the P.618-14 step 2 equations, h = 2.5 km,
  // Re = 8500 km. Tolerance 1e-12 relative: both sides are double evaluations of the same closed form.
  const cases: readonly (readonly [number, number])[] = [
    [0.1, 191.85308752379356],
    [1, 105.63559562969917],
    [3, 45.4468600187375],
    [4.99, 28.203680717765565],
    [5, 28.68428311417464],
    [5.01, 28.627174614029276],
    [30, 5.000000000000001],
    [90, 2.5],
  ];
  it.each(cases)('elevation %f deg', (el, expected) => {
    const got = rainSlantPathLengthKmP618({ rainHeightAboveStationKm: 2.5, elevationDeg: el });
    expect(Math.abs(got - expected)).toBeLessThanOrEqual(1e-12 * expected);
  });

  it('step at 5 deg between curved form just below and flat form at 5 is 0.5% to 2% of the path', () => {
    // python: curved form at exactly 5 deg = 28.149477750639484 km, flat form = 28.68428311417464 km, step 0.5348 km.
    const flat = rainSlantPathLengthKmP618({ rainHeightAboveStationKm: 2.5, elevationDeg: 5 });
    const curvedAt5 = 28.149477750639484;
    expect(flat - curvedAt5).toBeCloseTo(0.534805363535156, 9);
    const just = rainSlantPathLengthKmP618({ rainHeightAboveStationKm: 2.5, elevationDeg: 4.999999 });
    expect(Math.abs(just - curvedAt5)).toBeLessThan(1e-4);
  });

  it('throws outside the domain and never clamps', () => {
    for (const elevationDeg of [0, -1, 90.001, Number.NaN]) {
      expect(() => rainSlantPathLengthKmP618({ rainHeightAboveStationKm: 2.5, elevationDeg })).toThrow(RftkDomainError);
    }
    for (const rainHeightAboveStationKm of [0, -0.1, Number.NaN]) {
      expect(() => rainSlantPathLengthKmP618({ rainHeightAboveStationKm, elevationDeg: 30 })).toThrow(RftkDomainError);
    }
  });

  it('mutation guards: a 4 deg threshold, deg-as-rad or a different Re would fail the table above', () => {
    // 3 deg is on the curved branch: the flat form would give 47.768 km, not 45.447 km.
    const l = rainSlantPathLengthKmP618({ rainHeightAboveStationKm: 2.5, elevationDeg: 3 });
    expect(l).toBeLessThan(46);
    expect(l).toBeGreaterThan(45);
  });
});
