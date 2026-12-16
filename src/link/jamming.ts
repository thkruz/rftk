/**
 * Jamming-to-signal ratio for a self-screening (self-protection) jammer against a monostatic radar, and the
 * burn-through range. Source: NAWCWD TP 8347, Electronic Warfare and Radar Systems Engineering Handbook, 4th ed.,
 * section 4-7 (J/S, constant power jamming, eq. [5]) and section 4-8 (burn-through range).
 *
 * Powers in dBW (any one power unit works if both powers use the same one: only their difference enters), gains in
 * dBi with every transmission line loss folded into the gain, radar cross section in m^2, range in m. The jammer is
 * saturated (constant output power) and its signal covers the radar receiver bandwidth without bandwidth or duty
 * cycle correction; polarisation mismatch and atmosphere are not included. Frequency does not appear: the one-way
 * (jammer) and two-way (radar echo) free-space losses cancel its dependence (note (1) of section 4-7).
 */
import { requireFinite, requirePositive } from '../core/validate';

const TEN_LOG_4PI = 10 * Math.log10(4 * Math.PI);

/**
 * J/S, dB, at the radar receiver for a jammer carried by the target: 10 log J/S = 10 log Pj + 10 log Gj - 10 log Pt
 * - 10 log Gt - 10 log sigma + 10 log 4 pi + 20 log R (eq. [5]; 10 log 4 pi = 10.99 dB).
 * Equivalent to the difference of the one-way jammer power at the radar (eq. [6]) and the two-way radar echo power (eq. [7]).
 */
export function selfScreeningJammerToSignalDb(params: {
  jammerPowerDbw: number;
  jammerAntennaGainDbi: number;
  radarPowerDbw: number;
  radarAntennaGainDbi: number;
  radarCrossSectionM2: number;
  rangeM: number;
}): number {
  requireFinite('jammerPowerDbw', params.jammerPowerDbw);
  requireFinite('jammerAntennaGainDbi', params.jammerAntennaGainDbi);
  requireFinite('radarPowerDbw', params.radarPowerDbw);
  requireFinite('radarAntennaGainDbi', params.radarAntennaGainDbi);
  requirePositive('radarCrossSectionM2', params.radarCrossSectionM2, 'm^2');
  requirePositive('rangeM', params.rangeM, 'm');
  return (
    params.jammerPowerDbw +
    params.jammerAntennaGainDbi -
    params.radarPowerDbw -
    params.radarAntennaGainDbi -
    10 * Math.log10(params.radarCrossSectionM2) +
    TEN_LOG_4PI +
    20 * Math.log10(params.rangeM)
  );
}

/**
 * Burn-through range, m: the radar-to-target range at which J/S equals the minimum effective J/S `requiredJammerToSignalDb`
 * (section 4-8, R_BT = [Pt Gt sigma (J/S)min / (Pj Gj 4 pi)]^(1/2)). Inside this range the echo exceeds the jamming by
 * enough to be detected. For (J/S)min = 0 dB it is the crossover range J = S.
 */
export function selfScreeningBurnThroughRangeM(params: {
  jammerPowerDbw: number;
  jammerAntennaGainDbi: number;
  radarPowerDbw: number;
  radarAntennaGainDbi: number;
  radarCrossSectionM2: number;
  requiredJammerToSignalDb: number;
}): number {
  // J/S at R = 1 m, then 20 log R = required - J/S(1 m).
  const jsAtOneMetre = selfScreeningJammerToSignalDb({ ...params, rangeM: 1 });
  requireFinite('requiredJammerToSignalDb', params.requiredJammerToSignalDb);
  return 10 ** ((params.requiredJammerToSignalDb - jsAtOneMetre) / 20);
}
