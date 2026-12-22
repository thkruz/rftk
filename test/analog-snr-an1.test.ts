import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import * as rf from '../src';

/**
 * Matrix batch AN1: AM, DSB-SC and SSB demodulator output S/N. Printed values: Couch, Digital and Analog Communication
 * Systems, 8th ed., Student Solutions Manual chapter 7, problem 7-37 (printed p. 130), independent numerical validation:
 * AM at tone index 0.4 gives (S/N)out / (S/N)base = 0.08 / 1.08 = 0.0741, -11.3 dB; DSB-SC gives 1, 0 dB. Equations:
 * Mesiya, Contemporary Communication Systems, chapter 7 slides 3 to 18 (equations on slides 7, 11 and 14). Reference:
 * validation/reference/analog-snr-an1.py (waveform signal power over numerically integrated demodulated noise PSD).
 */
interface Scheme {
  prx: number;
  gamma: number;
  snr: number;
  n0: number;
  w: number;
  carrierAmplitudeV?: number;
  messageMeanSquareV2?: number;
}
interface Case {
  dsb: Scheme;
  ssb: Scheme;
  am: Scheme;
}
const cases = JSON.parse(readFileSync(new URL('../validation/reference/analog-snr-an1-reference.json', import.meta.url), 'utf8')) as Case[];
const rel = (a: number, b: number) => Math.abs(a - b) / Math.abs(b);
const inp = (s: Scheme) => ({ receivedPowerW: s.prx, noiseDensityWPerHz: s.n0, messageBandwidthHz: s.w });

describe('AM, DSB-SC and SSB output S/N (batch AN1)', () => {
  it('analogBasebandSnr equals received power over N0 W', () => {
    for (const c of cases) expect(rel(rf.analogBasebandSnr(inp(c.dsb)), c.dsb.gamma)).toBeLessThan(1e-12);
  });

  it('dsbScOutputSnr and ssbOutputSnr equal the waveform output S/N over the integrated demodulated noise PSD', () => {
    for (const c of cases) {
      expect(rel(rf.dsbScOutputSnr(inp(c.dsb)), c.dsb.snr)).toBeLessThan(1e-9);
      expect(rel(rf.ssbOutputSnr(inp(c.ssb)), c.ssb.snr)).toBeLessThan(1e-9);
      expect(Math.abs(rf.dsbScOutputSnrDb(inp(c.dsb)) - 10 * Math.log10(c.dsb.snr))).toBeLessThan(1e-8);
      expect(Math.abs(rf.ssbOutputSnrDb(inp(c.ssb)) - 10 * Math.log10(c.ssb.snr))).toBeLessThan(1e-8);
    }
  });

  it('amOutputSnr equals the waveform output S/N of coherent AM detection', () => {
    for (const c of cases) {
      const a = { ...inp(c.am), carrierAmplitudeV: c.am.carrierAmplitudeV!, messageMeanSquareV2: c.am.messageMeanSquareV2! };
      expect(rel(rf.amOutputSnr(a), c.am.snr)).toBeLessThan(1e-9);
      expect(Math.abs(rf.amOutputSnrDb(a) - 10 * Math.log10(c.am.snr))).toBeLessThan(1e-8);
    }
  });

  it('reproduces Couch problem 7-37: AM at mu = 0.4 is 0.0741 (-11.3 dB) of the baseband ratio, DSB-SC is 1 (0 dB)', () => {
    const base = { receivedPowerW: 1, noiseDensityWPerHz: 1, messageBandwidthHz: 1 };
    // printed 0.0741: half of the last printed digit
    expect(Math.abs(rf.amToneOutputSnr({ ...base, modulationIndex: 0.4 }) - 0.0741)).toBeLessThanOrEqual(0.00005);
    expect(Math.abs(rf.amOutputSnr({ ...base, carrierAmplitudeV: 1, messageMeanSquareV2: 0.08 }) - 0.0741)).toBeLessThanOrEqual(0.00005);
    // printed -11.3 dB: half of the last printed digit
    expect(Math.abs(rf.amToneOutputSnrDb({ ...base, modulationIndex: 0.4 }) + 11.3)).toBeLessThanOrEqual(0.05);
    expect(rf.dsbScOutputSnrDb(base)).toBe(0);
    expect(rf.ssbOutputSnrDb(base)).toBe(0);
    // exact fraction 2/27
    expect(rel(rf.amToneOutputSnr({ ...base, modulationIndex: 0.4 }), 2 / 27)).toBeLessThan(1e-15);
  });

  it('amToneOutputSnr is a third of the baseband ratio at mu = 1 and the functions reject invalid inputs', () => {
    const base = { receivedPowerW: 2e-12, noiseDensityWPerHz: 4e-21, messageBandwidthHz: 3000 };
    expect(rel(rf.amToneOutputSnr({ ...base, modulationIndex: 1 }), rf.analogBasebandSnr(base) / 3)).toBeLessThan(1e-14);
    expect(() => rf.analogBasebandSnr({ ...base, messageBandwidthHz: 0 })).toThrow();
    expect(() => rf.dsbScOutputSnr({ ...base, noiseDensityWPerHz: -1 })).toThrow();
    expect(() => rf.amToneOutputSnrDb({ ...base, modulationIndex: 0 })).toThrow();
  });
});
