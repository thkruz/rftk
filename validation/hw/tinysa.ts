/**
 * Round-2 planning limits and safety check for a tinySA signal generator feeding an RTL-SDR through attenuators.
 *
 * The live controller (serial link, command builders, `TinySa` class) was retired: nothing in this repository sends a command to a
 * generator. The last version that contained it is commit f7dd0b3 on develop. Any future generator path must read the instrument's
 * state back (mode, frequency, level, output) instead of trusting that a command was accepted; see ROUND2.md section 12.
 *
 * The tinySA is not a calibrated reference. Nothing here assumes its level or frequency is accurate.
 */

export const LIMITS = {
  /** LOW output range of the tinySA: 0.1 to 350 MHz. */
  minFreqHz: 100_000,
  maxFreqHz: 350_000_000,
  /** Highest level the LOW output can produce (about -7 dBm); anything above is refused as a mis-set value. */
  maxLevelDbm: -7,
  /** Lowest level of the `level` command per the wiki. */
  minLevelDbm: -76,
  /** Hard ceiling at the RTL-SDR input, dBm. */
  maxInputDbm: -40,
  /** Settings that assume only one 30 dB attenuator: generator at most this, tuner gain at most this. */
  singleAttenuatorMaxLevelDbm: -10,
  singleAttenuatorMaxGainDb: 20,
  /** Smallest attenuation accepted at all: one 30 dB attenuator. */
  minAttenuationDb: 30,
  /** Dual-attenuator value: every tinySA level is safe at this attenuation (-7 - 60 = -67 dBm < -40 dBm). */
  fullAttenuationDb: 60,
  maxTunerGainDb: 49.6,
} as const;

export class SafetyError extends Error {}

export interface Setting {
  freqHz: number;
  levelDbm: number;
  /** Total attenuation in line between the tinySA LOW output and the RTL-SDR, dB, as declared by the operator. Required. */
  attenuationDb: number;
  tunerGainDb: number;
}

const REQUIRED_KEYS = ['freqHz', 'levelDbm', 'attenuationDb', 'tunerGainDb'] as const;

/**
 * Validates a declared plan. It throws SafetyError unless every required property is present, a finite number and inside its limit,
 * and the declared attenuation keeps the RTL-SDR input at or below -40 dBm (with the single-attenuator limits applied below 60 dB).
 *
 * This is arithmetic on a claim, not evidence of wiring: the attenuation is whatever the operator typed, and nothing here measures
 * the path or reads a device. A pass means the declared plan is self-consistent, never that the hardware is safe.
 */
export function checkSafety(s: Setting): void {
  const bad = (m: string): never => {
    throw new SafetyError(`unsafe setting refused: ${m}`);
  };
  if (typeof s !== 'object' || s === null) bad('setting is not an object');
  for (const k of REQUIRED_KEYS) {
    if (!Object.hasOwn(s, k)) bad(`${k} is missing`);
    const v: unknown = s[k];
    if (typeof v !== 'number' || !Number.isFinite(v)) bad(`${k} is not a finite number`);
  }
  if (s.attenuationDb < LIMITS.minAttenuationDb) bad(`attenuation ${s.attenuationDb} dB is below ${LIMITS.minAttenuationDb} dB`);
  if (s.freqHz < LIMITS.minFreqHz || s.freqHz > LIMITS.maxFreqHz) bad(`frequency ${s.freqHz} Hz is outside the LOW output range`);
  if (!Number.isInteger(s.freqHz)) bad('frequency must be a whole number of Hz');
  if (s.levelDbm > LIMITS.maxLevelDbm) bad(`level ${s.levelDbm} dBm is above the LOW output maximum of ${LIMITS.maxLevelDbm} dBm`);
  if (s.levelDbm < LIMITS.minLevelDbm) bad(`level ${s.levelDbm} dBm is below the level command range`);
  if (s.tunerGainDb < 0 || s.tunerGainDb > LIMITS.maxTunerGainDb)
    bad(`tuner gain ${s.tunerGainDb} dB is outside 0 to ${LIMITS.maxTunerGainDb}`);
  const atInput = s.levelDbm - s.attenuationDb;
  if (atInput > LIMITS.maxInputDbm) bad(`level at the RTL-SDR input would be ${atInput} dBm, above ${LIMITS.maxInputDbm} dBm`);
  if (s.attenuationDb < LIMITS.fullAttenuationDb) {
    if (s.levelDbm > LIMITS.singleAttenuatorMaxLevelDbm)
      bad(`with ${s.attenuationDb} dB attenuation the generator must stay at or below ${LIMITS.singleAttenuatorMaxLevelDbm} dBm`);
    if (s.tunerGainDb > LIMITS.singleAttenuatorMaxGainDb)
      bad(`with ${s.attenuationDb} dB attenuation the tuner gain must stay at or below ${LIMITS.singleAttenuatorMaxGainDb} dB`);
  }
}

/** Level at the RTL-SDR input, dBm, if the declared attenuation is true. */
export const inputLevelDbm = (s: Pick<Setting, 'levelDbm' | 'attenuationDb'>): number => s.levelDbm - s.attenuationDb;
