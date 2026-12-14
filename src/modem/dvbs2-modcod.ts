/**
 * DVB-S2 quasi-error-free (QEF) Es/N0 thresholds.
 * Source: ETSI EN 302 307-1 V1.4.1 (2014-11), Table 13 "Es/No performance at Quasi Error Free PER = 10^-7
 * (AWGN channel)", page 36, column "Ideal Es/No (dB) for FECFRAME length = 64 800". The values are unchanged
 * from V1.2.1 (2009-08). Ideal = computer simulation, 50 LDPC iterations, perfect carrier and timing
 * recovery, no phase noise. Short FECFRAMEs need a further 0.2 to 0.3 dB (same page). A real demodulator
 * adds an implementation loss that this table does not contain; the caller states it.
 * Only the printed entries exist: there is no interpolation for code rates the standard does not list.
 */
import { requireFinite, requirePositive } from '../core/validate';

export type Dvbs2Family = 'QPSK' | '8PSK' | '16APSK' | '32APSK';
export type Dvbs2CodeRate = '1/4' | '1/3' | '2/5' | '1/2' | '3/5' | '2/3' | '3/4' | '4/5' | '5/6' | '8/9' | '9/10';

/** Bits per symbol of each constellation family. */
export const DVB_S2_BITS_PER_SYMBOL: Readonly<Record<Dvbs2Family, number>> = {
  QPSK: 2,
  '8PSK': 3,
  '16APSK': 4,
  '32APSK': 5,
};

/** ETSI EN 302 307-1 V1.4.1 Table 13, ideal QEF Es/N0 in dB, normal FECFRAME. */
export const DVB_S2_QEF_ES_N0_DB: Readonly<Record<Dvbs2Family, Readonly<Partial<Record<Dvbs2CodeRate, number>>>>> = {
  QPSK: {
    '1/4': -2.35,
    '1/3': -1.24,
    '2/5': -0.3,
    '1/2': 1.0,
    '3/5': 2.23,
    '2/3': 3.1,
    '3/4': 4.03,
    '4/5': 4.68,
    '5/6': 5.18,
    '8/9': 6.2,
    '9/10': 6.42,
  },
  '8PSK': { '3/5': 5.5, '2/3': 6.62, '3/4': 7.91, '5/6': 9.35, '8/9': 10.69, '9/10': 10.98 },
  '16APSK': { '2/3': 8.97, '3/4': 10.21, '4/5': 11.03, '5/6': 11.61, '8/9': 12.89, '9/10': 13.13 },
  '32APSK': { '3/4': 12.73, '4/5': 13.64, '5/6': 14.28, '8/9': 15.69, '9/10': 16.05 },
};

/** Numeric code rate of a "k/n" label. */
export function codeRateValue(rate: Dvbs2CodeRate): number {
  const [num = Number.NaN, den = Number.NaN] = rate.split('/').map(Number);
  return num / den;
}

/** The printed Table 13 Es/N0 (dB) for a MODCOD; throws if the standard lists no such MODCOD. */
export function dvbS2QefEsN0Db(params: { family: Dvbs2Family; codeRate: Dvbs2CodeRate }): number {
  const row = DVB_S2_QEF_ES_N0_DB[params.family];
  const v = row?.[params.codeRate];
  if (v === undefined) {
    throw new RangeError(`ETSI EN 302 307-1 Table 13 has no entry for ${params.family} ${params.codeRate}`);
  }
  return v;
}

/**
 * Required C/N (dB) in a stated noise bandwidth for a given Es/N0 requirement:
 * C/N = Es/N0 - 10 log10(B_noise / Rs).
 */
export function requiredCnDb(params: { requiredEsN0Db: number; noiseBandwidthHz: number; symbolRateHz: number }): number {
  requireFinite('requiredEsN0Db', params.requiredEsN0Db);
  requirePositive('noiseBandwidthHz', params.noiseBandwidthHz, 'Hz');
  requirePositive('symbolRateHz', params.symbolRateHz, 'Hz');
  return params.requiredEsN0Db - 10 * Math.log10(params.noiseBandwidthHz / params.symbolRateHz);
}
