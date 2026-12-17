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

describe('audit: amplifier inverses at extreme targets (finding 5)', () => {
  // Expected values: mpmath at 80 digits from the closed forms of Saleh (1981) and Rapp (1991), not from rftk.
  const saleh = { kind: 'saleh', gainDb: 20, psatDbm: 0, smoothness: 2 } as const;
  const rapp = (s: number) => ({ kind: 'rapp', gainDb: 20, psatDbm: 0, smoothness: s }) as const;
  const cases: [string, rf.AmplifierModel, number, number][] = [
    ['Saleh -140 dBm (was -160.006945215)', saleh, -140, -159.99999999999998],
    ['Saleh -170 dBm (was -Infinity)', saleh, -170, -190],
    ['Saleh -0.5 dBm', saleh, -0.5, -16.954938716753367],
    ['Saleh -1e-10 dBm', saleh, -1e-10, -13.979441766186875],
    ['Saleh -3 dBm', saleh, -3, -21.620338801425304],
    ['Rapp s=4 -1e-16 dBm (was Infinity)', rapp(4), -1e-16, 20.089310799931436],
    ['Rapp s=2 -1e-12 dBm', rapp(2), -1e-12, 41.683771578182278],
    ['Rapp s=4 -0.01 dBm', rapp(4), -0.01, -14.915693037707673],
    ['Rapp s=1 -120 dBm', rapp(1), -120, -139.99999999999566],
    ['Rapp s=4 -100 dBm', rapp(4), -100, -120],
  ];
  for (const [name, model, target, expected] of cases) {
    it(`inputForOutputDbm ${name}`, () => {
      const x = rf.inputForOutputDbm(model, target);
      expect(Math.abs(x - expected)).toBeLessThan(1e-9);
    });
    it(`composition output(input(target)) = target: ${name}`, () => {
      const y = rf.outputPowerDbm(model, rf.inputForOutputDbm(model, target));
      expect(Math.abs(y - target)).toBeLessThan(1e-9);
    });
  }
  it('composition input(output(x)) = x on the rising branch, Saleh and Rapp', () => {
    for (const model of [saleh, rapp(2), rapp(4)]) {
      for (const x of [-190, -150, -100, -40, -20, -16]) {
        expect(Math.abs(rf.inputForOutputDbm(model, rf.outputPowerDbm(model, x)) - x)).toBeLessThan(1e-9);
      }
    }
  });
  it('the back-off wrappers inherit the fix: Saleh output back-off 170 dB gives -190 dBm input at Psat 0, G 20', () => {
    expect(Math.abs(rf.inputForOutputBackoffFromSaturationDb(saleh, 170) + 190)).toBeLessThan(1e-9);
  });
});
