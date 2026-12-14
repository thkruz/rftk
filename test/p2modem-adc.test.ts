import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import * as rf from '../src';

/**
 * Phase 2 modem batch: ADC rows. Expected values come from validation/reference/modem-adc-p2.py (mpmath, derivations in
 * docs/validation/modem-notes.md section 4) and from the Lundberg MIT note "Analog-to-Digital Converter Testing" (2002),
 * Figure 5. Nothing is taken from rftk.
 */
interface Reference {
  sqnr: Array<{ bits: number; sqnrDb: number }>;
  inband: Array<{ carrierLevelDbfs: number; bits: number; symbolRateHz: number; sampleRateHz: number; snrDb: number }>;
  clipping: Array<{ compositeLevelDbfs: number; g: number; sdr: number; log10Sdr: number }>;
  deep: { compositeLevelDbfs: number; log10Sdr: number };
  combine: Array<{ termsDb: number[]; combinedDb: number }>;
  penalty: Array<{ esN0Db: number; distortionDb: number[]; penaltyDb: number }>;
}
const ref = JSON.parse(readFileSync(new URL('../validation/reference/modem-adc-p2-reference.json', import.meta.url), 'utf8')) as Reference;

describe('p2 modem ADC quantisation against Lundberg and mpmath', () => {
  it('ADC full-scale sine SQNR equals the Lundberg Figure 5 printed values for 6, 8, 10, 12, 14 and 16 bits within 0.05 dB', () => {
    const printed: Array<[number, number]> = [
      [6, 37.9],
      [8, 49.9],
      [10, 62.0],
      [12, 74.0],
      [14, 86.0],
      [16, 98.1],
    ];
    for (const [bits, db] of printed) expect(Math.abs(rf.adcFullScaleSineSqnrDb({ bits }) - db), `${bits} bits`).toBeLessThan(0.05);
  });
  it('ADC full-scale sine SQNR equals 20 log10(2^N sqrt(3/2)) from the uniform-noise derivation within 1e-12 dB for N = 1 to 32 (mpmath)', () => {
    for (const r of ref.sqnr)
      expect(Math.abs(rf.adcFullScaleSineSqnrDb({ bits: r.bits }) - r.sqnrDb), `${r.bits} bits`).toBeLessThan(1e-12);
  });
  it('ADC full-scale sine SQNR throws below 1 bit and above 32 bits', () => {
    expect(() => rf.adcFullScaleSineSqnrDb({ bits: 0 })).toThrow();
    expect(() => rf.adcFullScaleSineSqnrDb({ bits: 33 })).toThrow();
  });
  it('ADC in-band quantisation SNR is carrier dBFS + SQNR + 10 log10(fs/2 / Rs) within 1e-12 dB, six converter and carrier cases (mpmath)', () => {
    for (const r of ref.inband) {
      const got = rf.adcQuantizationSnrInBandDb({
        carrierLevelDbfs: r.carrierLevelDbfs,
        bits: r.bits,
        symbolRateHz: r.symbolRateHz,
        sampleRateHz: r.sampleRateHz,
      });
      expect(Math.abs(got - r.snrDb), `${r.bits} bits Rs ${r.symbolRateHz}`).toBeLessThan(1e-12);
    }
  });
  it('ADC in-band quantisation SNR equals the full-band SQNR when Rs = fs/2 and throws when Rs exceeds fs/2', () => {
    const full = rf.adcQuantizationSnrInBandDb({ carrierLevelDbfs: 0, bits: 10, symbolRateHz: 50e6, sampleRateHz: 100e6 });
    expect(Math.abs(full - 61.9669)).toBeLessThan(1e-3);
    expect(() => rf.adcQuantizationSnrInBandDb({ carrierLevelDbfs: 0, bits: 10, symbolRateHz: 50.1e6, sampleRateHz: 100e6 })).toThrow(
      RangeError,
    );
  });
});

describe('p2 modem ADC clipping and SNR combination against mpmath', () => {
  it('ADC clipping SDR equals the mpmath quadrature of the hard-clipped Gaussian within 1e-9 relative, composite level +3 to -25 dBFS (8 levels)', () => {
    for (const r of ref.clipping) {
      const got = rf.adcClippingSdrLinear({ compositeLevelDbfs: r.compositeLevelDbfs });
      expect(Math.abs(got / r.sdr - 1), `${r.compositeLevelDbfs} dBFS`).toBeLessThan(1e-9);
    }
  });
  it('ADC clipping SDR is Infinity at -30 dBFS where the true SDR is 10^439 and the distortion underflows double precision', () => {
    expect(ref.deep.log10Sdr).toBeGreaterThan(300);
    expect(rf.adcClippingSdrLinear({ compositeLevelDbfs: ref.deep.compositeLevelDbfs })).toBe(Number.POSITIVE_INFINITY);
  });
  it('combined SNR of independent terms equals -10 log10(sum 10^(-t/10)) within 1e-12 dB, seven cases (mpmath)', () => {
    for (const r of ref.combine) expect(Math.abs(rf.combineSnrDb(r.termsDb) - r.combinedDb), r.termsDb.join(',')).toBeLessThan(1e-12);
  });
  it('combined SNR ignores infinite terms, returns Infinity when all are infinite, and throws on an empty list', () => {
    expect(rf.combineSnrDb([Number.POSITIVE_INFINITY, 15])).toBeCloseTo(15, 12);
    expect(rf.combineSnrDb([Number.POSITIVE_INFINITY])).toBe(Number.POSITIVE_INFINITY);
    expect(() => rf.combineSnrDb([])).toThrow(RangeError);
  });
  it('Es/N0 penalty equals Es/N0 minus the combined SNR within 1e-12 dB, seven cases (mpmath)', () => {
    for (const r of ref.penalty) {
      const got = rf.esN0PenaltyDb({ esN0Db: r.esN0Db, distortionSnrDb: r.distortionDb });
      expect(Math.abs(got - r.penaltyDb), `${r.esN0Db} dB with ${r.distortionDb.join(',')}`).toBeLessThan(1e-12);
    }
  });
  it('Es/N0 penalty is 3.0103 dB when one distortion term equals the Es/N0', () => {
    expect(Math.abs(rf.esN0PenaltyDb({ esN0Db: 12, distortionSnrDb: [12] }) - 3.010299956639812)).toBeLessThan(1e-12);
  });
});
