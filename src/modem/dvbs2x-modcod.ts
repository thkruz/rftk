/**
 * DVB-S2X quasi-error-free (QEF) Es/N0 thresholds.
 * Source: ETSI EN 302 307-2 V1.4.1 (2024-08), clause 6, Tables 20a, 20b and 20c, column "Ideal Es/N0 [dB] (AWGN Linear
 * Channel)". Criterion: frame error ratio FER = 1e-5, ideal = computer simulation, perfect carrier and synchronisation
 * recovery, no phase noise, LDPC iterations as stated per table (normal 50, medium 75, short 75 for the BPSK modes and 50
 * for the other modes). This is a separate table from the DVB-S2 Table 13 of EN 302 307-1 ({@link dvbS2QefEsN0Db}), which
 * uses packet error ratio PER = 1e-7 and 50 iterations: the two criteria are not interchangeable and no function here
 * converts between them. The ideal figures contain no implementation loss; the caller states it.
 * Only the printed entries exist; there is no interpolation. The informative Csat/(N0 Rs) hard-limiter column and the
 * printed spectral efficiencies are not tabulated here.
 */
/** FECFRAME class of the S2X tables: 20a normal (64 800 bits), 20b medium (30 780 bits), 20c short (16 200 bits). */
export type Dvbs2xFrame = 'normal' | 'medium' | 'short';

/** Error criterion of Tables 20a to 20c: frame error ratio 1e-5 (DVB-S2 Table 13 uses a packet error ratio of 1e-7). */
export const DVB_S2X_QEF_CRITERION: Readonly<{ criterion: 'FER'; errorRatio: number; iterations: Readonly<Record<Dvbs2xFrame, string>> }> =
  {
    criterion: 'FER',
    errorRatio: 1e-5,
    iterations: { normal: '50', medium: '75', short: '75 for the BPSK modes, 50 for the other modes' },
  };

/**
 * ETSI EN 302 307-2 V1.4.1 Tables 20a (normal), 20b (medium) and 20c (short): ideal Es/N0 (dB) at FER = 1e-5, AWGN linear
 * channel, keyed by the canonical MODCOD name as printed (for example 'QPSK 13/45', '16APSK 1/2-L', 'BPSK-S 1/5').
 */
export const DVB_S2X_QEF_ES_N0_DB: Readonly<Record<Dvbs2xFrame, Readonly<Record<string, number>>>> = {
  normal: {
    'QPSK 2/9': -2.85,
    'QPSK 13/45': -2.03,
    'QPSK 9/20': 0.22,
    'QPSK 11/20': 1.45,
    '8APSK 5/9-L': 4.73,
    '8APSK 26/45-L': 5.13,
    '8PSK 23/36': 6.12,
    '8PSK 25/36': 7.02,
    '8PSK 13/18': 7.49,
    '16APSK 1/2-L': 5.97,
    '16APSK 8/15-L': 6.55,
    '16APSK 5/9-L': 6.84,
    '16APSK 26/45': 7.51,
    '16APSK 3/5': 7.8,
    '16APSK 3/5-L': 7.41,
    '16APSK 28/45': 8.1,
    '16APSK 23/36': 8.38,
    '16APSK 2/3-L': 8.43,
    '16APSK 25/36': 9.27,
    '16APSK 13/18': 9.71,
    '16APSK 7/9': 10.65,
    '16APSK 77/90': 11.99,
    '32APSK 2/3-L': 11.1,
    '32APSK 32/45': 11.75,
    '32APSK 11/15': 12.17,
    '32APSK 7/9': 13.05,
    '64APSK 32/45-L': 13.98,
    '64APSK 11/15': 14.81,
    '64APSK 7/9': 15.47,
    '64APSK 4/5': 15.87,
    '64APSK 5/6': 16.55,
    '128APSK 3/4': 17.73,
    '128APSK 7/9': 18.53,
    '256APSK 29/45-L': 16.98,
    '256APSK 2/3-L': 17.24,
    '256APSK 31/45-L': 18.1,
    '256APSK 32/45': 18.59,
    '256APSK 11/15-L': 18.84,
    '256APSK 3/4': 19.57,
  },
  medium: {
    'BPSK 1/5': -6.85,
    'BPSK 11/45': -5.5,
    'BPSK 1/3': -4.0,
  },
  short: {
    'BPSK-S 1/5': -9.9,
    'BPSK-S 11/45': -8.3,
    'BPSK 1/5': -6.1,
    'BPSK 4/15': -4.9,
    'BPSK 1/3': -3.72,
    'QPSK 11/45': -2.5,
    'QPSK 4/15': -2.24,
    'QPSK 14/45': -1.46,
    'QPSK 7/15': 0.6,
    'QPSK 8/15': 1.45,
    'QPSK 32/45': 3.66,
    '8PSK 7/15': 3.83,
    '8PSK 8/15': 4.71,
    '8PSK 26/45': 5.52,
    '8PSK 32/45': 7.54,
    '16APSK 7/15': 5.99,
    '16APSK 8/15': 6.93,
    '16APSK 26/45': 7.66,
    '16APSK 3/5': 8.1,
    '16APSK 32/45': 9.81,
    '32APSK 2/3': 11.41,
    '32APSK 32/45': 12.18,
  },
};

const DVB_S2X_FRAME_BITS: Readonly<Record<Dvbs2xFrame, number>> = { normal: 64800, medium: 30780, short: 16200 };
// Table notes: 20a note 3 (QPSK 2/9: 61 560); 20c notes 1 (BPSK-S: 15 390) and 2 (BPSK 1/5 and 4/15: 14 976).
const DVB_S2X_FRAME_BITS_EXCEPTIONS: Readonly<Record<Dvbs2xFrame, Readonly<Record<string, number>>>> = {
  normal: { 'QPSK 2/9': 61560 },
  medium: {},
  short: { 'BPSK-S 1/5': 15390, 'BPSK-S 11/45': 15390, 'BPSK 1/5': 14976, 'BPSK 4/15': 14976 },
};

function requireFrame(frame: Dvbs2xFrame): void {
  if (!(frame in DVB_S2X_QEF_ES_N0_DB)) {
    throw new RangeError(`unknown DVB-S2X frame "${String(frame)}" (expected 'normal', 'medium' or 'short')`);
  }
}

/**
 * The printed S2X QEF Es/N0 (dB) at FER = 1e-5 for a canonical MODCOD name in the given FECFRAME class; throws a RangeError
 * for a name the table does not list. Not comparable with the DVB-S2 PER = 1e-7 thresholds of {@link dvbS2QefEsN0Db}.
 */
export function dvbS2xQefEsN0Db(params: { frame: Dvbs2xFrame; modcod: string }): number {
  requireFrame(params.frame);
  const v = Object.hasOwn(DVB_S2X_QEF_ES_N0_DB[params.frame], params.modcod)
    ? DVB_S2X_QEF_ES_N0_DB[params.frame][params.modcod]
    : undefined;
  if (v === undefined) {
    throw new RangeError(`ETSI EN 302 307-2 Tables 20a to 20c have no ${params.frame}-frame entry for "${params.modcod}"`);
  }
  return v;
}

/** FECFRAME length n_ldpc (bits) the printed threshold of a S2X MODCOD refers to (table headers and notes 1 to 3). */
export function dvbS2xFecFrameBits(params: { frame: Dvbs2xFrame; modcod: string }): number {
  dvbS2xQefEsN0Db(params);
  return DVB_S2X_FRAME_BITS_EXCEPTIONS[params.frame][params.modcod] ?? DVB_S2X_FRAME_BITS[params.frame];
}
