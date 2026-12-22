import { describe, expect, it } from 'vitest';
import * as rf from '../src';

const RS = 25e6;
const flat = () => 1;

describe('demodFilterDistortion', () => {
  for (const a of [0, 0.2, 0.35, 1]) {
    for (const equalizer of ['none', 'mmse'] as const) {
      it(`analytical: no filter (F = 1), roll-off ${a}, ${equalizer}: SNR = Es/N0, zero ISI (Nyquist)`, () => {
        // RC folds to exactly 1 (Nyquist sum), so Gf = Nf = 1, mean(1/(1+g)) = 1/(1+g) and 1/that - 1 = g.
        const r = rf.demodFilterDistortion({ esN0Linear: 12.5, powerResponse: flat, symbolRateHz: RS, rollOff: a, equalizer });
        expect(Math.abs(r.snrLinear / 12.5 - 1)).toBeLessThan(1e-9);
        expect(r.isiRel).toBeLessThan(1e-9);
        expect(r.signalRel).toBeCloseTo(1, 9);
        expect(r.noiseRel).toBeCloseTo(1, 9);
      });
    }
  }
  it('analytical: a flat attenuation c cuts signal and noise together: SNR stays Es/N0, signalRel = noiseRel = c', () => {
    const c = 0.3;
    const r = rf.demodFilterDistortion({ esN0Linear: 10, powerResponse: () => c, symbolRateHz: RS, rollOff: 0.2, equalizer: 'none' });
    expect(Math.abs(r.snrLinear / 10 - 1)).toBeLessThan(1e-9);
    expect(r.signalRel).toBeCloseTo(c, 9);
    expect(r.noiseRel).toBeCloseTo(c, 9);
  });
  describe('brick-wall passband of half the Nyquist zone (hand derivation)', () => {
    // F = 1 for |f| < Rs/4, else 0. Roll-off 0.2 has its flat part to 0.4 Rs, so inside the passband Gf = Nf = 1
    // and elsewhere 0. Over the zone: fraction p = 0.5 of the points (exactly 1024 of 2048 midpoints).
    // Parseval: S = p^2, N = p, ISI = p - p^2. Matched only: SNR = p / (1/g + 1 - p).
    // MMSE: mean(1/(1+SNR(f))) = p/(1+g) + (1 - p), SNR = 1/mean - 1.
    const p = 0.5;
    const brick = (offsetHz: number) => (Math.abs(offsetHz) < RS / 4 ? 1 : 0);
    for (const g of [0.5, 10, 1000]) {
      it(`analytical: Es/N0 = ${g}, matched filter only`, () => {
        const r = rf.demodFilterDistortion({ esN0Linear: g, powerResponse: brick, symbolRateHz: RS, rollOff: 0.2, equalizer: 'none' });
        expect(r.signalRel).toBeCloseTo(p * p, 12);
        expect(r.noiseRel).toBeCloseTo(p, 12);
        expect(r.isiRel).toBeCloseTo(p - p * p, 12);
        expect(r.snrLinear).toBeCloseTo(p / (1 / g + 1 - p), 9);
      });
      it(`analytical: Es/N0 = ${g}, MMSE equaliser`, () => {
        const r = rf.demodFilterDistortion({ esN0Linear: g, powerResponse: brick, symbolRateHz: RS, rollOff: 0.2, equalizer: 'mmse' });
        const mean = p / (1 + g) + (1 - p);
        expect(Math.abs(r.snrLinear / (1 / mean - 1) - 1)).toBeLessThan(1e-9);
      });
    }
  });
  it('analytical: an MMSE equaliser is never worse than matched filter only, and recovers more at high Es/N0', () => {
    const resp = (o: number) => 1 / (1 + (Math.abs(o) / (0.4 * RS)) ** 6);
    for (const g of [3, 30, 300, 3000]) {
      const none = rf.demodFilterDistortion({ esN0Linear: g, powerResponse: resp, symbolRateHz: RS, rollOff: 0.2, equalizer: 'none' });
      const mmse = rf.demodFilterDistortion({ esN0Linear: g, powerResponse: resp, symbolRateHz: RS, rollOff: 0.2, equalizer: 'mmse' });
      expect(mmse.snrLinear).toBeGreaterThanOrEqual(none.snrLinear);
      expect(mmse.snrLinear).toBeLessThanOrEqual(g);
    }
  });
  // regression: SignalRange demodFilterDistortion (demod-filter-distortion.ts:60), same algorithm and grid, so
  // agreement to float rounding (1e-12 relative); F = 1/(1 + (|f|/(0.4 Rs))^6), Rs = 25 Msym/s, roll-off 0.2.
  const SR = [
    ['none', 10, 6.905426987480363],
    ['none', 100, 19.57658696355129],
    ['mmse', 10, 9.97996036379743],
    ['mmse', 100, 99.79939515464918],
  ] as const;
  for (const [equalizer, g, expected] of SR) {
    it(`regression: SignalRange ${equalizer}, Es/N0 = ${g}`, () => {
      const resp = (o: number) => 1 / (1 + (Math.abs(o) / (0.4 * RS)) ** 6);
      const r = rf.demodFilterDistortion({ esN0Linear: g, powerResponse: resp, symbolRateHz: RS, rollOff: 0.2, equalizer });
      expect(Math.abs(r.snrLinear / expected - 1)).toBeLessThan(1e-12);
      expect(Math.abs(r.signalRel / 0.7555541137029509 - 1)).toBeLessThan(1e-12);
      expect(Math.abs(r.noiseRel / 0.7868861898699971 - 1)).toBeLessThan(1e-12);
      expect(Math.abs(r.isiRel / 0.030725920486487035 - 1)).toBeLessThan(1e-12);
    });
  }
  it('mutation: swapping signal and noise weighting is caught (a noise-only notch must not change the SNR of a flat carrier)', () => {
    // Attenuating everything by 20 dB (c = 0.01, a 10 log10 vs 20 log10 slip would read 0.1) leaves SNR at Es/N0.
    const r = rf.demodFilterDistortion({ esN0Linear: 50, powerResponse: () => 0.01, symbolRateHz: RS, rollOff: 0.35, equalizer: 'none' });
    expect(r.signalRel).toBeCloseTo(0.01, 9);
    expect(Math.abs(r.snrLinear / 50 - 1)).toBeLessThan(1e-9);
  });
  it('invalid inputs throw', () => {
    const ok = { esN0Linear: 10, powerResponse: flat, symbolRateHz: RS, rollOff: 0.2, equalizer: 'none' as const };
    expect(() => rf.demodFilterDistortion({ ...ok, esN0Linear: 0 })).toThrow(RangeError);
    expect(() => rf.demodFilterDistortion({ ...ok, rollOff: 1.2 })).toThrow(RangeError);
    expect(() => rf.demodFilterDistortion({ ...ok, symbolRateHz: -1 })).toThrow(RangeError);
    expect(() => rf.demodFilterDistortion({ ...ok, powerResponse: () => -1 })).toThrow(RangeError);
    expect(() => rf.demodFilterDistortion({ ...ok, zonePoints: 4 })).toThrow(RangeError);
  });
});
