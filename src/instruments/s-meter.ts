/**
 * S-meter reading from received power. IARU Region 1 Technical Recommendation R.1 (1981): S9 is a receiver input power of
 * -73 dBm (50 uV across 50 ohm) below 30 MHz and -93 dBm (5 uV across 50 ohm) above 30 MHz, with 6 dB per S unit; readings
 * above S9 are stated in dB over S9.
 */
import { RftkDomainError, requireFinite } from '../core/validate';

/** Receiver input power at S9, dBm, by band: 'hf' is below 30 MHz, 'vhf' is 30 MHz and above. */
const S9_DBM = { hf: -73, vhf: -93 } as const;
/** Power step per S unit, dB. */
const S_UNIT_DB = 6;

/**
 * Converts input power to an S-meter reading. `sUnits` is the continuous S value (S9 = 9, 6 dB per unit), capped at 9;
 * `dbOverS9` is the excess above S9 in dB (0 at or below S9). Below S1 the recommendation defines no scale: the value
 * continues linearly (it can reach 0 and go negative), and a caller that wants a floor applies it.
 */
export function sMeterFromDbm(params: { powerDbm: number; band: 'hf' | 'vhf' }): { sUnits: number; dbOverS9: number } {
  requireFinite('powerDbm', params.powerDbm);
  const s9 = S9_DBM[params.band];
  if (s9 === undefined) throw new RftkDomainError(`band must be 'hf' or 'vhf', got ${String(params.band)}`);
  const delta = params.powerDbm - s9;
  return delta >= 0 ? { sUnits: 9, dbOverS9: delta } : { sUnits: 9 + delta / S_UNIT_DB, dbOverS9: 0 };
}
