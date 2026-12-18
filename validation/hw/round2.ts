/**
 * Round 2 measurement plan (library, offline). The CLI is round2-run.ts, which only prints the plan. The plan, its acceptance
 * criteria and the safety limits are documented in validation/hw/ROUND2.md. The live runner that drove a generator and a receiver
 * was retired; this module sends nothing to any device.
 */
import { checkSafety, inputLevelDbm, type Setting } from './tinysa.js';
import { toneMeta } from './tone-synth.js';

export const FS = 2_048_000;
/** The tone sits this far above the tuned centre, so the RTL DC spike (0 Hz) and the image (-100 kHz) are both clear of it. */
export const TONE_OFFSET_HZ = 100_000;

export interface PlanPoint {
  id: string;
  kind: 'tone' | 'noise';
  toneHz: number;
  centerHz: number;
  levelDbm: number;
  /** Ladder step relative to the top level of this frequency and gain (0 for the top, negative below). */
  stepDb: number;
  tunerGainDb: number;
  seconds: number;
}

export interface PlanConfig {
  freqsMhz: number[];
  /** Frequency that gets the full ladder at every gain; the others get the short ladder at the first gain. */
  fullLadderMhz: number;
  gainsDb: number[];
  /** Generator level of the top ladder step per tuner gain, dBm (puts the tone near -15 dBFS, see ROUND2.md). */
  topLevelDbm: Record<string, number>;
  fullLadderDb: number[];
  shortLadderDb: number[];
  /** Seconds per ladder point, and for the top step of each frequency (the long ppm reference). */
  seconds: number;
  topSeconds: number;
  noiseSeconds: number;
}

export const DEFAULT_PLAN: PlanConfig = {
  freqsMhz: [50, 100, 145, 300],
  fullLadderMhz: 100,
  gainsDb: [20.7, 36.4],
  topLevelDbm: { '20.7': -15, '36.4': -27 },
  fullLadderDb: [0, -1, -2, -3, -4, -5, -10, -15, -20, -25, -30, -35, -40],
  shortLadderDb: [0, -5, -10, -20, -40],
  seconds: 4,
  topSeconds: 10,
  noiseSeconds: 10,
};

export function buildPlan(cfg: PlanConfig = DEFAULT_PLAN): PlanPoint[] {
  const pts: PlanPoint[] = [];
  const pad = (n: number) => String(n).padStart(3, '0');
  for (const [gi, gain] of cfg.gainsDb.entries()) {
    const top = cfg.topLevelDbm[String(gain)];
    if (top === undefined) throw new Error(`no top level for gain ${gain}`);
    for (const mhz of cfg.freqsMhz) {
      const full = mhz === cfg.fullLadderMhz;
      if (!full && gi > 0) continue;
      for (const step of full ? cfg.fullLadderDb : cfg.shortLadderDb) {
        const toneHz = mhz * 1e6;
        pts.push({
          id: `tone-f${mhz}-g${String(gain).replace('.', 'p')}-l${pad(-step)}`,
          kind: 'tone',
          toneHz,
          centerHz: toneHz - TONE_OFFSET_HZ,
          levelDbm: top + step,
          stepDb: step,
          tunerGainDb: gain,
          seconds: step === 0 ? cfg.topSeconds : cfg.seconds,
        });
      }
    }
  }
  for (const gain of cfg.gainsDb)
    pts.push({
      id: `noise-g${String(gain).replace('.', 'p')}`,
      kind: 'noise',
      toneHz: cfg.fullLadderMhz * 1e6,
      centerHz: cfg.fullLadderMhz * 1e6 - TONE_OFFSET_HZ,
      levelDbm: Number.NaN,
      stepDb: 0,
      tunerGainDb: gain,
      seconds: cfg.noiseSeconds,
    });
  return pts;
}

/** One line per point; throws SafetyError for the first unsafe point. */
export function formatPlan(plan: PlanPoint[], attenuationDb: number): string {
  const lines: string[] = [];
  let total = 0;
  for (const p of plan) {
    if (p.kind === 'tone') {
      const s: Setting = { freqHz: p.toneHz, levelDbm: p.levelDbm, attenuationDb, tunerGainDb: p.tunerGainDb };
      checkSafety(s);
      lines.push(
        `${p.id}  tinySA ${p.toneHz} Hz ${p.levelDbm} dBm (${inputLevelDbm(s)} dBm at the RTL input, declared)  safety: pass  rtl_sdr -f ${p.centerHz} -s ${FS} -g ${p.tunerGainDb} -n ${Math.round(p.seconds * FS)}  ${p.seconds} s`,
      );
    } else
      lines.push(
        `${p.id}  tinySA output OFF  rtl_sdr -f ${p.centerHz} -s ${FS} -g ${p.tunerGainDb} -n ${Math.round(p.seconds * FS)}  ${p.seconds} s`,
      );
    total += p.seconds;
  }
  lines.push(`${plan.length} points, ${total} s of recording`);
  return lines.join('\n');
}

/** SigMF metadata of one plan point. Pure: the attenuation is the operator's declared value, recorded as a claim. */
export function pointMeta(p: PlanPoint, attenuationDb: number, datetime?: string): Record<string, unknown> {
  const meta = toneMeta({
    fs: FS,
    centerHz: p.centerHz,
    toneHz: p.toneHz,
    levelDbm: p.kind === 'tone' ? p.levelDbm : Number.NaN,
    attenuationDb,
    gainDb: p.tunerGainDb,
    hw: 'RTL-SDR (R820T) fed by a tinySA signal generator over cable and attenuators',
    description:
      p.kind === 'tone'
        ? `CW ${p.toneHz} Hz, generator ${p.levelDbm} dBm, step ${p.stepDb} dB`
        : 'tinySA output off, input terminated by the attenuators',
    ...(datetime ? { datetime } : {}),
  });
  const g = (meta.global ?? {}) as Record<string, unknown>;
  if (p.kind === 'noise') {
    g['rftk:kind'] = 'noise';
    g['rftk:termination'] = 'tinySA output off, attenuators and cable in line';
    delete g['rftk:tone_hz'];
    delete g['rftk:generator_level_dbm'];
    delete g['rftk:attenuation_db'];
  }
  return meta;
}

/** Options of the retired live runner. They are refused, not ignored, so an old command line cannot look like it did something. */
export const RETIRED_FLAGS = ['--port', '--rtl-sdr', '--out', '--settle-ms'] as const;

export interface PrinterResult {
  code: number;
  stdout: string[];
  stderr: string[];
}

/** The `hw:round2` command: prints the plan and the safety verdict per point. Pure; opens nothing and spawns nothing. */
export function printPlan(argv: string[]): PrinterResult {
  const args = argv.filter((a) => a !== '--');
  const opt = (flag: string): string | undefined => {
    const i = args.indexOf(flag);
    return i >= 0 ? args[i + 1] : undefined;
  };
  const retired = RETIRED_FLAGS.filter((f) => args.includes(f));
  if (retired.length > 0)
    return {
      code: 2,
      stdout: [],
      stderr: [
        `refused: ${retired.join(', ')} belonged to the live runner, which was retired. hw:round2 only prints the plan (see ROUND2.md).`,
      ],
    };
  const att = opt('--attenuation-db');
  if (att === undefined || att.trim() === '' || !Number.isFinite(Number(att)))
    return { code: 2, stdout: [], stderr: ['refused: --attenuation-db <declared total attenuation in line, dB> is required'] };
  const only = opt('--only');
  const plan = buildPlan(DEFAULT_PLAN).filter((p) => !only || p.id.includes(only));
  try {
    return { code: 0, stdout: [formatPlan(plan, Number(att))], stderr: [] };
  } catch (e) {
    return { code: 1, stdout: [], stderr: [(e as Error).message] };
  }
}
