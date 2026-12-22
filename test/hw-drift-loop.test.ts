import { describe, expect, it } from 'vitest';
import { driverGuard, type LoopDeps, parseEnd, runLoop, slotStart } from '../validation/hw/drift-loop-core.js';

const MIN = 60000;
function fake(over: Partial<LoopDeps> & { capOk?: (c: number) => boolean; services?: string[] | null } = {}) {
  let t = 0;
  const sleeps: number[] = [];
  const markers: [string, string][] = [];
  const caps: number[] = [];
  const deps: LoopDeps = {
    now: () => t,
    sleep: async (ms) => {
      sleeps.push(ms);
      t += ms;
    },
    capture: async (c) => {
      caps.push(c);
      t += 5000; // a cycle takes 5 s
      return over.capOk?.(c) === false ? { ok: false, detail: 'usb_open error -12' } : { ok: true };
    },
    analyse: async () => {},
    driverServices: async () => (over.services === undefined ? ['WinUSB'] : over.services),
    log: () => {},
    marker: (k, x) => markers.push([k, x]),
    ...over,
  };
  return { deps, sleeps, markers, caps };
}

describe('drift loop core', () => {
  it('sleeps to each slot and stops at the end time without back-to-back cycles', async () => {
    const f = fake();
    const r = await runLoop(f.deps, { startMs: 0, endMs: 35 * MIN, intervalMs: 10 * MIN, maxOpenFailures: 3 });
    expect(r).toEqual({ status: 'done', cycles: 4 }); // slots 0,10,20,30
    expect(f.sleeps).toEqual([10 * MIN - 5000, 10 * MIN - 5000, 10 * MIN - 5000]);
    expect(f.markers).toHaveLength(1);
    expect(f.markers[0]?.[0]).toBe('DONE');
  });
  it('does not run an extra cycle when the next slot is after the end', async () => {
    const f = fake();
    const r = await runLoop(f.deps, { startMs: 0, endMs: 25 * MIN, intervalMs: 10 * MIN, maxOpenFailures: 3 });
    expect(r.cycles).toBe(3);
    expect(slotStart({ startMs: 0, intervalMs: 10 * MIN }, 3)).toBeGreaterThanOrEqual(25 * MIN);
  });
  it('stops after N consecutive open failures and writes FAILED, not DONE', async () => {
    const f = fake({ capOk: (c) => c < 2 });
    const r = await runLoop(f.deps, { startMs: 0, endMs: 600 * MIN, intervalMs: 10 * MIN, maxOpenFailures: 3 });
    expect(r.status).toBe('failed');
    expect(f.caps).toEqual([1, 2, 3, 4]);
    expect(f.markers.map((m) => m[0])).toEqual(['FAILED']);
    expect(f.markers[0]?.[1]).toContain('3 consecutive');
  });
  it('resets the failure count after a success', async () => {
    const f = fake({ capOk: (c) => c % 3 !== 0 });
    const r = await runLoop(f.deps, { startMs: 0, endMs: 100 * MIN, intervalMs: 10 * MIN, maxOpenFailures: 2 });
    expect(r.status).toBe('done');
  });
  it('stops when the driver is not WinUSB, before capturing', async () => {
    const f = fake({ services: ['RTL2832UUSB'] });
    const r = await runLoop(f.deps, { startMs: 0, endMs: 60 * MIN, intervalMs: 10 * MIN, maxOpenFailures: 3 });
    expect(r.status).toBe('failed');
    expect(f.caps).toEqual([]);
    expect(f.markers[0]?.[1]).toContain('RTL2832UUSB');
  });
  it('driverGuard rules', () => {
    expect(driverGuard(null)).toBeUndefined();
    expect(driverGuard(['WinUSB'])).toBeUndefined();
    expect(driverGuard(['winusb'])).toBeUndefined();
    expect(driverGuard([])).toContain('could not be read');
    expect(driverGuard(['WinUSB', 'usbccgp'])).toContain('usbccgp');
  });
  it('parseEnd picks the next occurrence of HH:MM', () => {
    const now = new Date(2026, 11, 16, 20, 0, 0).getTime();
    expect(parseEnd('07:00', now)).toBe(new Date(2026, 11, 17, 7, 0, 0).getTime());
    expect(parseEnd('23:00', now)).toBe(new Date(2026, 11, 16, 23, 0, 0).getTime());
    expect(() => parseEnd('nonsense', now)).toThrow();
  });
});
