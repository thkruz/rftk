import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import {
  cantingAngleSigmaDegP618,
  crossPolarizationDiscriminationP618,
  deepFadeC0P618,
  P618_DEEP_FADE_ELEVATION_RANGE_MRAD,
  P618_DEEP_FADE_FREQUENCY_RANGE_GHZ,
  P618_DEEP_FADE_MIN_DB,
  P618_DEEP_FADE_PERCENT_RANGE,
  P618_TOTAL_PERCENT_RANGE,
  P618_TOTAL_RAIN_MAX_PERCENT,
  P618_XPD_ELEVATION_RANGE_DEG,
  P618_XPD_FREQUENCY_RANGE_GHZ,
  P618_XPD_PERCENT_RANGE,
  RftkDomainError,
  rainAttenuationP618,
  rainExceedanceP618,
  scintillationDeepFadeP618,
  totalAttenuationP618,
} from '../src';
import { conflictingExpectations, loadFixture, type Tolerance } from '../validation/lib/fixtures';
import { recorder } from '../validation/lib/recorder';

const rec = recorder('p618-b1');
afterAll(() => rec.flush());

// Same basis as test/rain.test.ts: SG3 workbook values are doubles from closed-form Excel formulas; the longest chain
// here (rain steps 2-10 inside the inversion, or ~15 operations with logs and powers) stays far below 1e-10 relative.
const DOUBLE_REPRO: Tolerance = { abs: 1e-12, rel: 1e-10, why: 'double-precision reproduction of closed-form SG3 workbook formulas' };
// Reference values from validation/reference/p618-b1.py are IEEE doubles from the same closed forms in Python math.
const PY_REPRO: Tolerance = {
  abs: 1e-12,
  rel: 1e-12,
  why: 'closed-form transcription in Python vs TypeScript; log10/pow differ by a few ulp',
};

interface Ref {
  xpd: {
    f: number;
    el: number;
    tau: number;
    p: number;
    ap: number;
    sigma: number;
    cf: number;
    vf: number;
    ca: number;
    ctau: number;
    ctheta: number;
    csigma: number;
    xpdRain: number;
    cice: number;
    xpd: number;
  }[];
  deep: { f: number; lat: number; pl: number; c0: number; theta: number; p: number; worst: boolean; kw: number; nu: number; a: number }[];
  total: { p: number; ar: number; ac: number; ag: number; as: number; at: number }[];
}
const ref = JSON.parse(readFileSync(join(import.meta.dirname, '..', 'validation', 'reference', 'p618-b1-reference.json'), 'utf8')) as Ref;

const near = (actual: number, expected: number, tol: Tolerance): boolean =>
  Math.abs(actual - expected) <= Math.max(tol.abs, (tol.rel ?? 0) * Math.abs(expected));

describe('published: P.618-14 section 2.5 total attenuation against SG3 ValEx rev 8.3.0 (same edition)', () => {
  const sites = loadFixture(
    'sg3-valex-8.3.0/p618-14-total-attenuation.json',
    { p: '%', AG: 'dB', AC: 'dB', AR: 'dB', AS: 'dB', AT: 'dB' },
    48,
  );
  const sweep = loadFixture(
    'sg3-valex-8.3.0/p618-14-total-attenuation-sweep.json',
    { p: '%', AG: 'dB', AC: 'dB', AR: 'dB', AS: 'dB', AT: 'dB' },
    20,
  );

  it('sheet Att_Tot cell S29 = 2.371148082600565 dB (London, 13.75 GHz, p = 0.1 %)', () => {
    const v = sites.rows.find((r) => r.sourceRow === 29)!.values;
    expect(v.AT).toBe(2.371148082600565);
    const at = totalAttenuationP618({ percent: v.p!, rainDb: v.AR!, cloudDb: v.AC!, gasDb: v.AG!, scintillationDb: v.AS! });
    expect(near(at, 2.371148082600565, DOUBLE_REPRO)).toBe(true);
  });

  it('sheet Att_Tot cell K92 = 1.210194016028658 dB at p = 5 % (eq 65 includes rain at the 5 % edge)', () => {
    const v = sweep.rows.find((r) => r.sourceRow === 92)!.values;
    expect(v.AT).toBe(1.210194016028658);
    expect(
      near(
        totalAttenuationP618({ percent: 5, rainDb: v.AR!, cloudDb: v.AC!, gasDb: v.AG!, scintillationDb: v.AS! }),
        1.210194016028658,
        DOUBLE_REPRO,
      ),
    ).toBe(true);
  });

  it('sheet Att_Tot cell K88 = 0.37420468774569243 dB at p = 50 % (eq 66, no rain term)', () => {
    const v = sweep.rows.find((r) => r.sourceRow === 88)!.values;
    expect(v.AT).toBe(0.37420468774569243);
    expect(
      near(
        totalAttenuationP618({ percent: 50, rainDb: v.AR!, cloudDb: v.AC!, gasDb: v.AG!, scintillationDb: v.AS! }),
        0.37420468774569243,
        DOUBLE_REPRO,
      ),
    ).toBe(true);
  });

  it('fixtures have no conflicting expectations', () => {
    expect(conflictingExpectations(sites)).toEqual([]);
    expect(conflictingExpectations(sweep)).toEqual([]);
  });

  it.each(sites.rows.map((r) => [r.sourceRow, r] as const))('annual statistics row %i', (_n, row) => {
    const v = row.values as Record<string, number>;
    const at = totalAttenuationP618({ percent: v.p!, rainDb: v.AR!, cloudDb: v.AC!, gasDb: v.AG!, scintillationDb: v.AS! });
    rec.checkRow(sites, row, 'AT', at, DOUBLE_REPRO);
  });

  it.each(sweep.rows.map((r) => [r.sourceRow, r] as const))('sweep row %i', (_n, row) => {
    const v = row.values as Record<string, number>;
    const at = totalAttenuationP618({ percent: v.p!, rainDb: v.AR!, cloudDb: v.AC!, gasDb: v.AG!, scintillationDb: v.AS! });
    rec.checkRow(sweep, row, 'AT', at, DOUBLE_REPRO);
  });
});

describe('analytical: P.618-14 eq 65-66 combination (validation/reference/p618-b1.py)', () => {
  it.each(ref.total.map((c, i) => [i, c] as const))('combination case %i against the independent script', (_i, c) => {
    const at = totalAttenuationP618({ percent: c.p, rainDb: c.ar, cloudDb: c.ac, gasDb: c.ag, scintillationDb: c.as });
    expect(near(at, c.at, PY_REPRO)).toBe(true);
  });

  it('hand values: only rain gives A_R; rain 3, cloud 1, scintillation 4 gives sqrt(16 + 16) with gas 0.5', () => {
    expect(totalAttenuationP618({ percent: 0.1, rainDb: 3.3, cloudDb: 0, gasDb: 0, scintillationDb: 0 })).toBeCloseTo(3.3, 14);
    expect(totalAttenuationP618({ percent: 1, rainDb: 3, cloudDb: 1, gasDb: 0.5, scintillationDb: 4 })).toBeCloseTo(
      0.5 + Math.sqrt(32),
      14,
    );
  });

  it('p > 5 % ignores the rain input (eq 66) and the 5 % edge keeps it (eq 65)', () => {
    const a = { rainDb: 9, cloudDb: 0.3, gasDb: 0.2, scintillationDb: 0.4 };
    expect(totalAttenuationP618({ percent: 5.0001, ...a })).toBeCloseTo(0.2 + Math.hypot(0.3, 0.4), 14);
    expect(totalAttenuationP618({ percent: 5, ...a })).toBeCloseTo(0.2 + Math.hypot(9.3, 0.4), 14);
  });

  it('accepts 0.001 and 50 %, rejects outside, and rejects negative components', () => {
    const a = { rainDb: 1, cloudDb: 0.1, gasDb: 0.1, scintillationDb: 0.1 };
    expect(() => totalAttenuationP618({ percent: P618_TOTAL_PERCENT_RANGE[0], ...a })).not.toThrow();
    expect(() => totalAttenuationP618({ percent: P618_TOTAL_PERCENT_RANGE[1], ...a })).not.toThrow();
    expect(() => totalAttenuationP618({ percent: 0.0009, ...a })).toThrow(RftkDomainError);
    expect(() => totalAttenuationP618({ percent: 50.1, ...a })).toThrow(RftkDomainError);
    expect(() => totalAttenuationP618({ percent: 1, ...a, gasDb: -0.1 })).toThrow(RftkDomainError);
    expect(() => totalAttenuationP618({ percent: 1, ...a, rainDb: Number.NaN })).toThrow(RftkDomainError);
  });

  it('the combination never exceeds the linear sum and never falls below the largest of its parts', () => {
    const a = { percent: 0.01, rainDb: 6, cloudDb: 1, gasDb: 0.5, scintillationDb: 2 };
    const at = totalAttenuationP618(a);
    expect(at).toBeLessThanOrEqual(6 + 1 + 0.5 + 2);
    expect(at).toBeGreaterThanOrEqual(0.5 + 7);
  });
});

describe('published: P.618-14 section 4.1 XPD against SG3 ValEx rev 8.3.0 (same edition)', () => {
  const fx = loadFixture(
    'sg3-valex-8.3.0/p618-14-xpd.json',
    {
      p: '%',
      f: 'GHz',
      el: 'deg',
      tau: 'deg',
      Ap: 'dB',
      Cf: 'dB',
      Vf: '1',
      CA: 'dB',
      Ctau: 'dB',
      Ctheta: 'dB',
      Csigma: 'dB',
      XPDrain: 'dB',
      Cice: 'dB',
      XPDp: 'dB',
    },
    64,
  );
  // The sheet also evaluates 8 rows at 85.8 deg elevation, outside the stated validity (theta <= 60 deg);
  // rftk throws there, so those rows are checked only for the throw.
  const inDomain = fx.rows.filter((r) => r.values.el! <= 60);
  const outDomain = fx.rows.filter((r) => r.values.el! > 60);

  it('sheet XPD cell T24 = 40.203026378451234 dB (London, 14.25 GHz, p = 0.1 %)', () => {
    const row = fx.rows.find((r) => r.sourceRow === 24)!;
    expect(row.values.XPDp).toBe(40.203026378451234);
    const v = row.values;
    const r = crossPolarizationDiscriminationP618({
      rainAttenuationDb: v.Ap!,
      frequencyGHz: v.f!,
      elevationDeg: v.el!,
      tiltDeg: v.tau!,
      percent: v.p!,
    });
    expect(near(r.xpdDb, 40.203026378451234, DOUBLE_REPRO)).toBe(true);
  });

  it('fixture has no conflicting expectations and 56 rows lie inside the stated elevation limit', () => {
    expect(conflictingExpectations(fx)).toEqual([]);
    expect(inDomain.length).toBe(56);
    expect(outDomain.length).toBe(8);
  });

  it.each(inDomain.map((r) => [r.sourceRow, r] as const))('row %i', (_n, row) => {
    const v = row.values as Record<string, number>;
    const r = crossPolarizationDiscriminationP618({
      rainAttenuationDb: v.Ap!,
      frequencyGHz: v.f!,
      elevationDeg: v.el!,
      tiltDeg: v.tau!,
      percent: v.p!,
    });
    rec.checkRow(fx, row, 'Cf', r.cfDb, DOUBLE_REPRO);
    rec.checkRow(fx, row, 'Vf', r.vf, DOUBLE_REPRO);
    rec.checkRow(fx, row, 'CA', r.caDb, DOUBLE_REPRO);
    rec.checkRow(fx, row, 'Ctau', r.ctauDb, DOUBLE_REPRO);
    rec.checkRow(fx, row, 'Ctheta', r.cthetaDb, DOUBLE_REPRO);
    rec.checkRow(fx, row, 'Csigma', r.csigmaDb, DOUBLE_REPRO);
    rec.checkRow(fx, row, 'XPDrain', r.xpdRainDb, DOUBLE_REPRO);
    rec.checkRow(fx, row, 'Cice', r.ciceDb, DOUBLE_REPRO);
    rec.checkRow(fx, row, 'XPDp', r.xpdDb, DOUBLE_REPRO);
  });

  it('the 8 sheet rows above 60 deg elevation are rejected as outside the method', () => {
    for (const row of outDomain) {
      const v = row.values;
      expect(() =>
        crossPolarizationDiscriminationP618({
          rainAttenuationDb: v.Ap!,
          frequencyGHz: v.f!,
          elevationDeg: v.el!,
          tiltDeg: v.tau!,
          percent: v.p!,
        }),
      ).toThrow(RftkDomainError);
    }
  });
});

describe('analytical: P.618-14 eq 71-78 across 6-55 GHz (validation/reference/p618-b1.py)', () => {
  it.each(ref.xpd.map((c, i) => [i, c] as const))('xpd case %i against the independent script', (_i, c) => {
    const r = crossPolarizationDiscriminationP618({
      rainAttenuationDb: c.ap,
      frequencyGHz: c.f,
      elevationDeg: c.el,
      tiltDeg: c.tau,
      percent: c.p,
      ...(c.p === 0.5 ? { cantingSigmaDeg: c.sigma } : {}),
    });
    expect(near(r.cfDb, c.cf, PY_REPRO)).toBe(true);
    expect(near(r.vf, c.vf, PY_REPRO)).toBe(true);
    expect(near(r.caDb, c.ca, PY_REPRO)).toBe(true);
    expect(near(r.ctauDb, c.ctau, PY_REPRO)).toBe(true);
    expect(near(r.cthetaDb, c.ctheta, PY_REPRO)).toBe(true);
    expect(near(r.csigmaDb, c.csigma, PY_REPRO)).toBe(true);
    expect(near(r.xpdRainDb, c.xpdRain, PY_REPRO)).toBe(true);
    expect(near(r.ciceDb, c.cice, PY_REPRO)).toBe(true);
    expect(near(r.xpdDb, c.xpd, PY_REPRO)).toBe(true);
  });

  it('hand values: C_tau is 0 at 45 deg and 14.9485 dB at 0 and 90 deg; C_theta is 0 at 0 deg; sigma table is 0, 5, 10, 15 deg', () => {
    const base = { rainAttenuationDb: 10, frequencyGHz: 20, elevationDeg: 0, tiltDeg: 45, percent: 1 };
    expect(crossPolarizationDiscriminationP618(base).ctauDb).toBeCloseTo(0, 12);
    expect(crossPolarizationDiscriminationP618(base).cthetaDb).toBeCloseTo(0, 12);
    expect(crossPolarizationDiscriminationP618({ ...base, tiltDeg: 0 }).ctauDb).toBeCloseTo(-10 * Math.log10(1 - 0.484 * 2), 12);
    expect(crossPolarizationDiscriminationP618({ ...base, tiltDeg: 90 }).ctauDb).toBeCloseTo(14.9485, 4);
    expect([1, 0.1, 0.01, 0.001].map(cantingAngleSigmaDegP618)).toEqual([0, 5, 10, 15]);
  });

  it('ice lowers XPD: C_ice is 0 at p = 0.001 % and grows with p; XPD_p = XPD_rain - C_ice', () => {
    const base = { rainAttenuationDb: 8, frequencyGHz: 20, elevationDeg: 30, tiltDeg: 30 };
    const low = crossPolarizationDiscriminationP618({ ...base, percent: 0.001 });
    expect(low.ciceDb).toBeCloseTo(0, 10);
    const one = crossPolarizationDiscriminationP618({ ...base, percent: 1 });
    expect(one.ciceDb).toBeCloseTo((one.xpdRainDb * 0.3) / 2, 12);
    expect(one.xpdDb).toBeCloseTo(one.xpdRainDb - one.ciceDb, 12);
  });

  it('domain: 6-55 GHz, 0-60 deg, p 0.001-1 %, Ap > 0; other percentages need cantingSigmaDeg; no clamping', () => {
    const base = { rainAttenuationDb: 5, frequencyGHz: 20, elevationDeg: 30, tiltDeg: 45, percent: 0.1 };
    expect(() => crossPolarizationDiscriminationP618({ ...base, frequencyGHz: P618_XPD_FREQUENCY_RANGE_GHZ[0] })).not.toThrow();
    expect(() => crossPolarizationDiscriminationP618({ ...base, frequencyGHz: P618_XPD_FREQUENCY_RANGE_GHZ[1] })).not.toThrow();
    expect(() => crossPolarizationDiscriminationP618({ ...base, frequencyGHz: 5.99 })).toThrow(RftkDomainError);
    expect(() => crossPolarizationDiscriminationP618({ ...base, frequencyGHz: 55.01 })).toThrow(RftkDomainError);
    expect(() => crossPolarizationDiscriminationP618({ ...base, elevationDeg: P618_XPD_ELEVATION_RANGE_DEG[1] })).not.toThrow();
    expect(() => crossPolarizationDiscriminationP618({ ...base, elevationDeg: 60.01 })).toThrow(RftkDomainError);
    expect(() => crossPolarizationDiscriminationP618({ ...base, percent: 1.01 })).toThrow(RftkDomainError);
    expect(() => crossPolarizationDiscriminationP618({ ...base, rainAttenuationDb: 0 })).toThrow(RftkDomainError);
    expect(() => crossPolarizationDiscriminationP618({ ...base, percent: 0.5 })).toThrow(RftkDomainError);
    expect(() => crossPolarizationDiscriminationP618({ ...base, percent: 0.5, cantingSigmaDeg: 7 })).not.toThrow();
  });
});

describe('analytical: P.618-14 range constants of sections 2.4.2, 2.5 and 4.1 against the printed values', () => {
  it('total attenuation constants: 0.001 to 50 % and the 5 % rain limit (eq 65 and 66)', () => {
    expect([...P618_TOTAL_PERCENT_RANGE]).toEqual([0.001, 50]);
    expect(P618_TOTAL_RAIN_MAX_PERCENT).toBe(5);
  });

  it('cross-polarization constants: 6 to 55 GHz, 0 to 60 deg, 0.001 to 1 %', () => {
    expect([...P618_XPD_FREQUENCY_RANGE_GHZ]).toEqual([6, 55]);
    expect([...P618_XPD_ELEVATION_RANGE_DEG]).toEqual([0, 60]);
    expect([...P618_XPD_PERCENT_RANGE]).toEqual([0.001, 1]);
  });

  it('deep fading constants: 1 to 45 GHz, 0.5 to 5 deg as mrad, 0.001 to 50 %, 25 dB; both elevation edges accepted', () => {
    expect([...P618_DEEP_FADE_FREQUENCY_RANGE_GHZ]).toEqual([1, 45]);
    expect(P618_DEEP_FADE_ELEVATION_RANGE_MRAD[0]).toBeCloseTo((0.5 * Math.PI * 1000) / 180, 12);
    expect(P618_DEEP_FADE_ELEVATION_RANGE_MRAD[1]).toBeCloseTo((5 * Math.PI * 1000) / 180, 12);
    expect([...P618_DEEP_FADE_PERCENT_RANGE]).toEqual([0.001, 50]);
    expect(P618_DEEP_FADE_MIN_DB).toBe(25);
    const base = { frequencyGHz: 12, percent: 1, latitudeDeg: 40, refractivityGradientPercent: 5, c0: 76 };
    expect(() => scintillationDeepFadeP618({ ...base, apparentElevationMrad: P618_DEEP_FADE_ELEVATION_RANGE_MRAD[0] })).not.toThrow();
    expect(() => scintillationDeepFadeP618({ ...base, apparentElevationMrad: P618_DEEP_FADE_ELEVATION_RANGE_MRAD[1] })).not.toThrow();
  });
});

describe('published: P.618-14 section 2.4.2 deep fading against SG3 ValEx rev 8.3.0 (same edition)', () => {
  const fx = loadFixture(
    'sg3-valex-8.3.0/p618-14-scintillation-deep.json',
    { lat: 'deg', pL: '%', f: 'GHz', p: '%', thetaMrad: 'mrad', nu: 'dB', C0: '1', Kw: '1', As: 'dB' },
    54,
  );

  it('sheet A_scint_Deep cell O23 = 34.4047692214991 dB (68.4 N, 14.5 GHz, p = 1 %)', () => {
    const row = fx.rows.find((r) => r.sourceRow === 23)!;
    expect(row.values.As).toBe(34.4047692214991);
    const v = row.values;
    const r = scintillationDeepFadeP618({
      frequencyGHz: v.f!,
      apparentElevationMrad: v.thetaMrad!,
      percent: v.p!,
      latitudeDeg: v.lat!,
      refractivityGradientPercent: v.pL!,
      c0: v.C0!,
    });
    expect(near(r.fadeDepthDb, 34.4047692214991, DOUBLE_REPRO)).toBe(true);
  });

  it('fixture has no conflicting expectations', () => {
    expect(conflictingExpectations(fx)).toEqual([]);
  });

  it.each(fx.rows.map((r) => [r.sourceRow, r] as const))('row %i', (_n, row) => {
    const v = row.values as Record<string, number>;
    const r = scintillationDeepFadeP618({
      frequencyGHz: v.f!,
      apparentElevationMrad: v.thetaMrad!,
      percent: v.p!,
      latitudeDeg: v.lat!,
      refractivityGradientPercent: v.pL!,
      c0: v.C0!,
    });
    rec.checkRow(fx, row, 'nu', r.nuDb, DOUBLE_REPRO);
    rec.checkRow(fx, row, 'Kw', r.kw, DOUBLE_REPRO);
    rec.checkRow(fx, row, 'As', r.fadeDepthDb, DOUBLE_REPRO);
  });
});

describe('analytical: P.618-14 eq 50-56 across latitude bands, both forms (validation/reference/p618-b1.py)', () => {
  it.each(ref.deep.map((c, i) => [i, c] as const))('deep fade case %i against the independent script', (_i, c) => {
    const r = scintillationDeepFadeP618({
      frequencyGHz: c.f,
      apparentElevationMrad: c.theta,
      percent: c.p,
      latitudeDeg: c.lat,
      refractivityGradientPercent: c.pl,
      c0: c.c0,
      worstMonth: c.worst,
    });
    expect(near(r.kw, c.kw, PY_REPRO)).toBe(true);
    expect(near(r.nuDb, c.nu, PY_REPRO)).toBe(true);
    expect(near(r.fadeDepthDb, c.a, PY_REPRO)).toBe(true);
    expect(r.withinValidFadeDepth).toBe(c.a >= 25);
  });

  it('Table 3 C0: 76 land, 70 high land, 76 + 6 r over water', () => {
    expect(deepFadeC0P618('land-low')).toBe(76);
    expect(deepFadeC0P618('land-high')).toBe(70);
    expect(deepFadeC0P618('water', 1)).toBe(82);
    expect(deepFadeC0P618('water', 0.5)).toBe(79);
    expect(() => deepFadeC0P618('water', 1.1)).toThrow(RftkDomainError);
  });

  it('domain: 1-45 GHz, 0.5-5 deg apparent elevation, p 0.001-50 %; rejects outside', () => {
    const base = { frequencyGHz: 12, apparentElevationMrad: 30, percent: 1, latitudeDeg: 40, refractivityGradientPercent: 5, c0: 76 };
    expect(() => scintillationDeepFadeP618(base)).not.toThrow();
    expect(() => scintillationDeepFadeP618({ ...base, frequencyGHz: 0.9 })).toThrow(RftkDomainError);
    expect(() => scintillationDeepFadeP618({ ...base, frequencyGHz: 45.1 })).toThrow(RftkDomainError);
    expect(() => scintillationDeepFadeP618({ ...base, apparentElevationMrad: 8 })).toThrow(RftkDomainError);
    expect(() => scintillationDeepFadeP618({ ...base, apparentElevationMrad: 88 })).toThrow(RftkDomainError);
    expect(() => scintillationDeepFadeP618({ ...base, percent: 60 })).toThrow(RftkDomainError);
    expect(() => scintillationDeepFadeP618({ ...base, refractivityGradientPercent: 0 })).toThrow(RftkDomainError);
  });
});

describe('published: rain exceedance inverts P.618-14 eq 8 on the SG3 ValEx rev 8.3.0 A_Rain rows', () => {
  const fx = loadFixture(
    'sg3-valex-8.3.0/p618-14-rain-attenuation.json',
    { lat: 'deg', hs: 'km', f: 'GHz', el: 'deg', tau: 'deg', p: '%', hR: 'km', R001: 'mm/h', Ap: 'dB', A001: 'dB' },
    64,
  );
  const input = (v: Record<string, number>) => ({
    frequencyGHz: v.f!,
    elevationDeg: v.el!,
    tiltDeg: v.tau!,
    latitudeDeg: v.lat!,
    stationHeightKm: v.hs!,
    rainHeightKm: v.hR!,
    rainRate001MmPerH: v.R001!,
  });
  // Forward error budget 1e-10 relative in A_p (as in test/rain.test.ts) divided by the smallest slope
  // |d ln A_p / d ln p| over the usable published rows (0.18, measured with a central difference) gives 5.5e-10
  // relative in p; 1e-9 leaves a margin of 1.8. The observed maximum is 1.6e-14.
  const INVERT: Tolerance = { abs: 0, rel: 1e-9, why: 'forward 1e-10 over slope >= 0.18, margin 1.8' };
  // Rows whose eq 8 curve is not monotone in 0.001-5 % (selected here from the forward model, no expected value taken from it).
  const monotone = (v: Record<string, number>): boolean => {
    let prev = Number.POSITIVE_INFINITY;
    for (let i = 0; i <= 600; i += 1) {
      const a = rainAttenuationP618({ ...input(v), percent: 0.001 * 5000 ** (i / 600) }).attenuationDb;
      if (!(a < prev)) return false;
      prev = a;
    }
    return true;
  };
  const usable = fx.rows.filter((r) => (r.values.Ap ?? 0) > 0 && monotone(r.values));
  const ambiguous = fx.rows.filter((r) => (r.values.Ap ?? 0) > 0 && !monotone(r.values));

  it('sheet A_Rain cell U29 = 6.79807226654774 dB at p = 0.01 % inverts to p = 0.01 %', () => {
    const row = fx.rows.find((r) => r.sourceRow === 29)!;
    expect(row.values.Ap).toBe(6.79807226654774);
    const out = rainExceedanceP618({ ...input(row.values), marginDb: 6.79807226654774 }).outagePercent;
    expect(near(out, row.values.p!, { abs: 0, rel: 1e-9, why: 'inversion' })).toBe(true);
  });

  it('rows whose A_p has a maximum inside 0.001-5 % (A_0.01 of about 80 dB) are refused as ambiguous', () => {
    expect(ambiguous.length).toBeGreaterThanOrEqual(1);
    for (const row of ambiguous)
      expect(() => rainExceedanceP618({ ...input(row.values), marginDb: row.values.Ap! })).toThrow(RftkDomainError);
  });

  it('fixture rows with a nonzero rain attenuation exist in several percentages', () => {
    expect(conflictingExpectations(fx)).toEqual([]);
    expect(new Set(usable.map((r) => r.values.p)).size).toBeGreaterThanOrEqual(3);
  });

  it.each(usable.map((r) => [r.sourceRow, r] as const))('row %i: margin A_p returns the sheet percentage', (_n, row) => {
    const v = row.values as Record<string, number>;
    const out = rainExceedanceP618({ ...input(v), marginDb: v.Ap! });
    rec.check({
      caseId: `rain-exceedance:${fx.file}:${row.sourceRow}`,
      model: 'LINK-AVAIL-P618',
      output: 'p',
      unit: '%',
      sourceId: fx.meta.sourceId,
      edition: fx.meta.edition,
      locator: `${fx.meta.sheet}!U${row.sourceRow}`,
      inputKey: String(row.sourceRow),
      evidence: 'published-vector',
      expected: v.p!,
      actual: out.outagePercent,
      tol: INVERT,
    });
    expect(out.availabilityPercent).toBeCloseTo(100 - v.p!, 6);
  });
});

describe('analytical: rain exceedance properties and domain', () => {
  const base = {
    frequencyGHz: 20,
    elevationDeg: 35,
    tiltDeg: 45,
    latitudeDeg: 40,
    stationHeightKm: 0.1,
    rainHeightKm: 3,
    rainRate001MmPerH: 40,
  };
  const at = (percent: number) => rainAttenuationP618({ ...base, percent }).attenuationDb;

  it('A_p falls with p across 0.001-5 % on a 200-point log grid (the solution is unique)', () => {
    let prev = Number.POSITIVE_INFINITY;
    for (let i = 0; i <= 200; i += 1) {
      const p = 0.001 * 5000 ** (i / 200);
      const a = at(p);
      expect(a).toBeLessThan(prev);
      prev = a;
    }
  });

  it('inverts the forward model at six percentages to the percentage given, and availability is 100 - p', () => {
    for (const p of [0.001, 0.003, 0.02, 0.3, 2, 5]) {
      const r = rainExceedanceP618({ ...base, marginDb: at(p) });
      expect(Math.abs(r.outagePercent / p - 1)).toBeLessThan(1e-9);
      expect(r.availabilityPercent).toBeCloseTo(100 - p, 8);
    }
  });

  it('edges are accepted and margins outside A(5 %) to A(0.001 %) throw instead of extrapolating', () => {
    expect(() => rainExceedanceP618({ ...base, marginDb: at(0.001) })).not.toThrow();
    expect(() => rainExceedanceP618({ ...base, marginDb: at(5) })).not.toThrow();
    expect(() => rainExceedanceP618({ ...base, marginDb: at(0.001) * 1.0001 })).toThrow(RftkDomainError);
    expect(() => rainExceedanceP618({ ...base, marginDb: at(5) * 0.9999 })).toThrow(RftkDomainError);
    expect(() => rainExceedanceP618({ ...base, marginDb: Number.NaN })).toThrow(RftkDomainError);
  });

  it('a path without rain attenuation has no in-range exceedance for a positive margin', () => {
    expect(() => rainExceedanceP618({ ...base, rainRate001MmPerH: 0, marginDb: 1 })).toThrow(RftkDomainError);
  });
});
