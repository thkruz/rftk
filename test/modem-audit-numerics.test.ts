import { describe, expect, it } from 'vitest';
import * as rf from '../src';
import { RftkDomainError } from '../src/core/validate';

describe('audit: demodFilterDistortion no-signal case and zonePoints (finding 4)', () => {
  const base = { esN0Linear: 10, symbolRateHz: 1, rollOff: 0.25 };
  for (const equalizer of ['none', 'mmse'] as const) {
    it(`a response that is identically zero throws RftkDomainError (${equalizer}): signal, noise and ISI are all 0, the ratio is 0/0`, () => {
      expect(() => rf.demodFilterDistortion({ ...base, powerResponse: () => 0, equalizer })).toThrow(RftkDomainError);
    });
    it(`a non-integer zonePoints throws RftkDomainError (${equalizer}); 17 points of a unity response keep SNR = Es/N0`, () => {
      expect(() => rf.demodFilterDistortion({ ...base, powerResponse: () => 1, equalizer, zonePoints: 16.5 })).toThrow(RftkDomainError);
      const r = rf.demodFilterDistortion({ ...base, powerResponse: () => 1, equalizer, zonePoints: 17 });
      expect(Math.abs(r.snrLinear / 10 - 1)).toBeLessThan(1e-9);
    });
  }
  it('a response that is zero only on part of the zone is still valid (the brick-wall tests rely on it)', () => {
    const r = rf.demodFilterDistortion({ ...base, powerResponse: (o) => (Math.abs(o) < 0.25 ? 1 : 0), equalizer: 'none' });
    expect(r.snrLinear).toBeGreaterThan(0);
  });
});
