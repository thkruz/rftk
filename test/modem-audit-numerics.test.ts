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

describe('audit: adcClippingSdrLinear at severe overload (finding 12)', () => {
  // mpmath at >= 100 digits (precision raised with the level) of SDR = a^2 / D, a = erf(g/sqrt 2), g = sqrt(2 10^(-L/10)),
  // D = erfc(g/sqrt 2)(a + g^2) - g sqrt(2/pi) exp(-g^2/2). Limit g -> 0: 2 / (pi - 2) = 1.7519383938841087.
  const ref: [number, number][] = [
    [-10, 1586607.2094103034],
    [-3, 95.603737156423683],
    [0, 22.159415326258041],
    [2, 11.905781178159254],
    [3, 9.3439862287791284],
    [3.1, 9.1387785392560054],
    [6, 5.4411499318163203],
    [10, 3.4923125962759341],
    [20, 2.1618176071887986],
    [40, 1.7886395475532487],
    [60, 1.755569472707349],
    [100, 1.7519746621240043], // was 1.75197437247
    [140, 1.7519387565622567],
    [200, 1.7519383942467868], // was 0.000286
    [300, 1.7519383938841123], // was Infinity
    [1000, 1.7519383938841087],
    [5000, 1.7519383938841087],
    [1e5, 1.7519383938841087], // g underflows to 0: the limit
  ];
  for (const [level, expected] of ref) {
    it(`SDR at ${level} dBFS composite level`, () => {
      const v = rf.adcClippingSdrLinear({ compositeLevelDbfs: level });
      expect(Math.abs(v / expected - 1)).toBeLessThan(1e-9);
    });
  }
});

describe('audit: antenna ratio overflow and cutoff (finding 17)', () => {
  // mpmath at 60 digits from (r +- 1)^2 / (2 (1 + r^2)) evaluated at the exact double r; the limit r -> infinity is 1/2 for both hands.
  const pol: [number, 'matched' | 'opposite', number][] = [
    [1e160, 'matched', 0.5], // was NaN
    [1e160, 'opposite', 0.5], // was NaN
    [1e155, 'matched', 0.5],
    [1e8, 'matched', 0.50000001],
    [1e8, 'opposite', 0.49999999],
    [2, 'matched', 0.9],
    [2, 'opposite', 0.1],
    [1.0000001, 'matched', 0.9999999999999975],
    [1.0000001, 'opposite', 2.4999997529193479e-15],
    [1.000000000001, 'opposite', 2.5004445226674882e-25],
  ];
  for (const [r, hand, expected] of pol) {
    it(`circularPolarizationEfficiency r = ${r}, ${hand}`, () => {
      const v = rf.circularPolarizationEfficiency({ axialRatio: r, hand });
      expect(Math.abs(v / expected - 1)).toBeLessThan(1e-12);
    });
  }
  // mpmath at 80 digits: (sin(N h) / (N sin h))^2, h = delta / 2 (theta = 90 deg gives cos = 0 exactly).
  const arr: [number, number, number][] = [
    [1e13, 1e-12, 0.036781430581529053], // was 1 (|sin h| < 1e-12 cutoff)
    [1e13, 6e-13, 0.0022127618527574485], // was 1
    [4, 6.283187307179586, 0.999999999995], // near the first grating lobe
    [8, 12.566374614359172, 0.999999999916], // near the second grating lobe
  ];
  for (const [n, delta, expected] of arr) {
    it(`uniformLinearArrayPowerPattern N = ${n}, delta = ${delta} at theta = 90 deg`, () => {
      const v = rf.uniformLinearArrayPowerPattern({ elementCount: n, spacingWavelengths: 0.5, phaseStepRad: delta, thetaDeg: 90 });
      expect(Math.abs(v / expected - 1)).toBeLessThan(1e-9);
    });
  }
});

describe('audit: output-sized loops (finding 10)', () => {
  // Old code: phaseStepRad 1e18 with spacing 0.5 never returned (m + 1 === m at m ~ 1.6e17; killed after 20 s).
  // Expected angles: mpmath at 400 digits, lobes m with |2 pi m - delta| <= k a for the exact double delta.
  const cases: [number, number, number[]][] = [
    [0.5, 1e18, [62.468740995375813]],
    [3, 1e18, [41.951976170436236, 65.771789644014844, 85.581627165839345, 104.85030910207747, 126.13060880041685, 157.36291022400089]],
    [0.5, -1e18, [117.53125900462419]],
    [2, 1.2345678901234568e22, [31.59797364993561, 69.405887219850233, 98.525787826328369, 130.41013019079843]],
    [0.5, 1e300, [45.960971840591043]],
  ];
  for (const [a, delta, expected] of cases) {
    it(`uniformLinearArrayLobeAnglesDeg spacing ${a}, phase step ${delta} rad`, () => {
      const v = rf.uniformLinearArrayLobeAnglesDeg({ spacingWavelengths: a, phaseStepRad: delta });
      expect(v.length).toBe(expected.length);
      v.forEach((x, i) => expect(Math.abs(x - (expected[i] as number))).toBeLessThan(1e-9));
    });
  }
  it('uniformLinearArrayLobeAnglesDeg: a result of more than 1e6 lobes is a domain error, checked before the loop', () => {
    expect(() => rf.uniformLinearArrayLobeAnglesDeg({ spacingWavelengths: 1e18, phaseStepRad: 0 })).toThrow(RftkDomainError);
    expect(() => rf.uniformLinearArrayLobeAnglesDeg({ spacingWavelengths: 2e6, phaseStepRad: 0 })).toThrow(RftkDomainError);
    expect(rf.uniformLinearArrayLobeAnglesDeg({ spacingWavelengths: 1e5, phaseStepRad: 0 }).length).toBe(200001);
  });
  it('mixerSpurTable: maxOrder above 1000 (about 1e6 rows) is a domain error instead of an unbounded loop', () => {
    expect(() => rf.mixerSpurTable({ loHz: 1e9, rfHz: 1.1e9, maxOrder: 1e9 })).toThrow(RftkDomainError);
    expect(() => rf.mixerSpurTable({ loHz: 1e9, rfHz: 1.1e9, maxOrder: 1001 })).toThrow(RftkDomainError);
    expect(rf.mixerSpurTable({ loHz: 1e9, rfHz: 1.1e9, maxOrder: 3 }).length).toBeGreaterThan(0);
  });
  it('s1528TaylorCoefficients: sideLobeCount above 1000 is a domain error (the root search is quadratic in it)', () => {
    expect(() => rf.s1528TaylorCoefficients({ sideLobeRatioDb: 25, sideLobeCount: 1e9 })).toThrow(RftkDomainError);
    expect(() => rf.s1528TaylorCoefficients({ sideLobeRatioDb: 25, sideLobeCount: 1001 })).toThrow(RftkDomainError);
  });
});
