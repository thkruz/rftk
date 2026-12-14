import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  bandpassTransmissionDb,
  butterworthBandpassAttenuationDb,
  butterworthBandpassPowerRatio,
  butterworthEquivalentNoiseBandwidthHz,
  butterworthFilteredNoisePowerW,
  butterworthRolloffDbPerDecade,
  notchAttenuationDb,
  notchPowerRatio,
  prepareButterworthBandpass,
  prepareNotch,
  RftkDomainError,
} from '../src';

const f0 = 1.5e9;
const W = 36e6;
const base = { centreHz: f0, bandwidthHz: W };
// Float allowance: a power, a log and a division, a few ulp (< 1e-14 relative); 1e-12 is two orders of headroom.
const REL = 1e-12;

describe('Butterworth band-pass [analytical]', () => {
  it('is -3.0103 dB (half power) at the edges f0 +/- W/2 for every order, and 0 dB at centre', () => {
    for (const order of [1, 2, 3, 4, 6, 10]) {
      for (const sign of [-1, 1]) {
        const p = butterworthBandpassPowerRatio({ ...base, order, frequencyHz: f0 + (sign * W) / 2 });
        // Independent: x = 1 so |H|^2 = 1/(1+1) exactly.
        expect(p).toBeCloseTo(0.5, 14);
        const db = butterworthBandpassAttenuationDb({ ...base, order, frequencyHz: f0 + (sign * W) / 2 });
        expect(db).toBeCloseTo(10 * Math.log10(2), 12);
      }
      expect(butterworthBandpassPowerRatio({ ...base, order, frequencyHz: f0 })).toBe(1);
      expect(butterworthBandpassAttenuationDb({ ...base, order, frequencyHz: f0 })).toBe(0);
    }
  });

  it('known values: n=2 at x=2 is 1/17; n=3 at x=1.5 is 1/(1+1.5^6)', () => {
    // Hand derivation: x^(2n) = 2^4 = 16; 1.5^6 = 11.390625.
    expect(butterworthBandpassPowerRatio({ ...base, order: 2, frequencyHz: f0 + W })).toBeCloseTo(1 / 17, 14);
    expect(butterworthBandpassPowerRatio({ ...base, order: 3, frequencyHz: f0 + 0.75 * W })).toBeCloseTo(1 / 12.390625, 14);
  });

  it('rolls off at 20 n dB per decade far from the band (slope between x=100 and x=1000 -> 20n dB)', () => {
    for (const order of [1, 2, 4, 6]) {
      const a1 = butterworthBandpassAttenuationDb({ ...base, order, frequencyHz: f0 + 100 * (W / 2) });
      const a2 = butterworthBandpassAttenuationDb({ ...base, order, frequencyHz: f0 + 1000 * (W / 2) });
      // Exact slope is 10 log10((1+1000^2n)/(1+100^2n)) = 20n up to a 1e-4-relative remainder at n=1 (x=100: 1e-4).
      expect(a2 - a1).toBeCloseTo(20 * order, 3);
      expect(butterworthRolloffDbPerDecade(order)).toBe(20 * order);
    }
  });

  it('is symmetric about the centre', () => {
    fc.assert(
      fc.property(fc.double({ min: 0, max: 5e7, noNaN: true }), fc.integer({ min: 1, max: 12 }), (d, order) => {
        const hi = butterworthBandpassPowerRatio({ ...base, order, frequencyHz: f0 + d });
        const lo = butterworthBandpassPowerRatio({ ...base, order, frequencyHz: f0 - d });
        expect(hi).toBeCloseTo(lo, 14);
      }),
    );
  });

  it('attenuation dB equals -10 log10 of the power ratio', () => {
    const p = { ...base, order: 6, frequencyHz: f0 + 30e6 };
    expect(butterworthBandpassAttenuationDb(p)).toBeCloseTo(-10 * Math.log10(butterworthBandpassPowerRatio(p)), 10);
  });

  it('mutation check: a 20 log10 (amplitude) instead of 10 log10 would double the edge attenuation to 6.02 dB', () => {
    const db = butterworthBandpassAttenuationDb({ ...base, order: 4, frequencyHz: f0 + W / 2 });
    expect(Math.abs(db - 3.0103)).toBeLessThan(1e-3);
    expect(Math.abs(db - 6.0206)).toBeGreaterThan(1);
  });

  it('mutation check: an exponent of n instead of 2n would make n=2 at x=2 equal 1/5, not 1/17', () => {
    const p = butterworthBandpassPowerRatio({ ...base, order: 2, frequencyHz: f0 + W });
    expect(Math.abs(p - 1 / 17)).toBeLessThan(1e-12);
    expect(Math.abs(p - 1 / 5)).toBeGreaterThan(0.1);
  });

  it('adds a flat insertion loss to the shape [analytical]', () => {
    const t = bandpassTransmissionDb({ ...base, order: 3, frequencyHz: f0 + W / 2, insertionLossDb: 2 });
    expect(t).toBeCloseTo(-2 - 10 * Math.log10(2), 12);
    expect(bandpassTransmissionDb({ ...base, order: 3, frequencyHz: f0, insertionLossDb: 2.5 })).toBe(-2.5);
  });

  it('rejects invalid input', () => {
    const ok = { ...base, order: 2, frequencyHz: f0 };
    expect(() => butterworthBandpassPowerRatio({ ...ok, bandwidthHz: 0 })).toThrow(RftkDomainError);
    expect(() => butterworthBandpassPowerRatio({ ...ok, bandwidthHz: -1 })).toThrow(RftkDomainError);
    expect(() => butterworthBandpassPowerRatio({ ...ok, order: 0 })).toThrow(RftkDomainError);
    expect(() => butterworthBandpassPowerRatio({ ...ok, order: 2.5 })).toThrow(RftkDomainError);
    expect(() => butterworthBandpassAttenuationDb({ ...ok, frequencyHz: Number.NaN })).toThrow(RftkDomainError);
    expect(() => bandpassTransmissionDb({ ...ok, insertionLossDb: -1 })).toThrow(RftkDomainError);
    expect(() => butterworthRolloffDbPerDecade(0)).toThrow(RftkDomainError);
  });
});

describe('notch [analytical]', () => {
  const n = { ...base, order: 4, depthDb: 30 };
  it('has exactly the stated depth at the centre and -> 0 dB far away', () => {
    expect(notchAttenuationDb({ ...n, frequencyHz: f0 })).toBeCloseTo(30, 10);
    expect(notchAttenuationDb({ ...n, frequencyHz: f0 + 50 * W })).toBeLessThan(1e-9);
  });
  it('at f0 +/- W/2 the power is (1 + 10^(-D/10)) / 2', () => {
    const expected = (1 + 10 ** -3) / 2;
    expect(notchPowerRatio({ ...n, frequencyHz: f0 + W / 2 })).toBeCloseTo(expected, 14);
    expect(notchPowerRatio({ ...n, frequencyHz: f0 - W / 2 })).toBeCloseTo(expected, 14);
  });
  it('zero depth is no notch', () => {
    expect(notchPowerRatio({ ...n, depthDb: 0, frequencyHz: f0 })).toBe(1);
  });
  it('mutation check: depth read as amplitude (20 log) would give 10^-6 at centre, not 10^-3', () => {
    const p = notchPowerRatio({ ...n, frequencyHz: f0 });
    expect(p / 1e-3).toBeCloseTo(1, 12);
    expect(p / 1e-6).toBeGreaterThan(100);
  });
  it('rejects a negative depth', () => {
    expect(() => notchPowerRatio({ ...n, depthDb: -1, frequencyHz: f0 })).toThrow(RftkDomainError);
  });
});

describe('equivalent noise bandwidth [analytical]', () => {
  it('matches pi/(2n) / sin(pi/(2n)) times W: n=1 -> pi/2, n=2 -> pi/4 / sin(pi/4)', () => {
    expect(butterworthEquivalentNoiseBandwidthHz({ bandwidthHz: 1, order: 1 })).toBeCloseTo(Math.PI / 2, 14);
    expect(butterworthEquivalentNoiseBandwidthHz({ bandwidthHz: 1, order: 2 })).toBeCloseTo(Math.PI / 4 / Math.SQRT1_2, 14);
    // n=3: (pi/6)/sin(30 deg) = pi/3.
    expect(butterworthEquivalentNoiseBandwidthHz({ bandwidthHz: 1, order: 3 })).toBeCloseTo(Math.PI / 3, 14);
  });

  it('equals the numerical area under |H|^2 (independent trapezoid integration of the response formula)', () => {
    for (const order of [1, 2, 4, 6]) {
      // Integrate 1/(1+x^2n) over x in [-L, L], W = 2 (so x = f - f0). Tail beyond L is 2/((2n-1) L^(2n-1)).
      const L = 200;
      const N = 400000;
      const h = (2 * L) / N;
      let s = 0.5 * (1 / (1 + L ** (2 * order))) * 2;
      for (let i = 1; i < N; i++) {
        const x = -L + i * h;
        s += 1 / (1 + Math.abs(x) ** (2 * order));
      }
      s *= h;
      const tail = (2 * L ** (1 - 2 * order)) / (2 * order - 1);
      // Trapezoid error ~ h^2 f'' over a smooth function: well under 1e-6 for h = 1e-3 (the n=6 knee is the sharpest).
      expect(Math.abs(s + tail - butterworthEquivalentNoiseBandwidthHz({ bandwidthHz: 2, order }))).toBeLessThan(
        1e-4 * (order === 1 ? 1 : 1),
      );
    }
  });

  it('tends to W for large n and is monotonically decreasing in n', () => {
    let prev = Number.POSITIVE_INFINITY;
    for (let n = 1; n <= 50; n++) {
      const e = butterworthEquivalentNoiseBandwidthHz({ bandwidthHz: 1, order: n });
      expect(e).toBeLessThan(prev);
      expect(e).toBeGreaterThan(1);
      prev = e;
    }
    expect(prev).toBeLessThan(1.0006);
  });

  it('scales linearly with bandwidth', () => {
    const a = butterworthEquivalentNoiseBandwidthHz({ bandwidthHz: 1e6, order: 4 });
    expect(butterworthEquivalentNoiseBandwidthHz({ bandwidthHz: 36e6, order: 4 }) / a).toBeCloseTo(36, 10);
  });

  it('mutation check: sin(pi/n) (a common slip for sin(pi/2n)) would give 1.5708/... wrong n=2 value', () => {
    const e = butterworthEquivalentNoiseBandwidthHz({ bandwidthHz: 1, order: 2 });
    expect(Math.abs(e - 1.1107207345)).toBeLessThan(1e-9);
    expect(Math.abs(e - Math.PI / 4 / Math.sin(Math.PI / 2))).toBeGreaterThan(0.3);
  });

  it('filtered noise power is k T ENBW G: 290 K, 36 MHz, n=4, -2 dB gain', () => {
    // Hand: k = 1.380649e-23; ENBW = 36e6 * (pi/8)/sin(pi/8) = 36e6 * 1.026172...
    const enbw = (36e6 * (Math.PI / 8)) / Math.sin(Math.PI / 8);
    const g = 10 ** -0.2;
    const expected = 1.380649e-23 * 290 * enbw * g;
    const actual = butterworthFilteredNoisePowerW({ temperatureK: 290, bandwidthHz: 36e6, order: 4, passbandGainLinear: g });
    expect(Math.abs(actual - expected) / expected).toBeLessThan(REL);
  });

  it('rejects invalid input', () => {
    expect(() => butterworthEquivalentNoiseBandwidthHz({ bandwidthHz: 0, order: 2 })).toThrow(RftkDomainError);
    expect(() => butterworthEquivalentNoiseBandwidthHz({ bandwidthHz: 1, order: 0 })).toThrow(RftkDomainError);
    expect(() => butterworthFilteredNoisePowerW({ temperatureK: -1, bandwidthHz: 1, order: 2 })).toThrow(RftkDomainError);
    expect(() => butterworthFilteredNoisePowerW({ temperatureK: 1, bandwidthHz: 1, order: 2, passbandGainLinear: -1 })).toThrow(
      RftkDomainError,
    );
  });
});

describe('prepared responses [analytical: bit-identical to the validated pointwise forms]', () => {
  // The prepared forms are an evaluation strategy, not new math: every sample must equal the pointwise function
  // exactly (Object.is), so the pointwise analytical tests above cover them.
  const filters = [
    { centreHz: 1.2e9, bandwidthHz: 36e6, order: 1 },
    { centreHz: 3.7e9, bandwidthHz: 72e6, order: 4 },
    { centreHz: 11.7e9, bandwidthHz: 2e6, order: 7 },
  ];
  it('Butterworth band-pass matches butterworthBandpassPowerRatio at every swept frequency', () => {
    for (const f of filters) {
      const h = prepareButterworthBandpass(f);
      for (let k = -400; k <= 400; k++) {
        const frequencyHz = f.centreHz + (k / 100) * f.bandwidthHz;
        expect(Object.is(h(frequencyHz), butterworthBandpassPowerRatio({ ...f, frequencyHz }))).toBe(true);
      }
    }
  });
  it('notch matches notchPowerRatio at every swept frequency and depth', () => {
    for (const f of filters) {
      for (const depthDb of [0, 3, 20, 60]) {
        const h = prepareNotch({ ...f, depthDb });
        for (let k = -400; k <= 400; k++) {
          const frequencyHz = f.centreHz + (k / 100) * f.bandwidthHz;
          expect(Object.is(h(frequencyHz), notchPowerRatio({ ...f, depthDb, frequencyHz }))).toBe(true);
        }
      }
    }
  });
  it('validates the filter once at preparation and the frequency on every call', () => {
    expect(() => prepareButterworthBandpass({ centreHz: 1e9, bandwidthHz: 0, order: 2 })).toThrow(RangeError);
    expect(() => prepareButterworthBandpass({ centreHz: 1e9, bandwidthHz: 1e6, order: 1.5 })).toThrow(RangeError);
    expect(() => prepareNotch({ centreHz: 1e9, bandwidthHz: 1e6, order: 2, depthDb: -1 })).toThrow(RangeError);
    const h = prepareButterworthBandpass({ centreHz: 1e9, bandwidthHz: 1e6, order: 2 });
    expect(() => h(Number.NaN)).toThrow(RangeError);
    expect(() => h(Number.POSITIVE_INFINITY)).toThrow(RangeError);
  });
});
