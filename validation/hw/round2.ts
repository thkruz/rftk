/**
 * Round 2 plan and capture runner (library). The CLI is round2-run.ts; the plan, its acceptance criteria and the safety limits are
 * documented in validation/hw/ROUND2.md. The runner turns the tinySA output off at the end, on any error and on a signal.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { checkSafety, inputLevelDbm, SafetyError, type Setting, type TinySa } from './tinysa.js';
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
        `${p.id}  tinySA ${p.toneHz} Hz ${p.levelDbm} dBm (${inputLevelDbm(s)} dBm at the RTL input)  rtl_sdr -f ${p.centerHz} -s ${FS} -g ${p.tunerGainDb} -n ${Math.round(p.seconds * FS)}  ${p.seconds} s`,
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

/** Records `samples` complex samples to `dataPath` (cu8). Rejects on failure; must stop when `signal` aborts. */
export type Capture = (a: { centerHz: number; gainDb: number; samples: number; dataPath: string; signal: AbortSignal }) => Promise<void>;

export interface RunOptions {
  plan: PlanPoint[];
  tinysa: TinySa;
  capture: Capture;
  attenuationDb: number;
  outDir: string;
  settleMs: number;
  sleep?: (ms: number) => Promise<void>;
  signal?: AbortSignal;
  log?: (s: string) => void;
}

/** Runs the plan. The output is turned off in `finally`, so it is off after success, a failed point and an abort. */
export async function runPlan(o: RunOptions): Promise<string[]> {
  if (!(typeof o.attenuationDb === 'number' && Number.isFinite(o.attenuationDb))) throw new SafetyError('attenuation in line is required');
  // Check every point before touching the device.
  formatPlan(o.plan, o.attenuationDb);
  mkdirSync(o.outDir, { recursive: true });
  const sleep = o.sleep ?? ((ms) => new Promise<void>((r) => setTimeout(r, ms)));
  const ctl = new AbortController();
  o.signal?.addEventListener('abort', () => ctl.abort());
  const written: string[] = [];
  try {
    for (const p of o.plan) {
      if (ctl.signal.aborted) break;
      if (p.kind === 'tone')
        await o.tinysa.apply({ freqHz: p.toneHz, levelDbm: p.levelDbm, attenuationDb: o.attenuationDb, tunerGainDb: p.tunerGainDb });
      else await o.tinysa.off();
      await sleep(o.settleMs);
      const dataPath = `${o.outDir}/${p.id}.sigmf-data`;
      await o.capture({ centerHz: p.centerHz, gainDb: p.tunerGainDb, samples: Math.round(p.seconds * FS), dataPath, signal: ctl.signal });
      const meta = toneMeta({
        fs: FS,
        centerHz: p.centerHz,
        toneHz: p.toneHz,
        levelDbm: p.kind === 'tone' ? p.levelDbm : Number.NaN,
        attenuationDb: o.attenuationDb,
        gainDb: p.tunerGainDb,
        hw: 'RTL-SDR (R820T) fed by a tinySA signal generator over cable and attenuators',
        description:
          p.kind === 'tone'
            ? `CW ${p.toneHz} Hz, generator ${p.levelDbm} dBm, step ${p.stepDb} dB`
            : 'tinySA output off, input terminated by the attenuators',
        datetime: new Date().toISOString(),
      });
      const g = (meta.global ?? {}) as Record<string, unknown>;
      if (p.kind === 'noise') {
        g['rftk:kind'] = 'noise';
        g['rftk:termination'] = 'tinySA output off, attenuators and cable in line';
        delete g['rftk:tone_hz'];
        delete g['rftk:generator_level_dbm'];
        delete g['rftk:attenuation_db'];
      }
      writeFileSync(`${o.outDir}/${p.id}.sigmf-meta`, `${JSON.stringify(meta, null, 2)}\n`);
      written.push(p.id);
      o.log?.(`recorded ${p.id}`);
    }
  } finally {
    await o.tinysa.off();
  }
  return written;
}
