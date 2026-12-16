/**
 * Unattended drift loop: every <interval> minutes until <until>, capture 2 s of an FM station and 2 s
 * at a quiet frequency with rtl_sdr, analyse with drift.ts, delete the raw files.
 *
 *   pnpm hw:drift-loop -- --rtl-sdr <path to rtl_sdr> --until 07:00 --interval 10 --out <dir>
 *
 * rtl_sdr path: --rtl-sdr or env RTL_SDR. Stops with a FAILED marker after --max-open-failures (default 3)
 * consecutive failed captures, or when the Windows driver service for the dongle is not WinUSB (read-only
 * query). Writes DONE last on a normal end. Never writes to the device configuration.
 */
import { spawnSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { analysePair } from './drift.js';
import { type LoopDeps, parseEnd, runLoop } from './drift-loop-core.js';

const args = process.argv.slice(2).filter((a, i) => !(i === 0 && a === '--'));
const opt = (f: string, d?: string) => {
  const i = args.indexOf(f);
  return i < 0 ? d : args[i + 1];
};
const need = (v: string | undefined, what: string): string => {
  if (!v) throw new Error(`missing ${what}`);
  return v;
};

function windowsServices(): string[] | null {
  if (process.platform !== 'win32') return null;
  const ps =
    "Get-PnpDevice -PresentOnly | Where-Object { $_.InstanceId -match '^USB\\\\VID_0BDA&PID_(2832|2838)' } | " +
    'ForEach-Object { (Get-PnpDeviceProperty -InstanceId $_.InstanceId -KeyName DEVPKEY_Device_Service).Data }';
  const r = spawnSync('powershell', ['-NoProfile', '-NonInteractive', '-Command', ps], { encoding: 'utf8', timeout: 30000 });
  if (r.status !== 0) return [];
  return r.stdout
    .split(/\r?\n/)
    .map((s) => s.trim())
    .filter(Boolean);
}

async function main(): Promise<void> {
  const rtl = need(opt('--rtl-sdr', process.env.RTL_SDR), '--rtl-sdr or RTL_SDR');
  const out = need(opt('--out'), '--out <dir>');
  const intervalMs = Number(opt('--interval', '10')) * 60000;
  const startMs = Date.now();
  const endMs = parseEnd(need(opt('--until'), '--until HH:MM'), startMs);
  const maxOpenFailures = Number(opt('--max-open-failures', '3'));
  const fmCentre = Number(opt('--fm-centre', '107650000'));
  const fmChannel = Number(opt('--fm-channel', '107900000'));
  const quietCentre = Number(opt('--quiet-centre', '195000000'));
  const gain = Number(opt('--gain', '20.7'));
  const capTimeoutMs = Number(opt('--capture-timeout', '60')) * 1000;
  mkdirSync(out, { recursive: true });
  for (const m of ['DONE', 'FAILED']) rmSync(join(out, m), { force: true });
  const fm = join(out, 'fm.cu8');
  const quiet = join(out, 'quiet.cu8');
  const logFile = join(out, 'loop.log');
  const log = (l: string) => {
    console.log(l);
    appendFileSync(logFile, `${l}\n`);
  };

  const cap = (centre: number, file: string): string | undefined => {
    rmSync(file, { force: true });
    const r = spawnSync(rtl, ['-f', String(centre), '-s', '2048000', '-g', String(gain), '-n', '4096000', file], {
      encoding: 'utf8',
      timeout: capTimeoutMs,
    });
    if (r.error) return `${r.error.message}`;
    if (r.status !== 0) return `exit ${r.status}: ${(r.stderr ?? '').trim().split('\n').slice(-2).join(' ')}`;
    if (!existsSync(file) || statSync(file).size < 8192000) return 'short or missing capture';
    return undefined;
  };

  const deps: LoopDeps = {
    now: () => Date.now(),
    sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
    capture: async () => {
      const e = cap(fmCentre, fm) ?? cap(quietCentre, quiet);
      return e ? { ok: false, detail: e } : { ok: true };
    },
    analyse: async (_c, iso) => {
      try {
        await analysePair({
          fm,
          quiet,
          fmCentreHz: fmCentre,
          fmChannelHz: fmChannel,
          quietCentreHz: quietCentre,
          gain,
          rate: 2048000,
          time: iso,
          work: join(out, 'work'),
        }).then((rec) => appendFileSync(join(out, 'records.jsonl'), `${JSON.stringify(rec)}\n`));
      } finally {
        rmSync(fm, { force: true });
        rmSync(quiet, { force: true });
      }
    },
    driverServices: async () => windowsServices(),
    log,
    marker: (kind, text) => writeFileSync(join(out, kind), `${text}\n`),
  };
  log(`drift loop start ${new Date(startMs).toISOString()} end ${new Date(endMs).toISOString()} interval ${intervalMs / 60000} min`);
  const res = await runLoop(deps, { startMs, endMs, intervalMs, maxOpenFailures });
  process.exit(res.status === 'done' ? 0 : 1);
}

await main();
