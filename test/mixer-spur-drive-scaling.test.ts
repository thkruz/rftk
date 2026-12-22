import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { mixerSpurLevelDbcAtRfDrive } from '../src';

interface Case {
  m: number;
  n: number;
  levelAtA1Dbc: number;
  levelAtA2Dbc: number;
  observedDeltaDb: number;
}
interface Ref {
  dpDb: number;
  cases: Case[];
}
const ref = JSON.parse(readFileSync(new URL('../validation/reference/mixer-spur-scaling-reference.json', import.meta.url), 'utf8')) as Ref;

describe('mixer spur level versus RF drive (Marki MM1A-0622HPSM-2 data sheet p. 8)', () => {
  it('reproduces the printed example: 2RF x 2LO spur 75 dBc at -10 dBm becomes 85 dBc at -20 dBm', () => {
    const l = mixerSpurLevelDbcAtRfDrive({ referenceSpurLevelDbc: -75, referenceRfInputDbm: -10, rfInputDbm: -20, rfOrder: 2 });
    expect(l).toBeCloseTo(-85, 12);
  });
  it('matches the exact-arithmetic polynomial-nonlinearity reference for RF orders 2 to 6', () => {
    for (const c of ref.cases) {
      const l = mixerSpurLevelDbcAtRfDrive({
        referenceSpurLevelDbc: c.levelAtA1Dbc,
        referenceRfInputDbm: -10,
        rfInputDbm: -10 + ref.dpDb,
        rfOrder: c.n,
      });
      expect(Math.abs(l - c.levelAtA2Dbc)).toBeLessThan(1e-6);
    }
  });
  it('leaves the level unchanged at the reference drive and for a first-order RF product', () => {
    expect(mixerSpurLevelDbcAtRfDrive({ referenceSpurLevelDbc: -40, referenceRfInputDbm: -10, rfInputDbm: -10, rfOrder: 5 })).toBe(-40);
    expect(mixerSpurLevelDbcAtRfDrive({ referenceSpurLevelDbc: -40, referenceRfInputDbm: -10, rfInputDbm: 3, rfOrder: 1 })).toBe(-40);
  });
  it('rejects order 0, non-integer order and non-finite input', () => {
    const base = { referenceSpurLevelDbc: -60, referenceRfInputDbm: -10, rfInputDbm: -20 };
    expect(() => mixerSpurLevelDbcAtRfDrive({ ...base, rfOrder: 0 })).toThrow(RangeError);
    expect(() => mixerSpurLevelDbcAtRfDrive({ ...base, rfOrder: 2.5 })).toThrow(RangeError);
    expect(() => mixerSpurLevelDbcAtRfDrive({ ...base, rfOrder: 2, rfInputDbm: Number.NaN })).toThrow(RangeError);
  });
});
