import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import * as rf from '../src';

/**
 * Matrix batch AN1: single-tone FM output S/N. Expected values come from validation/reference/fm-single-tone-an1.py:
 * eq. (1) of ITU Handbook on Satellite Communications (FSS) 4.1.1.1 with f1 = 0, f2 = f_m and eq. (4), and an independent
 * numerical integral of the discriminator noise density. Nothing is taken from rftk.
 */
interface Case {
  beta: number;
  fm: number;
  cn: number;
  p: number;
  w: number;
  eq1: number;
  quad: number;
}
const cases = JSON.parse(
  readFileSync(new URL('../validation/reference/fm-single-tone-an1-reference.json', import.meta.url), 'utf8'),
) as Case[];

describe('single-tone FM (batch AN1)', () => {
  it('fmSingleToneSnrDb equals eq. (1) with f1 = 0 and the numerical noise integral', () => {
    for (const c of cases) {
      const got = rf.fmSingleToneSnrDb({ cnDb: c.cn, modulationIndex: c.beta, preEmphasisDb: c.p, weightingDb: c.w });
      expect(Math.abs(got - c.eq1), JSON.stringify(c)).toBeLessThan(1e-9);
      expect(Math.abs(got - c.quad), JSON.stringify(c)).toBeLessThan(1e-9);
    }
  });

  it('fmSingleToneImprovementDb is 10 log10 6 at beta = 1, and consistent with fmSingleToneSnrDb', () => {
    expect(Math.abs(rf.fmSingleToneImprovementDb({ modulationIndex: 1 }) - 10 * Math.log10(6))).toBeLessThan(1e-12);
    expect(
      Math.abs(rf.fmSingleToneSnrDb({ cnDb: 15, modulationIndex: 2 }) - 15 - rf.fmSingleToneImprovementDb({ modulationIndex: 2 })),
    ).toBeLessThan(1e-12);
  });

  it('rejects a non-positive modulation index', () => {
    expect(() => rf.fmSingleToneImprovementDb({ modulationIndex: 0 })).toThrow();
    expect(() => rf.fmSingleToneSnrDb({ cnDb: 15, modulationIndex: -1 })).toThrow();
  });
});
