/**
 * Testable core of the overnight drift loop (no harness, no hardware, no clock imports).
 * The runner (drift-loop.ts) supplies the real capture, analysis, driver query, clock and sleep.
 */

export interface LoopDeps {
  now(): number; // ms epoch
  sleep(ms: number): Promise<void>;
  /** Capture both recordings for one cycle. ok=false means the device could not be used. */
  capture(cycle: number): Promise<{ ok: boolean; detail?: string }>;
  /** Analyse the captures and delete the raw files. May throw; that is logged, not fatal. */
  analyse(cycle: number, iso: string): Promise<void>;
  /** Driver service(s) bound to the dongle; null = not applicable on this OS. */
  driverServices(): Promise<string[] | null>;
  log(line: string): void;
  /** kind 'DONE' is written last on a normal end; 'FAILED' carries the reason. */
  marker(kind: 'DONE' | 'FAILED', text: string): void;
}

export interface LoopOptions {
  startMs: number;
  endMs: number;
  intervalMs: number;
  maxOpenFailures: number;
}

export interface LoopResult {
  status: 'done' | 'failed';
  cycles: number;
  reason?: string;
}

/** Returns a reason when the driver binding is not acceptable, else undefined. */
export function driverGuard(services: string[] | null): string | undefined {
  if (services === null) return undefined;
  if (services.length === 0) return 'driver service for the dongle could not be read (device absent or query failed)';
  const bad = services.filter((s) => s.trim().toLowerCase() !== 'winusb');
  if (bad.length > 0) return `dongle is bound to driver service "${bad.join(', ')}", expected WinUSB`;
  return undefined;
}

/** Start of slot k. */
export function slotStart(o: Pick<LoopOptions, 'startMs' | 'intervalMs'>, k: number): number {
  return o.startMs + k * o.intervalMs;
}

/** Parse "HH:MM" (next occurrence after now, local) or an ISO timestamp into epoch ms. */
export function parseEnd(text: string, nowMs: number): number {
  const m = /^(\d{1,2}):(\d{2})$/.exec(text);
  if (!m) {
    const t = Date.parse(text);
    if (Number.isNaN(t)) throw new Error(`cannot parse end time "${text}"`);
    return t;
  }
  const d = new Date(nowMs);
  d.setHours(Number(m[1]), Number(m[2]), 0, 0);
  if (d.getTime() <= nowMs) d.setDate(d.getDate() + 1);
  return d.getTime();
}

export async function runLoop(deps: LoopDeps, o: LoopOptions): Promise<LoopResult> {
  let cycles = 0;
  let fails = 0;
  const fail = (reason: string): LoopResult => {
    deps.log(`STOP: ${reason}`);
    deps.marker('FAILED', reason);
    return { status: 'failed', cycles, reason };
  };
  for (let k = 0; slotStart(o, k) < o.endMs; k++) {
    const wait = slotStart(o, k) - deps.now();
    if (wait > 0) await deps.sleep(wait);
    cycles++;
    const iso = new Date(deps.now()).toISOString();
    const services = await deps.driverServices();
    deps.log(`cycle ${cycles} ${iso} driver ${services === null ? 'n/a' : services.join(',') || 'unknown'}`);
    const bad = driverGuard(services);
    if (bad) return fail(bad);
    const cap = await deps.capture(cycles);
    if (!cap.ok) {
      fails++;
      deps.log(`cycle ${cycles} capture failed (${fails} in a row)${cap.detail ? `: ${cap.detail}` : ''}`);
      if (fails >= o.maxOpenFailures) return fail(`${fails} consecutive device-open failures${cap.detail ? `; last: ${cap.detail}` : ''}`);
      continue;
    }
    fails = 0;
    try {
      await deps.analyse(cycles, iso);
    } catch (e) {
      deps.log(`cycle ${cycles} analysis failed: ${(e as Error).message}`);
    }
  }
  deps.marker('DONE', `finished ${new Date(deps.now()).toISOString()} cycles ${cycles}`);
  return { status: 'done', cycles };
}
