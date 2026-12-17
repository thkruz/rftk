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

describe('audit: demodFilterDistortion precision at extreme SNR (finding 11)', () => {
  // Exact: a flat power response c leaves S = N = c and zero ISI, so the matched-filter SNR is Es/N0 for any c.
  // A unity response with Nf = 1 gives SNR(f) = Es/N0 at every point, so the MMSE SNR is Es/N0 (1/mean(1/(1+g)) - 1 = g).
  it('flat response 0.1, roll-off 0.25, Es/N0 1e14, no equaliser: SNR = 1e14 and ISI is zero to the 1e-14 rounding of the folded RC sum (was 6.32e13, ISI 5.8e-16)', () => {
    const r = rf.demodFilterDistortion({ esN0Linear: 1e14, powerResponse: () => 0.1, symbolRateHz: 1, rollOff: 0.25, equalizer: 'none' });
    expect(Math.abs(r.snrLinear / 1e14 - 1)).toBeLessThan(1e-9);
    expect(r.isiRel / r.signalRel).toBeLessThan(1e-27); // rounding of the folded RC sums, ~1e-28
  });
  for (const g of [1e-16, 1e-10, 1e14]) {
    it(`unity response, Es/N0 ${g}, MMSE: SNR = Es/N0 (was ${g === 1e-16 ? '0' : 'rounded'})`, () => {
      const r = rf.demodFilterDistortion({ esN0Linear: g, powerResponse: () => 1, symbolRateHz: 1, rollOff: 0.25, equalizer: 'mmse' });
      expect(Math.abs(r.snrLinear / g - 1)).toBeLessThan(1e-9);
    });
  }
});
