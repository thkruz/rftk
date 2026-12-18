/**
 * Round 2 runner: drives the tinySA and rtl_sdr through the plan in ROUND2.md.
 *
 *   pnpm hw:round2 -- --attenuation-db 60 --dry-run
 *   pnpm hw:round2 -- --attenuation-db 60 --port <serial device> --rtl-sdr <path to rtl_sdr> --out <dir>
 *
 * --attenuation-db is required (the total attenuation in line, dB); the runner refuses to start without it. --dry-run prints the plan and
 * the level at the RTL input for every point and touches no device. --only <text> selects points whose id contains the text. --settle-ms (default 2000).
 * The tinySA output is turned off at the end, after any error and on SIGINT/SIGTERM.
 */
import { spawn } from 'node:child_process';
import { buildPlan, type Capture, DEFAULT_PLAN, FS, formatPlan, runPlan } from './round2.js';
import { SafetyError, TinySa } from './tinysa.js';
import { openFilePort } from './tinysa-port.js';

const args = process.argv.slice(2).filter((a) => a !== '--');
const opt = (flag: string): string | undefined => {
  const i = args.indexOf(flag);
  return i >= 0 ? args[i + 1] : undefined;
};
const has = (flag: string) => args.includes(flag);

async function main(): Promise<number> {
  const att = opt('--attenuation-db');
  if (att === undefined || !Number.isFinite(Number(att))) {
    console.error('refused: --attenuation-db <total attenuation in line, dB> is required');
    return 2;
  }
  const attenuationDb = Number(att);
  const only = opt('--only');
  const plan = buildPlan(DEFAULT_PLAN).filter((p) => !only || p.id.includes(only));
  try {
    console.log(formatPlan(plan, attenuationDb));
  } catch (e) {
    console.error((e as Error).message);
    return 1;
  }
  if (has('--dry-run')) return 0;
  const port = opt('--port');
  const rtl = opt('--rtl-sdr') ?? process.env.RTL_SDR_BIN;
  const out = opt('--out');
  if (!port || !rtl || !out) {
    console.error('refused: --port, --rtl-sdr (or RTL_SDR_BIN) and --out are required for a live run (use --dry-run to print the plan)');
    return 2;
  }
  const tiny = new TinySa(openFilePort(port));
  const ac = new AbortController();
  const stop = () => ac.abort();
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
  const capture: Capture = ({ centerHz, gainDb, samples, dataPath, signal }) =>
    new Promise((resolve, reject) => {
      const child = spawn(rtl, ['-f', String(centerHz), '-s', String(FS), '-g', String(gainDb), '-n', String(samples), dataPath], {
        stdio: 'inherit',
      });
      const kill = () => child.kill();
      signal.addEventListener('abort', kill);
      child.on('error', reject);
      child.on('exit', (code) => (signal.aborted ? resolve() : code === 0 ? resolve() : reject(new Error(`rtl_sdr exited with ${code}`))));
    });
  try {
    console.log(`tinySA: ${await tiny.version()}`);
    const done = await runPlan({
      plan,
      tinysa: tiny,
      capture,
      attenuationDb,
      outDir: out,
      settleMs: Number(opt('--settle-ms') ?? 2000),
      signal: ac.signal,
      log: console.log,
    });
    console.log(`${done.length} of ${plan.length} points recorded${ac.signal.aborted ? ' (interrupted)' : ''}`);
    return ac.signal.aborted ? 130 : 0;
  } catch (e) {
    console.error(e instanceof SafetyError ? e.message : `failed: ${(e as Error).message}`);
    return 1;
  } finally {
    await tiny.close().catch(() => undefined);
  }
}
process.exit(await main());
