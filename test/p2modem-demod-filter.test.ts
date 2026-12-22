import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import * as rf from '../src';

/**
 * Phase 2 modem batch: demodFilterDistortion against an independent time-domain computation
 * (validation/reference/modem-demod-filter-p2.py, NumPy: sampled pulse, ISI as a sum of squared samples, a 201-tap
 * Wiener-Hopf MMSE equaliser). rftk works in the Nyquist-folded frequency domain; nothing here is taken from rftk.
 */
interface Case {
  filter: string;
  rollOff: number;
  esN0Db: number;
  signalRel: number;
  noiseRel: number;
  isiRel: number;
  snrNone: number;
  snrMmse: number;
}
const cases = (
  JSON.parse(readFileSync(new URL('../validation/reference/modem-demod-filter-p2-reference.json', import.meta.url), 'utf8')) as {
    cases: Case[];
  }
).cases;

// Power responses in units of Rs; the same formulas as the Python script.
const FILTERS: Record<string, (f: number) => number> = {
  'butterworth2-0.8': (f) => 1 / (1 + (f / 0.8) ** 4),
  'butterworth4-0.6': (f) => 1 / (1 + (f / 0.6) ** 8),
  'gaussian-0.7': (f) => Math.exp(-((f / 0.7) ** 2)),
  'even-notch-0.3': (f) => 1 - 0.8 * Math.exp(-(((Math.abs(f) - 0.3) / 0.08) ** 2)),
  'offset-gaussian-0.1': (f) => Math.exp(-(((f - 0.1) / 0.6) ** 2)),
  'one-sided-notch-0.3': (f) => 1 - 0.8 * Math.exp(-(((f - 0.3) / 0.08) ** 2)),
};
const RS = 1e6;
const run = (c: Case, equalizer: 'none' | 'mmse') =>
  rf.demodFilterDistortion({
    esN0Linear: 10 ** (c.esN0Db / 10),
    powerResponse: (hz) => (FILTERS[c.filter] as (f: number) => number)(hz / RS),
    symbolRateHz: RS,
    rollOff: c.rollOff,
    equalizer,
  });
const rel = (a: number, b: number): number => Math.abs(a / b - 1);

describe('p2 modem demodulator filter distortion against a time-domain computation', () => {
  it('demodFilterDistortion signal, noise and ISI components equal the sampled-pulse values within 1e-7 relative, six filters, roll-off 0.2, 0.35, 1', () => {
    for (const c of cases) {
      if (c.esN0Db !== 15) continue;
      const r = run(c, 'none');
      expect(rel(r.signalRel, c.signalRel), `${c.filter} a=${c.rollOff} signal`).toBeLessThan(1e-7);
      expect(rel(r.noiseRel, c.noiseRel), `${c.filter} a=${c.rollOff} noise`).toBeLessThan(1e-7);
      expect(rel(r.isiRel, c.isiRel), `${c.filter} a=${c.rollOff} isi`).toBeLessThan(1e-7);
    }
  });
  it('demodFilterDistortion matched-filter-and-sampler SNR equals the time-domain SNR within 1e-7 relative, six filters, roll-off 0.2, 0.35, 1, Es/N0 5, 15, 25 dB', () => {
    for (const c of cases) expect(rel(run(c, 'none').snrLinear, c.snrNone), `${c.filter} a=${c.rollOff} ${c.esN0Db} dB`).toBeLessThan(1e-7);
  });
  it('demodFilterDistortion MMSE equaliser SNR equals the 201-tap Wiener-Hopf solution within 1e-7 relative, six filters, roll-off 0.2, 0.35, 1, Es/N0 5, 15, 25 dB', () => {
    for (const c of cases) expect(rel(run(c, 'mmse').snrLinear, c.snrMmse), `${c.filter} a=${c.rollOff} ${c.esN0Db} dB`).toBeLessThan(1e-7);
  });
  it('demodFilterDistortion with no filter gives SNR = Es/N0 and zero ISI for both equalisers at roll-off 0.2, 0.35, 0.5, 1 (Nyquist pulse)', () => {
    for (const a of [0.2, 0.35, 0.5, 1]) {
      for (const equalizer of ['none', 'mmse'] as const) {
        const r = rf.demodFilterDistortion({ esN0Linear: 31.6227766, powerResponse: () => 1, symbolRateHz: RS, rollOff: a, equalizer });
        expect(rel(r.snrLinear, 31.6227766), `a=${a} ${equalizer}`).toBeLessThan(1e-9);
        expect(r.isiRel).toBeLessThan(1e-12);
      }
    }
  });
  it('demodFilterDistortion with a flat 0.25 attenuation scales signal and noise by 0.25 and keeps SNR = Es/N0', () => {
    const r = rf.demodFilterDistortion({ esN0Linear: 100, powerResponse: () => 0.25, symbolRateHz: RS, rollOff: 0.35, equalizer: 'none' });
    expect(rel(r.signalRel, 0.25)).toBeLessThan(1e-12);
    expect(rel(r.noiseRel, 0.25)).toBeLessThan(1e-12);
    expect(rel(r.snrLinear, 100)).toBeLessThan(1e-12);
  });
  it('demodFilterDistortion rejects a negative power response and a non-positive symbol rate', () => {
    expect(() =>
      rf.demodFilterDistortion({ esN0Linear: 10, powerResponse: () => -1, symbolRateHz: RS, rollOff: 0.35, equalizer: 'none' }),
    ).toThrow(RangeError);
    expect(() =>
      rf.demodFilterDistortion({ esN0Linear: 10, powerResponse: () => 1, symbolRateHz: 0, rollOff: 0.35, equalizer: 'none' }),
    ).toThrow();
  });
});
