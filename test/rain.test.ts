import fc from 'fast-check';
import { afterAll, describe, expect, it } from 'vitest';
import {
  P618_RAIN_EFFECTIVE_EARTH_RADIUS_KM,
  P618_RAIN_FREQUENCY_RANGE_GHZ,
  P618_RAIN_PERCENT_RANGE,
  P838_FREQUENCY_RANGE_GHZ,
  RftkDomainError,
  rainAttenuationP618,
  rainCoefficientsP838,
  rainPolarizationCoefficientsP838,
  rainSlantPathLengthKmP618,
  specificRainAttenuationP838,
} from '../src';
import { conflictingExpectations, distinctInputs, loadFixture, type Tolerance } from '../validation/lib/fixtures';
import { PRIVATE_ABSENT, readPrivateJson } from '../validation/lib/private-data';
import { recorder } from '../validation/lib/recorder';

const rec = recorder('rain');
afterAll(() => rec.flush());

// Workbook values are IEEE doubles computed by Excel from the same closed-form equations. Reordering of
// floating-point operations and differing exp/log/pow implementations perturb results by a few ulp per
// operation; the longest chain here (P.618 steps 2-10, ~40 operations incl. pow of logs) stays well below
// 1e-12 relative in practice. 1e-10 relative leaves two orders of headroom and is far tighter than any
// physically meaningful difference. Any formula error (wrong coefficient, step, branch) exceeds it by orders.
const DOUBLE_REPRO: Tolerance = { abs: 1e-12, rel: 1e-10, why: 'double-precision reproduction of closed-form SG3 workbook formulas' };

describe.skipIf(PRIVATE_ABSENT)('P.838-3 against SG3 ValEx rev 8.3.0 (same edition)', () => {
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

describe.skipIf(PRIVATE_ABSENT)('P.618-14 section 2.2.1.1 against SG3 ValEx rev 8.3.0 (same edition)', () => {
  const fx = loadFixture(
    'sg3-valex-8.3.0/p618-14-rain-attenuation.json',
    { lat: 'deg', hs: 'km', f: 'GHz', el: 'deg', tau: 'deg', p: '%', hR: 'km', R001: 'mm/h', Ap: 'dB', A001: 'dB' },
    64,
  );

  it('London benchmark: sheet P.618-14 A_Rain cell U29', () => {
    const row = fx.rows.find((r) => r.sourceRow === 29);
    const v = row!.values as Record<string, number>;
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
    expect(Math.abs(r.attenuationDb - v.Ap!)).toBeLessThan(1e-9);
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

// P.838-3 Table 5 as printed (strings keep the printed digits, so the precision of every entry is known): 116 rows,
// 1 to 1000 GHz. Private validation data (see docs/validation/PRIVATE-VALIDATION.md).
const TABLE5_DATA = readPrivateJson<{
  table5: [string, string, string, string, string][];
  polarizationCases: [number, number, number, number, number][];
}>('validation/inline/p838-3-table5.json', { table5: [], polarizationCases: [] });
const TABLE5 = TABLE5_DATA.table5;
const halfUlp = (printed: string): number => {
  const sig = printed.replace(/^0\.?0*/u, '').replace('.', '').length;
  return 0.5 * 10 ** (Math.floor(Math.log10(Number(printed))) - sig + 1);
};

describe('published: P.838-3 Table 5 and eq 4-5 (validation/benchmarks/rain-p838-p618.py)', () => {
  it.skipIf(PRIVATE_ABSENT)(
    'Table 5: every printed row from 1 to 1000 GHz agrees with eq 2 and 3 within half a unit of the last printed digit',
    () => {
      for (const row of TABLE5) {
        const c = rainCoefficientsP838(Number(row[0]));
        const got = [c.kH, c.alphaH, c.kV, c.alphaV];
        for (let i = 0; i < 4; i++) {
          const printed = row[i + 1]!;
          // 1.02 allows the three entries (4, 37 and 66 GHz alphaV) that sit 1.6% of a unit beyond the rounding half-unit
          expect(Math.abs(got[i]! - Number(printed))).toBeLessThanOrEqual(1.02 * halfUlp(printed));
        }
      }
    },
  );

  it.skipIf(PRIVATE_ABSENT)(
    'P838_FREQUENCY_RANGE_GHZ is 1 to 1000 GHz (P.838-3 section 1); both Table 5 edge rows are met and outside throws',
    () => {
      expect([...P838_FREQUENCY_RANGE_GHZ]).toEqual([1, 1000]);
      expect(TABLE5[0]![0]).toBe('1');
      expect(TABLE5[TABLE5.length - 1]![0]).toBe('1000');
      expect(() => rainCoefficientsP838(1)).not.toThrow();
      expect(() => rainCoefficientsP838(1000)).not.toThrow();
      expect(() => rainCoefficientsP838(0.99)).toThrow(RftkDomainError);
      expect(() => rainCoefficientsP838(1000.1)).toThrow(RftkDomainError);
    },
  );

  it.skipIf(PRIVATE_ABSENT)(
    'rainPolarizationCoefficientsP838: eq 4 and 5 on Table 5 inputs at oblique tilt and elevations below 20 deg',
    () => {
      // [f, elevation, tilt, k, alpha] from the script; inputs are printed 4-digit table values, so 1e-3 relative.
      const cases = TABLE5_DATA.polarizationCases;
      for (const [f, el, tau, k, alpha] of cases) {
        const r = rainPolarizationCoefficientsP838({ frequencyGHz: f, elevationDeg: el, tiltDeg: tau });
        expect(Math.abs(r.k - k) / k).toBeLessThan(1e-3);
        expect(Math.abs(r.alpha - alpha) / alpha).toBeLessThan(1e-3);
      }
    },
  );
});

describe('analytical: P.618-14 section 2.2.1.1 constants and step 2 below 5 degrees (rain-p838-p618.py)', () => {
  it('rainSlantPathLengthKmP618: eq 2 below 5 deg agrees with the independent spherical-shell geometry within 5e-4', () => {
    // [h km, elevation deg, eq 2 evaluated by the script, exact law-of-cosines slant length]
    const cases: readonly (readonly [number, number, number, number])[] = [
      [2.5, 0.1, 191.8530875, 191.8682064],
      [2.5, 0.5, 144.918064, 144.9323269],
      [2.5, 1, 105.6355956, 105.6478994],
      [2.5, 2, 64.60029443, 64.60894494],
      [2.5, 3, 45.44686002, 45.45323359],
      [2.5, 4.99, 28.20368072, 28.20775211],
      [4.0, 0.1, 246.3544596, 246.3850869],
      [4.0, 0.5, 196.936994, 196.9665005],
      [4.0, 1, 151.6651683, 151.6918329],
      [4.0, 2, 98.32096569, 98.34122005],
      [4.0, 3, 70.79593047, 70.81144459],
      [4.0, 4.99, 44.63902223, 44.64922644],
      [0.8, 0.1, 102.7235702, 102.7262922],
      [0.8, 0.5, 64.03447856, 64.03679386],
      [0.8, 1, 40.35105806, 40.3527539],
      [0.8, 2, 22.09976327, 22.10076721],
      [0.8, 3, 15.0318906, 15.03258642],
      [0.8, 4.99, 9.140812993, 9.141240522],
    ];
    for (const [h, el, eq2, exact] of cases) {
      const got = rainSlantPathLengthKmP618({ rainHeightAboveStationKm: h, elevationDeg: el });
      expect(Math.abs(got - eq2)).toBeLessThan(1e-9 * eq2);
      expect(Math.abs(got - exact) / exact).toBeLessThan(5e-4);
    }
  });

  it('P618_RAIN_EFFECTIVE_EARTH_RADIUS_KM is 8500 km (P.618-14 section 2.2.1.1 parameter list)', () => {
    expect(P618_RAIN_EFFECTIVE_EARTH_RADIUS_KM).toBe(8500);
  });

  it('P618_RAIN_FREQUENCY_RANGE_GHZ and P618_RAIN_PERCENT_RANGE are 1 to 55 GHz and 0.001 to 5 percent, edges accepted and outside rejected', () => {
    expect([...P618_RAIN_FREQUENCY_RANGE_GHZ]).toEqual([1, 55]);
    expect([...P618_RAIN_PERCENT_RANGE]).toEqual([0.001, 5]);
    const base = {
      frequencyGHz: 20,
      elevationDeg: 30,
      tiltDeg: 45,
      latitudeDeg: 40,
      stationHeightKm: 0.1,
      rainHeightKm: 3,
      rainRate001MmPerH: 30,
      percent: 0.01,
    };
    for (const o of [{ frequencyGHz: 1 }, { frequencyGHz: 55 }, { percent: 0.001 }, { percent: 5 }]) {
      expect(() => rainAttenuationP618({ ...base, ...o })).not.toThrow();
    }
    for (const o of [{ frequencyGHz: 0.99 }, { frequencyGHz: 55.1 }, { percent: 0.0009 }, { percent: 5.1 }]) {
      expect(() => rainAttenuationP618({ ...base, ...o })).toThrow(RftkDomainError);
    }
  });
});
