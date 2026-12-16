/**
 * Two-tone intermodulation through a memoryless amplifier curve.
 *
 * Two equal tones at +-1/2 of the spacing give the input envelope x(t) = 2a cos(pi t) over one beat period
 * (t in [0, 2)); the curve maps |x| to an output amplitude and phase with the sign of x carried through. The
 * output's Fourier components at +-1/2 and +-3/2 (in beat units) are the carriers and the third-order
 * products. The integrals use a fixed 512-point midpoint rule, which is spectrally accurate for this smooth,
 * periodic integrand (verified in test/amplifier-intermodulation.test.ts against the cubic closed form).
 */
import { RftkDomainError, requireFinite } from '../core/validate';
import { type AmplifierModel, envelopeResponse } from './models';

const TWO_TONE_SAMPLES = 512;
const dbmToMw = (dbm: number): number => 10 ** (dbm / 10);
const mwToDbm = (mw: number): number => (mw > 0 ? 10 * Math.log10(mw) : Number.NEGATIVE_INFINITY);

export interface TwoToneResult {
  /** Output power of each carrier, dBm */
  perToneOutputDbm: number;
  /** Power of each third-order product, dBm */
  im3Dbm: number;
  /** Carrier to third-order product ratio, dB (positive) */
  carrierToIm3Db: number;
}

/** Two equal tones through the curve at a total (two-tone, sum of both tones) input power, dBm. */
export function twoToneResponse(model: AmplifierModel, totalInputDbm: number): TwoToneResult {
  requireFinite('totalInputDbm', totalInputDbm);
  const a = Math.sqrt(dbmToMw(totalInputDbm) / 2);
  let c1Re = 0;
  let c1Im = 0;
  let c3Re = 0;
  let c3Im = 0;
  const n = TWO_TONE_SAMPLES;
  for (let k = 0; k < n; k++) {
    const t = (2 * (k + 0.5)) / n;
    const x = 2 * a * Math.cos(Math.PI * t);
    const { amplitude, phase } = envelopeResponse(model, Math.abs(x));
    const sign = x >= 0 ? 1 : -1;
    const yRe = sign * amplitude * Math.cos(phase);
    const yIm = sign * amplitude * Math.sin(phase);
    const a1 = Math.PI * t;
    const a3 = 3 * Math.PI * t;
    c1Re += yRe * Math.cos(a1) + yIm * Math.sin(a1);
    c1Im += yIm * Math.cos(a1) - yRe * Math.sin(a1);
    c3Re += yRe * Math.cos(a3) + yIm * Math.sin(a3);
    c3Im += yIm * Math.cos(a3) - yRe * Math.sin(a3);
  }
  const p1 = (c1Re / n) ** 2 + (c1Im / n) ** 2;
  const p3 = (c3Re / n) ** 2 + (c3Im / n) ** 2;
  const perToneOutputDbm = mwToDbm(p1);
  const im3Dbm = mwToDbm(p3);
  return { perToneOutputDbm, im3Dbm, carrierToIm3Db: p3 > 0 ? perToneOutputDbm - im3Dbm : Number.POSITIVE_INFINITY };
}

/** C/IM3 (dB, positive) the curve itself gives for two equal tones at a total input power. */
export function carrierToIm3Db(model: AmplifierModel, totalInputDbm: number): number {
  return twoToneResponse(model, totalInputDbm).carrierToIm3Db;
}

/**
 * C/IM3 (dB) on the third-order intercept line: IM3 products fall 3 dB per dB of carrier, so
 * C/IM3 = 2 (OIP3 - Pout per tone), with both in dBm.
 */
export function carrierToIm3FromOip3Db(params: { perToneOutputDbm: number; oip3Dbm: number }): number {
  requireFinite('perToneOutputDbm', params.perToneOutputDbm);
  requireFinite('oip3Dbm', params.oip3Dbm);
  return 2 * (params.oip3Dbm - params.perToneOutputDbm);
}

/**
 * Input-referred distance, dB, from the P(c dB) compression point to the third-order intercept for a memoryless
 * cubic nonlinearity y = a1 x + a3 x^3 (a3 < 0), IIP3 - IP(c dB) = -10 log10(1 - 10^(-c/20)); 9.636 dB for c = 1.
 * The intercept amplitude satisfies A_IP3^2 = 4 a1 / (3 |a3|) (two equal tones, IM3 = 3/4 |a3| A^3) and the single-tone
 * compression point (1 - 3/4 |a3|/a1 A^2) = 10^(-c/20). Exact for that model only; a device with higher-order terms
 * or saturation departs from it, so this is a rule of thumb for a real amplifier, not a measurement.
 * Derivation: docs/validation/derivations.md#cubic-ip3-compression.
 */
export function cubicIp3AboveCompressionInputDb(compressionDb = 1): number {
  requireFinite('compressionDb', compressionDb);
  if (!(compressionDb > 0)) throw new RftkDomainError(`compressionDb = ${compressionDb} must be > 0`);
  return -10 * Math.log10(1 - 10 ** (-compressionDb / 20));
}

/**
 * Output-referred distance, dB, OIP3 - OP(c dB) of the same cubic model: the input-referred distance plus the
 * compression c (the output at the compression point is c dB below the linear extrapolation); 10.636 dB for c = 1.
 */
export function cubicIp3AboveCompressionOutputDb(compressionDb = 1): number {
  return cubicIp3AboveCompressionInputDb(compressionDb) + compressionDb;
}
