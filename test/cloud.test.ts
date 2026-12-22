import { afterAll, describe, expect, it } from 'vitest';
import {
  cloudAttenuationLogNormalP840,
  cloudAttenuationP840,
  cloudMassAbsorptionKLP840,
  cloudWaterPermittivityP840,
  RftkDomainError,
  rainHeightKmP839,
} from '../src';
import { loadFixture, type Tolerance } from '../validation/lib/fixtures';
import { PRIVATE_ABSENT } from '../validation/lib/private-data';
import { recorder } from '../validation/lib/recorder';

const rec = recorder('cloud');
afterAll(() => rec.flush());

// Closed-form equations, a handful of exp/divide operations, evaluated in IEEE double by Excel and V8.
// The log-normal row adds an inverse Gaussian tail iterated to 1e-15, still far below 1e-10.
const DOUBLE_REPRO: Tolerance = { abs: 1e-14, rel: 1e-10, why: 'double-precision reproduction of SG3 workbook formulas' };

describe('P.840-9 Annex 1 against SG3 ValEx rev 8.3.1 (same edition)', () => {
  const fx = loadFixture(
    'sg3-valex-8.3.1/p840-9-cloud-statistical.json',
    { f: 'GHz', el: 'deg', epsRe: '1', epsIm: '1', eta: '1', KL: 'dB/(kg/m2)', Lred: 'kg/m2', Ac: 'dB' },
    32,
  );
  it.skipIf(PRIVATE_ABSENT).each(fx.rows.map((r) => [r.sourceRow, r] as const))('statistical row %i', (_n, row) => {
    const v = row.values as Record<string, number>;
    const e = cloudWaterPermittivityP840(v.f!);
    rec.checkRow(fx, row, 'epsRe', e.realPart, DOUBLE_REPRO);
    rec.checkRow(fx, row, 'epsIm', e.imaginaryPart, DOUBLE_REPRO);
    rec.checkRow(fx, row, 'eta', e.eta, DOUBLE_REPRO);
    rec.checkRow(fx, row, 'KL', cloudMassAbsorptionKLP840(v.f!), DOUBLE_REPRO);
    rec.checkRow(
      fx,
      row,
      'Ac',
      cloudAttenuationP840({ frequencyGHz: v.f!, elevationDeg: v.el!, reducedLiquidWaterKgM2: v.Lred! }),
      DOUBLE_REPRO,
    );
  });

  const ln = loadFixture(
    'sg3-valex-8.3.1/p840-9-cloud-lognormal.json',
    { f: 'GHz', el: 'deg', p: '%', mL: '1', sL: '1', pL: '%', lnTerm: '1', AcZenith: 'dB', Ac: 'dB' },
    32,
  );
  it.skipIf(PRIVATE_ABSENT).each(ln.rows.map((r) => [r.sourceRow, r] as const))('log-normal row %i', (_n, row) => {
    const v = row.values as Record<string, number>;
    const a = cloudAttenuationLogNormalP840({
      frequencyGHz: v.f!,
      elevationDeg: v.el!,
      percent: v.p!,
      mL: v.mL!,
      sigmaL: v.sL!,
      pLPercent: v.pL!,
    });
    rec.checkRow(ln, row, 'Ac', a, DOUBLE_REPRO);
  });

  it('log-normal attenuation is zero when p is not below P_L', () => {
    const base = { frequencyGHz: 20, elevationDeg: 30, mL: -1, sigmaL: 1, pLPercent: 50 };
    expect(cloudAttenuationLogNormalP840({ ...base, percent: 50 })).toBe(0);
    expect(cloudAttenuationLogNormalP840({ ...base, percent: 80 })).toBe(0);
  });

  it('refuses frequency and elevation outside the Annex 1 range', () => {
    expect(() => cloudMassAbsorptionKLP840(0.5)).toThrow(RftkDomainError);
    expect(() => cloudMassAbsorptionKLP840(201)).toThrow(RftkDomainError);
    expect(() => cloudAttenuationP840({ frequencyGHz: 20, elevationDeg: 4, reducedLiquidWaterKgM2: 1 })).toThrow(RftkDomainError);
  });
});

describe.skipIf(PRIVATE_ABSENT)('P.839-4 rain height against SG3 ValEx rev 8.3.1 (same edition)', () => {
  const fx = loadFixture('sg3-valex-8.3.1/p839-4-rain-height.json', { h0: 'km', hR: 'km' }, 8);
  it.each(fx.rows.map((r) => [r.sourceRow, r] as const))('rain height row %i', (_n, row) => {
    rec.checkRow(fx, row, 'hR', rainHeightKmP839(row.values.h0!), DOUBLE_REPRO);
  });
});
