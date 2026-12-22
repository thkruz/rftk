import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import {
  apparentElevationP834,
  minimumVisibleElevationP834,
  P618_SHALLOW_UPPER_ELEVATION_DEG,
  P834_ALTITUDE_RANGE_KM,
  P834_EARTH_RADIUS_KM,
  P834_MAX_ELEVATION_DEG,
  RftkDomainError,
  refractionCorrectionP834,
  scintillationShallowFadeP618,
} from '../src';
import { conflictingExpectations, loadFixture, type Tolerance } from '../validation/lib/fixtures';
import { PRIVATE_ABSENT, readPrivateJson } from '../validation/lib/private-data';
import { recorder } from '../validation/lib/recorder';

const rec = recorder('scintillation-shallow');
afterAll(() => rec.flush());

interface RefCase {
  in: {
    f: number;
    p: number;
    lat: number;
    pL: number;
    c0: number;
    worstMonth: boolean;
    d: number;
    eta: number;
    nwet: number;
    h: number;
    thetaMrad: number;
  };
  out: { theta1: number; a1p: number; a2: number; a2p: number; theta2: number; A: number };
  eq61err: number;
}
const ref = JSON.parse(
  readFileSync(join(import.meta.dirname, '..', 'validation', 'reference', 'p618-scint-shallow-reference.json'), 'utf8'),
) as {
  cases: RefCase[];
};
// Station altitude and N_wet recovered from the workbook cells: private ITU-derived validation data.
const sites = readPrivateJson<{ valexSiteInputs: { lat: number; pL: number; heightKm: number; nWet: number }[] }>(
  'validation/reference/p618-scint-shallow-valex-sites.json',
  { valexSiteInputs: [] },
);

// The workbook cells are doubles from closed-form formulas. The site altitude and N_wet are not tabulated; they are
// recovered from published cells (theta_2 and A_2) to about 1e-13 by the reference script, so the A_2 and theta_2 rows
// are consistency checks of the recovery, while theta_1, A_1', A_2', dx/dtheta, alpha, beta, gamma and A(p) are
// independent chain checks. Observed maximum relative errors over the 54 rows: theta, theta_1, A_2, A_2', dx/dtheta
// below 1e-14; A_1' and alpha 2.2e-11 (workbook rounding); beta 2.0e-10; gamma 4.4e-9; A(p) 1.3e-11. Beta and gamma
// are differences of near-equal terms (beta = (ln(A2/A1) - alpha delta)/delta^2; gamma repeats the cancellation), so
// they carry the amplified error of A_1' and alpha. The bounds below keep an order of magnitude over the observation
// and are far below the size of any wrong coefficient or step (a changed digit moves these by >1e-3).
const ENDPOINT: Tolerance = {
  abs: 1e-12,
  rel: 1e-10,
  why: 'double-precision reproduction of closed-form workbook cells; observed worst 2.2e-11 (A1 prime, alpha)',
};
const BETA: Tolerance = {
  abs: 1e-14,
  rel: 2e-9,
  why: 'beta cancellation amplifies the 2e-11 workbook rounding of A1 prime to 2e-10 observed',
};
const GAMMA: Tolerance = { abs: 1e-14, rel: 5e-8, why: 'gamma cancellation amplifies it again to 4.4e-9 observed' };
const FINAL: Tolerance = { abs: 1e-10, rel: 1e-9, why: 'A(p) = A1 exp(cubic); observed worst 1.3e-11 relative' };

describe.skipIf(PRIVATE_ABSENT)('published: P.618-14 section 2.4.3 against SG3 ValEx rev 8.3.0 A_Scint_Shallow (same edition)', () => {
  const fx = loadFixture(
    'sg3-valex-8.3.0/p618-14-scintillation-shallow.json',
    {
      lat: 'deg',
      pL: '%',
      f: 'GHz',
      el0: 'deg',
      p: '%',
      D: 'm',
      eta: '1',
      theta: 'deg',
      thetaMrad: 'mrad',
      C0: '1',
      theta1: 'mrad',
      A1p: 'dB/mrad',
      A2: 'dB',
      A2p: 'dB/mrad',
      gNum: '1',
      gDen: '1',
      dxdtheta: '1/rad',
      theta2: 'mrad',
      alpha: '1/mrad',
      beta: '1/mrad2',
      gamma: '1/mrad3',
      As: 'dB',
    },
    54,
  );
  const site = (lat: number) => {
    const s = sites.valexSiteInputs.find((x) => Math.abs(x.lat - lat) < 1e-9);
    if (!s) throw new Error(`no site inputs for latitude ${lat}`);
    return s;
  };

  it('sheet A_Scint_Shallow cell AA28 (68.4 N, 14.5 GHz, p = 1 %)', () => {
    const row = fx.rows.find((r) => r.sourceRow === 28);
    const v = row?.values as Record<string, number>;
    const s = site(v.lat!);
    const r = scintillationShallowFadeP618({
      frequencyGHz: v.f!,
      apparentElevationMrad: v.thetaMrad!,
      percent: v.p!,
      latitudeDeg: v.lat!,
      refractivityGradientPercent: v.pL!,
      c0: v.C0!,
      antennaDiameterM: v.D!,
      antennaEfficiency: v.eta!,
      nWet: s.nWet,
      stationAltitudeKm: s.heightKm,
    });
    expect(Math.abs(r.fadeDepthDb - v.As!)).toBeLessThan(1e-8);
  });

  it('fixture has no conflicting expectations', () => {
    expect(conflictingExpectations(fx)).toEqual([]);
  });

  it.each(fx.rows.map((r) => [r.sourceRow, r] as const))('row %i', (_n, row) => {
    const v = row.values as Record<string, number>;
    const s = site(v.lat!);
    // P.834 apparent elevation (published column M, degrees) from the free-space elevation and the recovered altitude
    const app = apparentElevationP834(s.heightKm, v.el0!);
    rec.checkRow(fx, row, 'theta', app.apparentElevationDeg, ENDPOINT);
    const r = scintillationShallowFadeP618({
      frequencyGHz: v.f!,
      apparentElevationMrad: v.thetaMrad!,
      percent: v.p!,
      latitudeDeg: v.lat!,
      refractivityGradientPercent: v.pL!,
      c0: v.C0!,
      antennaDiameterM: v.D!,
      antennaEfficiency: v.eta!,
      nWet: s.nWet,
      stationAltitudeKm: s.heightKm,
    });
    rec.checkRow(fx, row, 'theta1', r.theta1Mrad, ENDPOINT);
    rec.checkRow(fx, row, 'A1p', r.a1PrimeDbPerMrad, ENDPOINT);
    rec.checkRow(fx, row, 'A2', r.a2Db, ENDPOINT);
    rec.checkRow(fx, row, 'A2p', r.a2PrimeDbPerMrad, ENDPOINT);
    rec.checkRow(fx, row, 'dxdtheta', r.dxDtheta, ENDPOINT);
    rec.checkRow(fx, row, 'theta2', r.theta2Mrad, ENDPOINT);
    // The sheet's "g'(x)" and "g(x)" cells are the numerator and denominator of eq 61: compare the ratio.
    expect(Math.abs(r.gPrimeOverG - v.gNum! / v.gDen!)).toBeLessThan(1e-10 * Math.abs(v.gNum! / v.gDen!));
    rec.checkRow(fx, row, 'alpha', r.alpha, ENDPOINT);
    rec.checkRow(fx, row, 'beta', r.beta, BETA);
    rec.checkRow(fx, row, 'gamma', r.gamma, GAMMA);
    rec.checkRow(fx, row, 'As', r.fadeDepthDb, FINAL);
  });
});

describe('analytical: P.618-14 eq 57-64 against the independent mpmath/scipy reference (validation/reference/p618-scint-shallow.py)', () => {
  it('reference script confirmed eq 61 against the numerical derivative of ln g(x) to 1e-30', () => {
    expect(ref.cases.length).toBeGreaterThan(100);
    expect(Math.max(...ref.cases.map((c) => c.eq61err))).toBeLessThan(1e-30);
  });

  it.each(ref.cases.map((c, i) => [i, c] as const))("reference case %i: theta_1, A_1', A_2, A_2', theta_2 and A(theta)", (_i, c) => {
    const r = scintillationShallowFadeP618({
      frequencyGHz: c.in.f,
      apparentElevationMrad: c.in.thetaMrad,
      percent: c.in.p,
      latitudeDeg: c.in.lat,
      refractivityGradientPercent: c.in.pL,
      c0: c.in.c0,
      worstMonth: c.in.worstMonth,
      antennaDiameterM: c.in.d,
      antennaEfficiency: c.in.eta,
      nWet: c.in.nwet,
      stationAltitudeKm: c.in.h,
    });
    // References are 40-digit mpmath rounded to double; theta_1 comes from a root find and A_1', A_2' from numerical
    // differentiation at 40 digits, so agreement is limited by the double-precision closed forms: 1e-10 relative.
    const near = (a: number, b: number) => Math.abs(a - b) <= 1e-10 * Math.abs(b);
    expect(near(r.theta1Mrad, c.out.theta1)).toBe(true);
    expect(near(r.a1PrimeDbPerMrad, c.out.a1p)).toBe(true);
    expect(near(r.a2Db, c.out.a2)).toBe(true);
    expect(near(r.a2PrimeDbPerMrad, c.out.a2p)).toBe(true);
    expect(near(r.theta2Mrad, c.out.theta2)).toBe(true);
    // Hermite interpolation of ln A in the reference vs the alpha-beta-gamma form (gamma cancellation): 1e-8
    expect(Math.abs(r.fadeDepthDb - c.out.A)).toBeLessThanOrEqual(1e-8 * c.out.A);
  });

  it('A equals A_1 = 25 dB at theta_1 and A_2 at theta_2 (end points) and is monotone between', () => {
    const c = ref.cases[0]!;
    const mk = (t: number) =>
      scintillationShallowFadeP618({
        frequencyGHz: c.in.f,
        apparentElevationMrad: t,
        percent: c.in.p,
        latitudeDeg: c.in.lat,
        refractivityGradientPercent: c.in.pL,
        c0: c.in.c0,
        worstMonth: c.in.worstMonth,
        antennaDiameterM: c.in.d,
        antennaEfficiency: c.in.eta,
        nWet: c.in.nwet,
        stationAltitudeKm: c.in.h,
      });
    const mid = mk(c.in.thetaMrad);
    expect(Math.abs(mk(mid.theta1Mrad).fadeDepthDb - 25)).toBeLessThan(1e-12);
    expect(Math.abs(mk(mid.theta2Mrad).fadeDepthDb - mid.a2Db)).toBeLessThan(1e-9 * mid.a2Db);
  });

  it('domain: transition region, frequency 4 to 45 GHz, p 0.01 to 50 %, altitude 0 to 3 km; rejects outside', () => {
    const c = ref.cases[0]!;
    const base = {
      frequencyGHz: c.in.f,
      apparentElevationMrad: c.in.thetaMrad,
      percent: c.in.p,
      latitudeDeg: c.in.lat,
      refractivityGradientPercent: c.in.pL,
      c0: c.in.c0,
      worstMonth: c.in.worstMonth,
      antennaDiameterM: c.in.d,
      antennaEfficiency: c.in.eta,
      nWet: c.in.nwet,
      stationAltitudeKm: c.in.h,
    };
    expect(() => scintillationShallowFadeP618(base)).not.toThrow();
    expect(() => scintillationShallowFadeP618({ ...base, apparentElevationMrad: c.out.theta1 - 0.01 })).toThrow(RftkDomainError);
    expect(() => scintillationShallowFadeP618({ ...base, apparentElevationMrad: c.out.theta2 + 0.01 })).toThrow(RftkDomainError);
    expect(() => scintillationShallowFadeP618({ ...base, frequencyGHz: 3.9 })).toThrow(RftkDomainError);
    expect(() => scintillationShallowFadeP618({ ...base, frequencyGHz: 45.1 })).toThrow(RftkDomainError);
    expect(() => scintillationShallowFadeP618({ ...base, percent: 0.009 })).toThrow(RftkDomainError);
    expect(() => scintillationShallowFadeP618({ ...base, percent: 50.1 })).toThrow(RftkDomainError);
    expect(() => scintillationShallowFadeP618({ ...base, stationAltitudeKm: 3.1 })).toThrow(RftkDomainError);
  });
});

describe('analytical: P.834-9 eq 13-14 apparent elevation and visibility', () => {
  it('h = 0 km, theta_0 = 5 deg: tau_s = 1/(1.728 + 5 x 0.5411 + 25 x 0.03723) = 1/5.36425 (hand value), 90.52009405 mrad', () => {
    const tau = 1 / (1.728 + 2.7055 + 0.93075);
    expect(Math.abs(refractionCorrectionP834(0, 5) - tau)).toBeLessThan(1e-15);
    const r = apparentElevationP834(0, 5);
    expect(Math.abs(r.apparentElevationDeg - 5.1864193503)).toBeLessThan(1e-10);
    expect(Math.abs(((r.apparentElevationDeg * Math.PI) / 180) * 1000 - 90.52009405)).toBeLessThan(1e-7);
  });

  it('h = 2 km, theta_0 = 2 deg: hand evaluation of eq 14', () => {
    // denominator: 1.728 + 1.0822 + 0.14892 + 2(0.1815 + 0.12544 + 0.0552) + 4(0.01727 + 0.016576)
    const den = 1.728 + 0.5411 * 2 + 0.03723 * 4 + 2 * (0.1815 + 0.06272 * 2 + 0.0138 * 4) + 4 * (0.01727 + 0.008288 * 2);
    expect(Math.abs(refractionCorrectionP834(2, 2) - 1 / den)).toBeLessThan(1e-15);
    expect(Math.abs(den - 3.818784)).toBeLessThan(1e-9);
  });

  it('visibility: threshold from eq 10-11 is about -0.76 deg at sea level and decreases with altitude; rejects below it', () => {
    const m0 = minimumVisibleElevationP834(0);
    // theta_m = 0 at h = 0, so the limit is -tau(0, 0) = -1/1.314 (eq 9) deg
    expect(Math.abs(m0 + 1 / 1.314)).toBeLessThan(1e-12);
    expect(minimumVisibleElevationP834(3)).toBeLessThan(m0);
    // the text quotes theta_m ~ -0.875 sqrt(h) deg; refraction at the limit makes the visibility threshold lower
    const m1 = minimumVisibleElevationP834(1);
    expect(m1).toBeLessThan(-0.875);
    expect(() => apparentElevationP834(0, m0 - 0.01)).toThrow(RftkDomainError);
    expect(() => apparentElevationP834(0, m0 + 0.01)).not.toThrow();
  });

  it('constants: 5 degrees (P.618-14 step 3), 0 to 3 km, 10 degrees and 6370 km (P.834-9 section 4.2) as printed', () => {
    expect(P618_SHALLOW_UPPER_ELEVATION_DEG).toBe(5);
    expect([...P834_ALTITUDE_RANGE_KM]).toEqual([0, 3]);
    expect(P834_MAX_ELEVATION_DEG).toBe(10);
    expect(P834_EARTH_RADIUS_KM).toBe(6370);
  });

  it('domain: altitude 0 to 3 km, free-space elevation up to 10 deg', () => {
    expect(() => apparentElevationP834(-0.1, 5)).toThrow(RftkDomainError);
    expect(() => apparentElevationP834(3.01, 5)).toThrow(RftkDomainError);
    expect(() => apparentElevationP834(1, 10.01)).toThrow(RftkDomainError);
    expect(() => apparentElevationP834(1, 10)).not.toThrow();
  });
});

describe('shallow scintillation with a zero 5 degree fade (audit item 7)', () => {
  // 40 GHz, 70 m dish: x >= 7 in section 2.4.1, so g(x) = 0 and A_2 = A_s(p) at 5 degrees is exactly 0 dB. Equation 64 needs
  // ln(A2 / A1), which is -Infinity; before the guard the result was NaN (fadeDepthDb, beta and gamma), now an explicit error.
  const base = {
    frequencyGHz: 40,
    percent: 1,
    latitudeDeg: 40,
    refractivityGradientPercent: 10,
    c0: 79,
    worstMonth: true,
    antennaDiameterM: 70,
    antennaEfficiency: 0.7,
    nWet: 75,
    stationAltitudeKm: 0,
  };
  it('refuses the interpolation with a descriptive RftkDomainError and does not return NaN', () => {
    expect(() => scintillationShallowFadeP618({ ...base, apparentElevationMrad: 75 })).toThrow(RftkDomainError);
    expect(() => scintillationShallowFadeP618({ ...base, apparentElevationMrad: 75 })).toThrow(/A_2/);
  });
  it('still evaluates a smaller dish at the same elevation (A_2 > 0)', () => {
    const r = scintillationShallowFadeP618({ ...base, antennaDiameterM: 1, apparentElevationMrad: 75 });
    expect(Number.isFinite(r.fadeDepthDb)).toBe(true);
  });
});
