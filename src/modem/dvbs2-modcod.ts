/**
 * DVB-S2 quasi-error-free (QEF) Es/N0 thresholds.
 * Source: ETSI EN 302 307-1 V1.4.1 (2014-11), Table 13 "Es/No performance at Quasi Error Free PER = 10^-7
 * (AWGN channel)", page 36, column "Ideal Es/No (dB) for FECFRAME length = 64 800". The values are unchanged
 * from V1.2.1 (2009-08). Ideal = computer simulation, 50 LDPC iterations, perfect carrier and timing
 * recovery, no phase noise. Short FECFRAMEs need a further 0.2 to 0.3 dB (same page). A real demodulator
 * adds an implementation loss that this table does not contain; the caller states it.
 * Only the printed entries exist: there is no interpolation for code rates the standard does not list.
 */
import { RftkDomainError, requireFinite, requirePositive, requireRange } from '../core/validate';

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

/**
 * ETSI EN 302 307-1 V1.4.1 Table 5a: BCH uncoded block Kbch (bits) per code rate, normal FECFRAME (nldpc = 64 800).
 * A BBFRAME carries Kbch - 80 user bits (80 bits of BBHEADER).
 */
export const DVB_S2_KBCH_NORMAL: Readonly<Record<Dvbs2CodeRate, number>> = {
  '1/4': 16008,
  '1/3': 21408,
  '2/5': 25728,
  '1/2': 32208,
  '3/5': 38688,
  '2/3': 43040,
  '3/4': 48408,
  '4/5': 51648,
  '5/6': 53840,
  '8/9': 57472,
  '9/10': 58192,
};

/**
 * Numeric value of the nominal "k/n" code-rate label (for example '1/2' is 0.5). This is the number printed in the
 * label, NOT the actual LDPC rate k_ldpc/n_ldpc and NOT the combined FEC rate Kbch/n_ldpc. For the normal FECFRAME
 * (EN 302 307-1 V1.4.1 Table 5a) the label equals k_ldpc/64 800; for the short FECFRAME (Table 5b) it differs for
 * 1/4, 1/2, 3/4, 4/5 and 5/6. Use {@link dvbS2LdpcRate} or {@link dvbS2FecRate} for the actual rates.
 */
export function codeRateValue(rate: Dvbs2CodeRate): number {
  const [num = Number.NaN, den = Number.NaN] = rate.split('/').map(Number);
  return num / den;
}

/**
 * The printed Table 13 Es/N0 (dB) for a MODCOD; throws if the standard lists no such MODCOD.
 *
 * `shortFrameAllowanceDb` (optional, dB) is added to the printed value for a short FECFRAME. EN 302 307-1 V1.4.1 clause 6
 * (p. 36) prints a range of 0.2 to 0.3 dB and no per-MODCOD figures, so the input is validated to that printed range
 * [0.2, 0.3] (a RangeError outside it) and rftk holds no default: the choice within the range is the caller's. Omitted,
 * the result is the printed normal-frame value exactly.
 */
export function dvbS2QefEsN0Db(params: { family: Dvbs2Family; codeRate: Dvbs2CodeRate; shortFrameAllowanceDb?: number }): number {
  const row = DVB_S2_QEF_ES_N0_DB[params.family];
  const v = row?.[params.codeRate];
  if (v === undefined) {
    throw new RangeError(`ETSI EN 302 307-1 Table 13 has no entry for ${params.family} ${params.codeRate}`);
  }
  if (params.shortFrameAllowanceDb === undefined) return v;
  requireRange('shortFrameAllowanceDb', params.shortFrameAllowanceDb, 0.2, 0.3, 'dB');
  return v + params.shortFrameAllowanceDb;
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

/**
 * DVB-S2 total (system) spectral efficiency eta_tot, information bits per transmitted symbol, normal FECFRAME.
 * ETSI EN 302 307-1 V1.4.1 clause 5.5, Table 11 and Table 13 note: eta_tot = (Kbch - 80) / PLFRAME symbols, where
 * PLFRAME = 90 (S + 1) symbols without pilots (90-symbol PLHEADER) and 90 (S + 1) + P int((S - 1) / 16) with pilots
 * (P = 36), S = 64 800 / (bits per symbol x 90) slots. Without pilots this reproduces the 28 printed Table 13 values.
 * Table 13 is the Es/N0 reference: Eb/N0 = Es/N0 - 10 log10(eta_tot). Short FECFRAMEs are not covered.
 */
export function dvbS2SpectralEfficiency(params: { family: Dvbs2Family; codeRate: Dvbs2CodeRate; pilots?: boolean }): number {
  dvbS2QefEsN0Db(params); // throws for a MODCOD the standard does not list
  const slots = 64800 / (DVB_S2_BITS_PER_SYMBOL[params.family] * 90);
  const plframe = 90 * (slots + 1) + (params.pilots ? 36 * Math.floor((slots - 1) / 16) : 0);
  return (DVB_S2_KBCH_NORMAL[params.codeRate] - 80) / plframe;
}

/** FECFRAME length: normal (n_ldpc = 64 800 bits) or short (n_ldpc = 16 200 bits). */
export type Dvbs2Frame = 'normal' | 'short';

const DVB_S2_NLDPC: Readonly<Record<Dvbs2Frame, number>> = { normal: 64800, short: 16200 };

/** ETSI EN 302 307-1 V1.4.1 Table 5a (page 22): LDPC uncoded block k_ldpc, normal FECFRAME. */
const KLDPC_NORMAL: Readonly<Record<Dvbs2CodeRate, number>> = {
  '1/4': 16200,
  '1/3': 21600,
  '2/5': 25920,
  '1/2': 32400,
  '3/5': 38880,
  '2/3': 43200,
  '3/4': 48600,
  '4/5': 51840,
  '5/6': 54000,
  '8/9': 57600,
  '9/10': 58320,
};

/** ETSI EN 302 307-1 V1.4.1 Table 5b (page 23): BCH uncoded block Kbch, short FECFRAME. 9/10 is "NA". */
const KBCH_SHORT: Readonly<Partial<Record<Dvbs2CodeRate, number>>> = {
  '1/4': 3072,
  '1/3': 5232,
  '2/5': 6312,
  '1/2': 7032,
  '3/5': 9552,
  '2/3': 10632,
  '3/4': 11712,
  '4/5': 12432,
  '5/6': 13152,
  '8/9': 14232,
};

/** ETSI EN 302 307-1 V1.4.1 Table 5b (page 23): LDPC uncoded block k_ldpc, short FECFRAME. 9/10 is "NA". */
const KLDPC_SHORT: Readonly<Partial<Record<Dvbs2CodeRate, number>>> = {
  '1/4': 3240,
  '1/3': 5400,
  '2/5': 6480,
  '1/2': 7200,
  '3/5': 9720,
  '2/3': 10800,
  '3/4': 11880,
  '4/5': 12600,
  '5/6': 13320,
  '8/9': 14400,
};

function frameParams(frame: Dvbs2Frame, codeRate: Dvbs2CodeRate): { kbch: number; kldpc: number; nldpc: number } {
  const nldpc = DVB_S2_NLDPC[frame];
  if (nldpc === undefined) {
    throw new RangeError(`unknown DVB-S2 FECFRAME "${String(frame)}" (expected 'normal' or 'short')`);
  }
  const kbch = frame === 'normal' ? DVB_S2_KBCH_NORMAL[codeRate] : KBCH_SHORT[codeRate];
  const kldpc = frame === 'normal' ? KLDPC_NORMAL[codeRate] : KLDPC_SHORT[codeRate];
  if (kbch === undefined || kldpc === undefined) {
    throw new RangeError(
      `ETSI EN 302 307-1 Table 5${frame === 'normal' ? 'a' : 'b'} has no ${frame} FECFRAME entry for code rate ${String(codeRate)}`,
    );
  }
  return { kbch, kldpc, nldpc };
}

/**
 * Actual LDPC code rate k_ldpc / n_ldpc of a FECFRAME, from the integers of ETSI EN 302 307-1 V1.4.1 Table 5a (normal,
 * n_ldpc = 64 800) or Table 5b (short, n_ldpc = 16 200; the printed "Effective LDPC Rate" column). Differs from the
 * nominal label {@link codeRateValue} for short 1/4 (1/5), 1/2 (4/9), 3/4 (11/15), 4/5 (7/9) and 5/6 (37/45).
 * Throws a RangeError for a code rate the table does not list (short-frame 9/10 is "NA").
 */
export function dvbS2LdpcRate(params: { frame: Dvbs2Frame; codeRate: Dvbs2CodeRate }): number {
  const { kldpc, nldpc } = frameParams(params.frame, params.codeRate);
  return kldpc / nldpc;
}

/**
 * Combined FEC rate K_bch / n_ldpc: user-plus-BBHEADER bits in the BBFRAME over transmitted FECFRAME bits, so it
 * includes the BCH parity as well as the LDPC redundancy. Table 5a / 5b integers. Throws a RangeError for an unlisted
 * code rate (short-frame 9/10).
 */
export function dvbS2FecRate(params: { frame: Dvbs2Frame; codeRate: Dvbs2CodeRate }): number {
  const { kbch, nldpc } = frameParams(params.frame, params.codeRate);
  return kbch / nldpc;
}

/**
 * Total spectral efficiency (information bits per transmitted symbol) for a normal or short FECFRAME, including the
 * BBHEADER (80 bits), BCH and LDPC redundancy, the PLHEADER (90 symbols, one slot) and, when pilots are on, the pilot
 * blocks. Derivation (EN 302 307-1 V1.4.1 clauses 5.5, 5.5.2, 5.5.3, Table 11): the XFECFRAME of n_ldpc / bits-per-
 * symbol symbols is cut into S = n_ldpc / (bps x 90) slots of 90 symbols; the PLHEADER adds one slot; with pilots a
 * 36-symbol block follows every 16 slots, and none is sent where it would meet the next SOF, hence int((S - 1) / 16)
 * blocks. PLFRAME = 90 (S + 1) + 36 int((S - 1) / 16) [pilots only]; user bits per frame = Kbch - 80;
 * eta_tot = (Kbch - 80) / PLFRAME. For the normal frame this is the same quantity as {@link dvbS2SpectralEfficiency}.
 * Throws a RangeError for a family/code-rate pair that Table 12 does not list and for short-frame 9/10.
 */
export function dvbS2TotalSpectralEfficiency(params: {
  frame: Dvbs2Frame;
  family: Dvbs2Family;
  codeRate: Dvbs2CodeRate;
  pilots?: boolean;
}): number {
  dvbS2QefEsN0Db(params); // the MODCOD must exist in Tables 12/13
  const { kbch, nldpc } = frameParams(params.frame, params.codeRate);
  const slots = nldpc / (DVB_S2_BITS_PER_SYMBOL[params.family] * 90);
  const plframe = 90 * (slots + 1) + (params.pilots ? 36 * Math.floor((slots - 1) / 16) : 0);
  return (kbch - 80) / plframe;
}

/**
 * Physical-layer frame rate, frames per second: symbol rate over the PLFRAME length in symbols. The XFECFRAME of
 * n_ldpc / bits-per-symbol symbols is cut into S = n_ldpc / (bps x 90) slots; PLFRAME = 90 (S + 1) + 36 int((S - 1) / 16)
 * [pilots only] (ETSI EN 302 307-1 V1.4.1 clause 5.5, Table 11), the same length used by
 * {@link dvbS2TotalSpectralEfficiency}. QPSK normal: 32 490 symbols (33 282 with pilots). The rate counts every
 * PLFRAME, so it falls below Rs x bps / n_ldpc by the PLHEADER and pilot share. Throws a RangeError for a non-positive
 * symbol rate, a family other than QPSK, 8PSK, 16APSK and 32APSK (2 to 5 bits per symbol, EN 302 307-1), or an unknown
 * frame length.
 */
export function dvbS2PlFrameRateHz(params: { symbolRateHz: number; family: Dvbs2Family; frame: Dvbs2Frame; pilots: boolean }): number {
  requirePositive('symbolRateHz', params.symbolRateHz, 'Hz');
  const nldpc = DVB_S2_NLDPC[params.frame];
  if (nldpc === undefined) throw new RftkDomainError(`frame must be 'normal' or 'short', got ${String(params.frame)}`);
  if (!Object.hasOwn(DVB_S2_BITS_PER_SYMBOL, params.family)) {
    throw new RftkDomainError(`family must be 'QPSK', '8PSK', '16APSK' or '32APSK', got ${String(params.family)}`);
  }
  const bitsPerSymbol = DVB_S2_BITS_PER_SYMBOL[params.family];
  const slots = nldpc / (bitsPerSymbol * 90);
  if (!Number.isInteger(slots)) {
    throw new RftkDomainError(`${nldpc} bits at ${bitsPerSymbol} bit/symbol is not a whole number of 90-symbol slots`);
  }
  const plframe = 90 * (slots + 1) + (params.pilots ? 36 * Math.floor((slots - 1) / 16) : 0);
  return params.symbolRateHz / plframe;
}
