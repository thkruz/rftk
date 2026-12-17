import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  P526_STRING_GROUP_SPACING_M,
  RftkDomainError,
  type StringObstructionP526,
  stretchedStringPointsP526,
  stringObstructionsP526,
} from '../src/index';

interface Case {
  name: string;
  distances: number[];
  heights: number[];
  effectiveEarthRadius: number;
  lengthUnitM: number;
  stringPoints: number[];
  obstructions: StringObstructionP526[];
}
// Expected values: validation/reference/p526-stretched-string.py, a literal sample-by-sample evaluation of P.526-16
// section 4.4 equation 44 in exact rational arithmetic (no hull, no rftk import).
const ref = JSON.parse(readFileSync(new URL('../validation/reference/p526-stretched-string-reference.json', import.meta.url), 'utf8')) as {
  cases: Case[];
};

describe('P.526-16 section 4.4 stretched string (eq 44) and obstruction grouping', () => {
  it('string points of 55 profiles equal the exact evaluation of equation 44', () => {
    expect(ref.cases.length).toBe(55);
    for (const c of ref.cases) {
      expect(stretchedStringPointsP526(c), c.name).toEqual(c.stringPoints);
    }
  });

  it('exact ties: the nearest maximum is taken, so every collinear contact is a string point (policy)', () => {
    const ties = ref.cases.filter((c) => c.name.startsWith('tie:'));
    expect(ties.length).toBe(4);
    for (const c of ties) expect(stretchedStringPointsP526(c), c.name).toEqual(c.stringPoints);
    const allOn = ties.find((c) => c.name.includes('all samples'));
    expect(stretchedStringPointsP526(allOn as Case)).toEqual([0, 1, 2, 3, 4, 5, 6]);
  });

  it('groups consecutive string points spaced 250 m or less into obstructions (w, x, y, z of Fig. 14)', () => {
    for (const c of ref.cases) {
      const got = stringObstructionsP526(c);
      expect(got.stringPoints, c.name).toEqual(c.stringPoints);
      expect(got.obstructions, c.name).toEqual(c.obstructions);
    }
    expect(ref.cases.some((c) => c.obstructions.some((o) => !o.singlePoint))).toBe(true);
  });

  it('published rule constant is 250 m, and 251 m spacing is not grouped', () => {
    expect(P526_STRING_GROUP_SPACING_M).toBe(250);
    const c = ref.cases.find((k) => k.name.includes('251 m')) as Case;
    const o = stringObstructionsP526(c).obstructions;
    expect(o.map((x) => [x.x, x.y])).toEqual([
      [1, 2],
      [3, 3],
    ]);
  });

  it('hand case: a ridge above the chord is the only string point (flat Earth limit)', () => {
    const r = stringObstructionsP526({ distances: [0, 1, 2, 3], heights: [0, 10, 0, 0], effectiveEarthRadius: 1e15, lengthUnitM: 1000 });
    expect(r.stringPoints).toEqual([0, 1, 3]);
    expect(r.obstructions).toEqual([{ w: 0, x: 1, y: 1, z: 3, p: 0, q: 2, singlePoint: true }]);
  });

  it('rejects short, mismatched, non-increasing or non-finite profiles and a bad radius', () => {
    const ok = { distances: [0, 1, 2], heights: [0, 1, 0], effectiveEarthRadius: 8000, lengthUnitM: 1000 };
    expect(() => stretchedStringPointsP526({ ...ok, distances: [0], heights: [0] })).toThrow(RftkDomainError);
    expect(() => stretchedStringPointsP526({ ...ok, heights: [0, 1] })).toThrow(RftkDomainError);
    expect(() => stretchedStringPointsP526({ ...ok, distances: [0, 1, 1] })).toThrow(RftkDomainError);
    expect(() => stretchedStringPointsP526({ ...ok, heights: [0, Number.NaN, 0] })).toThrow(RftkDomainError);
    expect(() => stretchedStringPointsP526({ ...ok, effectiveEarthRadius: 0 })).toThrow(RftkDomainError);
    expect(() => stringObstructionsP526({ ...ok, lengthUnitM: 0 })).toThrow(RftkDomainError);
  });
});
