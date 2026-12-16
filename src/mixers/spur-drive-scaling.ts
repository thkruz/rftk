/**
 * Conditional scaling of a mixer spur level with RF input drive.
 *
 * Marki Microwave MM1A-0622HPSM-2 data sheet, Rev -, p. 8, "Typical Spurious Performance: Down-Conversion": spur
 * suppression "is scaled for different RF power levels by (n-1), where n is the RF spur order". A spur of order n in
 * the RF (the m LO +- n RF product) therefore changes its level relative to the desired IF output by (n - 1) dB for
 * each dB of RF input change; the data sheet's example takes a 2RF x 2LO spur from 75 dBc at -10 dBm to 85 dBc at
 * -20 dBm. The rule is conditional: it holds for the cited device in its small-signal regime, away from compression.
 * Physical basis: the spur amplitude goes as the n-th power of the RF amplitude and the desired product as the first.
 *
 * rftk holds no spur level tables. The reference level (a measured or data sheet value for the mixer in use, at the
 * reference drive) is a caller input; nothing here predicts an absolute spur level from frequency or order.
 */
import { RftkDomainError, requireFinite } from '../core/validate';

/**
 * Spur level relative to the desired IF output (dBc, signed, negative for a suppressed spur) at a new RF input power,
 * from a caller-supplied reference level at a reference RF input power: L = L_ref + (n - 1) (P - P_ref).
 * `rfOrder` is the integer RF harmonic order n >= 1 of the m LO +- n RF spur. Orders n = 0 (LO-only products) are
 * not covered by the printed rule and throw.
 */
export function mixerSpurLevelDbcAtRfDrive(params: {
  referenceSpurLevelDbc: number;
  referenceRfInputDbm: number;
  rfInputDbm: number;
  rfOrder: number;
}): number {
  requireFinite('referenceSpurLevelDbc', params.referenceSpurLevelDbc);
  requireFinite('referenceRfInputDbm', params.referenceRfInputDbm);
  requireFinite('rfInputDbm', params.rfInputDbm);
  if (!Number.isInteger(params.rfOrder) || params.rfOrder < 1) {
    throw new RftkDomainError(`rfOrder = ${params.rfOrder} must be an integer >= 1`);
  }
  return params.referenceSpurLevelDbc + (params.rfOrder - 1) * (params.rfInputDbm - params.referenceRfInputDbm);
}
