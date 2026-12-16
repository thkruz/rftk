/**
 * tinySA (SEESII V0.3.1) control over its USB CDC serial shell, with a safety guard that runs before any command that turns the output on.
 *
 * Command set (tinySA wiki, "USB interface", https://tinysa.org/wiki/pmwiki.php?n=Main.USBInterface, read 2026-12-16):
 *   mode low|high input|output   `mode low output` selects the LOW-port generator (sine, 0.1 to 350 MHz)
 *   freq {frequency}             integer Hz, optional k/M/G suffix; zero span at that frequency (same as `sweep cw`)
 *   level -76..13                dBm, "not all values in the range are available"
 *   output on|off
 *   version                      prints the version text
 * Line terminator, echo and the `ch> ` prompt are not documented on that page; they follow from the ChibiOS shell the firmware uses
 * (commands end with CR, the device echoes the line and ends every reply with the prompt). The link therefore reads until the prompt.
 *
 * The tinySA is not a calibrated reference. Nothing here assumes its level or frequency is accurate.
 */

/** A serial link that speaks lines. Real hardware and the fake port in the tests both implement it. */
export interface SerialLink {
  /** Sends one command line (the implementation appends the terminator). */
  send(line: string): Promise<void>;
  /** Resolves with everything received up to and including `prompt`, or rejects after `timeoutMs`. */
  readUntil(prompt: string, timeoutMs: number): Promise<string>;
  close(): Promise<void>;
}

export const PROMPT = 'ch> ';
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
  /** Total attenuation in line between the tinySA LOW output and the RTL-SDR, dB. Required. */
  attenuationDb: number;
  tunerGainDb: number;
}

/** Throws SafetyError unless the setting keeps the RTL-SDR input at or below -40 dBm (and meets the single-attenuator limits). */
export function checkSafety(s: Setting): void {
  const bad = (m: string): never => {
    throw new SafetyError(`unsafe setting refused: ${m}`);
  };
  for (const [k, v] of Object.entries(s)) if (typeof v !== 'number' || !Number.isFinite(v)) bad(`${k} is not a finite number`);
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

/** Level at the RTL-SDR input, dBm, if the nominal attenuation is true. */
export const inputLevelDbm = (s: Pick<Setting, 'levelDbm' | 'attenuationDb'>): number => s.levelDbm - s.attenuationDb;

export const cmd = {
  version: () => 'version',
  modeLowOutput: () => 'mode low output',
  freq: (hz: number) => {
    if (!Number.isInteger(hz) || hz <= 0) throw new SafetyError(`frequency ${hz} must be a positive integer Hz`);
    return `freq ${hz}`;
  },
  level: (dbm: number) => {
    if (!Number.isFinite(dbm)) throw new SafetyError(`level ${dbm} is not finite`);
    return `level ${dbm}`;
  },
  output: (on: boolean) => `output ${on ? 'on' : 'off'}`,
} as const;

export class TinySa {
  private on = false;
  constructor(
    private readonly link: SerialLink,
    private readonly timeoutMs = 3000,
  ) {}

  /** True while the output may be on (set before `output on` is sent, cleared after `output off` is acknowledged). */
  get outputMayBeOn(): boolean {
    return this.on;
  }

  async command(line: string): Promise<string> {
    await this.link.send(line);
    return this.link.readUntil(PROMPT, this.timeoutMs);
  }

  async version(): Promise<string> {
    return (await this.command(cmd.version()))
      .replace(/^version\r?\n/, '')
      .replace(PROMPT, '')
      .trim();
  }

  /** Sets the generator and turns the output on. The guard runs first; no command is sent when it throws. */
  async apply(s: Setting): Promise<void> {
    checkSafety(s);
    await this.command(cmd.modeLowOutput());
    await this.command(cmd.output(false));
    await this.command(cmd.freq(s.freqHz));
    await this.command(cmd.level(s.levelDbm));
    this.on = true;
    await this.command(cmd.output(true));
  }

  /** Turns the output off. Safe to call at any time and more than once; retries the command once. */
  async off(): Promise<void> {
    try {
      await this.command(cmd.output(false));
    } catch {
      await this.command(cmd.output(false));
    }
    this.on = false;
  }

  async close(): Promise<void> {
    await this.link.close();
  }
}
