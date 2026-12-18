/**
 * Tests added after the scoped Stryker run on hackrf-webusb.ts: each one pins a branch that run showed no test depended on.
 * Fake devices only.
 */
import { describe, expect, it, vi } from 'vitest';
import { assertHackrfReceiveOnlyWrite, defaultBasebandFilterHz, HACKRF_BASEBAND_FILTERS_HZ, HackrfWebusbSource } from '../src/index.js';
import { type Ctl, FakeUsb, sink } from './hackrf-fake.js';

const mk = (u: FakeUsb, o: object = {}) =>
  new HackrfWebusbSource(u, {
    centerFrequencyHz: 145_800_000,
    transferBytes: 512,
    transfersInFlight: 1,
    counterPollMs: 0,
    modePollMs: 1,
    modeTimeoutMs: 60,
    ...o,
  });
const le32 = (a: number, b: number) => {
  const d = new DataView(new ArrayBuffer(8));
  d.setUint32(0, a, true);
  d.setUint32(4, b, true);
  return new Uint8Array(d.buffer);
};
const fails = async (p: Promise<unknown>): Promise<Error> => {
  try {
    await p;
  } catch (e) {
    return e as Error;
  }
  throw new Error('expected a rejection');
};
const g = globalThis as unknown as { __realSetInterval: typeof setInterval; __realClearInterval: typeof clearInterval };
g.__realSetInterval = globalThis.setInterval;
g.__realClearInterval = globalThis.clearInterval;
const wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const reads41 = (u: FakeUsb): number => u.ctl.filter((c) => c.dir === 'in' && c.request === 41).length;
type Priv = {
  out(r: number, v: number, i: number, d?: Uint8Array): Promise<void>;
  inn(r: number, v: number, i: number, l: number): Promise<DataView>;
};

describe('guard fields that no earlier test pinned one by one', () => {
  it('sample rate and frequency: value and index must each be 0, the data 8 bytes', () => {
    for (const [req, data] of [
      [6, le32(10_000_000, 1)],
      [16, le32(145, 800_000)],
    ] as const) {
      expect(() => assertHackrfReceiveOnlyWrite(req, 0, 0, data)).not.toThrow();
      expect(() => assertHackrfReceiveOnlyWrite(req, 1, 0, data)).toThrow(/receive only/u);
      expect(() => assertHackrfReceiveOnlyWrite(req, 0, 1, data)).toThrow(/receive only/u);
      expect(() => assertHackrfReceiveOnlyWrite(req, 0, 0, new Uint8Array(7))).toThrow(/receive only/u);
      expect(() => assertHackrfReceiveOnlyWrite(req, 0, 0)).toThrow(/receive only/u);
    }
  });

  it('out() and inn() apply the guards themselves: a refused request reaches no transfer', async () => {
    const u = new FakeUsb();
    const p = mk(u) as unknown as Priv;
    await expect(p.out(21, 0, 0)).rejects.toThrow(/receive only/u);
    await expect(p.out(1, 2, 0)).rejects.toThrow(/receive only/u);
    await expect(p.inn(21, 0, 0, 1)).rejects.toThrow(/receive only/u);
    await expect(p.inn(19, 0, 3, 1)).rejects.toThrow(/receive only/u);
    expect(u.ctl).toEqual([]);
  });

  it('a stalled control read fails with a SourceFailed error that names the request', async () => {
    const u = new FakeUsb();
    u.onCtl = (c) => (c.dir === 'in' && c.request === 14 ? 'stall' : undefined);
    const e = await fails((mk(u) as unknown as Priv).inn(14, 0, 0, 1));
    expect(e.message).toMatch(/HackRF control request 14 failed/u);
    const u2 = new FakeUsb();
    u2.onCtl = (c) => (c.dir === 'out' && c.request === 23 ? 'stall' : undefined);
    const e2 = await fails((mk(u2) as unknown as Priv).out(23, 0, 0));
    expect(e2.message).toMatch(/HackRF control request 23 failed/u);
  });
});

describe('mode confirmation boundaries', () => {
  it('USB API exactly 1.06 reads the mode (the first version that can report it)', async () => {
    const u = new FakeUsb();
    u.deviceVersionSubminor = 6;
    const s = mk(u);
    await s.start(sink());
    expect(s.safety).toMatchObject({ modeOffOutcome: 'verified', receiveOutcome: 'verified', antennaOption: 'unsupported' });
    expect(reads41(u)).toBeGreaterThanOrEqual(2);
    expect(u.ctl.some((c) => c.request === 48)).toBe(false);
    await s.stop();
  });

  it('USB API 1.08 is the first that gets the option-clear; 1.07 does not', async () => {
    for (const [sub, sent] of [
      [7, false],
      [8, true],
    ] as const) {
      const u = new FakeUsb();
      u.deviceVersionSubminor = sub;
      await mk(u).start(sink());
      expect(
        u.ctl.some((c) => c.request === 48),
        `1.0${sub}`,
      ).toBe(sent);
    }
    const u = new FakeUsb();
    u.deviceVersionMinor = 1; // 1.18 and later also get it
    u.deviceVersionSubminor = 3;
    await mk(u).start(sink());
    expect(u.ctl.some((c) => c.request === 48)).toBe(true);
  });

  it('USB API 1.05 is refused and 1.06 is not: the boundary', async () => {
    const a = new FakeUsb();
    a.deviceVersionSubminor = 5;
    await fails(mk(a).start(sink()));
    expect(a.log.length).toBe(0);
    const b = new FakeUsb();
    b.deviceVersionSubminor = 6;
    await mk(b).start(sink());
    expect(b.log.length).toBeGreaterThan(0);
  });

  it('an unknown USB API version is refused before anything is sent', async () => {
    const u = new FakeUsb();
    u.deviceVersionMajor = undefined;
    const s = mk(u);
    const e = await fails(s.start(sink()));
    expect(e.message).toMatch(/USB API version/u);
    expect(s.safety.usbApiVersion).toBeNull();
    expect(u.log.length).toBe(0);
  });

  it('transmit-start (mode 3) after RECEIVE is refused like transmit-run', async () => {
    const u = new FakeUsb();
    u.rxBecomes = 3;
    const s = mk(u);
    const e = await fails(s.start(sink()));
    expect(e.message).toMatch(/transmit mode/u);
    expect(s.safety).toMatchObject({ receiveOutcome: 'failed' });
  });

  it('an already opened device is not opened again', async () => {
    const u = new FakeUsb();
    u.opened = true;
    const s = mk(u);
    await s.start(sink());
    expect(u.calls).not.toContain('open');
    await s.stop();
  });
});

describe('cancellation and cleanup', () => {
  it('stop at any request cancels before the next write: only OFF and antenna-off follow', async () => {
    for (const at of [1, 23, 6, 7, 16, 17, 19, 20, 48]) {
      const u = new FakeUsb();
      const s = mk(u);
      let stopped: Promise<void> | null = null;
      let mark = -1;
      u.afterCtl = (c) => {
        if (c.request === at && !stopped) {
          mark = u.ctl.length;
          stopped = s.stop();
        }
      };
      await fails(s.start(sink()));
      await stopped;
      const later = u.ctl.slice(mark).filter((c) => c.dir === 'out');
      expect(
        later.every((c) => ((c.request === 1 || c.request === 23) && c.value === 0) || (c.request === 48 && c.value === 0x1b6)),
        `at ${at}: ${JSON.stringify(later.map((c) => [c.request, c.value]))}`,
      ).toBe(true);
    }
  });

  it('stop during the counters probe cancels the start', async () => {
    const u = new FakeUsb();
    const s = mk(u, { counterPollMs: 50 });
    let stopped: Promise<void> | null = null;
    let n = 0;
    u.afterCtl = (c) => {
      if (c.dir === 'in' && c.request === 41 && ++n === 3 && !stopped) stopped = s.stop();
    };
    const e = await fails(s.start(sink()));
    expect(e.message).toMatch(/cancelled/u);
    await stopped;
    expect(u.activeMode).toBe(0);
    expect(u.calls.at(-1)).toBe('release0');
  });

  it('a start that failed leaves the source startable again', async () => {
    const u = new FakeUsb();
    u.m0Stalls = true;
    const s = mk(u);
    await fails(s.start(sink()));
    u.m0Stalls = false;
    await s.start(sink());
    expect(s.safety.receiveOutcome).toBe('verified');
    await s.stop();
  });

  it('stop on a source that never started sends nothing', async () => {
    const u = new FakeUsb();
    const s = mk(u);
    await s.stop();
    expect(u.log).toEqual([]);
  });

  it('stop ends the counter polling', async () => {
    const u = new FakeUsb();
    const s = mk(u, { counterPollMs: 5 });
    await s.start(sink());
    await wait(30);
    await s.stop();
    const n = reads41(u);
    await wait(40);
    expect(reads41(u)).toBe(n);
  });

  it('a read-loop error ends the counter polling', async () => {
    const u = new FakeUsb();
    const k = sink();
    const s = mk(u, { counterPollMs: 5 });
    u.throwOnTransfer = true;
    await s.start(k);
    await s.completed;
    await wait(20);
    const n = reads41(u);
    await wait(40);
    expect(reads41(u)).toBe(n);
  });

  it('counters that the firmware cannot report are not polled', async () => {
    const u = new FakeUsb();
    let probeReads = 0;
    u.onCtl = (c) => (c.request === 41 && ++probeReads >= 3 ? 'stall' : undefined); // the third read is the counters probe
    const s = mk(u, { counterPollMs: 5 });
    await s.start(sink());
    expect(s.continuity.countersSupported).toBe(false);
    const n = reads41(u);
    await wait(40);
    expect(reads41(u)).toBe(n);
    await s.stop();
  });
});

describe('status, options and resources', () => {
  it('USB API is unknown when any one of the three version fields is missing; then nothing is sent', async () => {
    for (const k of ['deviceVersionMajor', 'deviceVersionMinor', 'deviceVersionSubminor'] as const) {
      const u = new FakeUsb();
      u[k] = undefined;
      const s = mk(u);
      expect(s.safety.usbApiVersion, k).toBeNull();
      await fails(s.start(sink()));
      expect(u.log.length, k).toBe(0);
    }
  });

  it('modeObserved names wait and any other mode the firmware reports', async () => {
    for (const [mode, name] of [
      [1, 'wait'],
      [9, 'other'],
    ] as const) {
      const u = new FakeUsb();
      u.activeMode = mode;
      u.stuckMode = mode;
      const s = mk(u);
      await fails(s.start(sink()));
      expect(s.safety.modeObserved).toBe(name);
    }
  });

  it('counterPollMs, modePollMs and modeTimeoutMs must be finite and not negative', () => {
    const u = new FakeUsb();
    for (const k of ['counterPollMs', 'modePollMs', 'modeTimeoutMs']) {
      for (const bad of [-1, Number.NaN, Number.POSITIVE_INFINITY]) expect(() => mk(u, { [k]: bad }), `${k} ${bad}`).toThrow();
      expect(() => mk(u, { [k]: 0 }), k).not.toThrow();
    }
  });

  it('after a read-loop error the source can be started again', async () => {
    const u = new FakeUsb();
    const s = mk(u);
    u.throwOnTransfer = true;
    await s.start(sink());
    await s.completed;
    u.throwOnTransfer = false;
    await s.start(sink());
    expect(s.safety.receiveOutcome).toBe('verified');
    await s.stop();
  });

  it('no counter polling timer is left running after stop, a read-loop error, or when counters are unsupported', async () => {
    const live = new Set<unknown>();
    const si = vi.spyOn(globalThis, 'setInterval').mockImplementation(((f: () => void, ms?: number) => {
      const h = (globalThis as unknown as { __realSetInterval: typeof setInterval }).__realSetInterval(f, ms);
      live.add(h);
      return h;
    }) as typeof setInterval);
    const ci = vi.spyOn(globalThis, 'clearInterval').mockImplementation(((h: never) => {
      live.delete(h);
      (globalThis as unknown as { __realClearInterval: typeof clearInterval }).__realClearInterval(h);
    }) as typeof clearInterval);
    try {
      const a = new FakeUsb();
      const sa = mk(a, { counterPollMs: 5 });
      await sa.start(sink());
      expect(live.size).toBe(1);
      await sa.stop();
      expect(live.size).toBe(0);

      const b = new FakeUsb();
      b.throwOnTransfer = true;
      const sb = mk(b, { counterPollMs: 5 });
      await sb.start(sink());
      await sb.completed;
      expect(live.size).toBe(0);

      const c = new FakeUsb();
      let probeReads = 0;
      c.onCtl = (x) => (x.request === 41 && ++probeReads >= 3 ? 'stall' : undefined);
      const sc = mk(c, { counterPollMs: 5 });
      await sc.start(sink());
      expect(live.size).toBe(0);
      await sc.stop();
    } finally {
      si.mockRestore();
      ci.mockRestore();
    }
  });

  it('completed resolves after stop on a source that never started, and dispose does not close a device it never opened', async () => {
    const u = new FakeUsb();
    const s = mk(u);
    await s.stop();
    await s.completed;
    await s.dispose();
    expect(u.calls).not.toContain('close');
  });
});

describe('settings changed while the source is not running', () => {
  const filterOf = (u: FakeUsb) => {
    const c = u.ctl.find((x) => x.dir === 'out' && x.request === 7);
    return c ? c.index * 65536 + c.value : null;
  };
  it('send nothing to the device before start or after stop, and are used by the next start', async () => {
    const u = new FakeUsb();
    const s = mk(u);
    await s.retune(100_000_000 as never);
    await s.setSampleRate(8_000_000 as never);
    await s.setGain({ lnaGainDb: 8 });
    expect(u.ctl).toEqual([]);
    await s.start(sink());
    const rate = u.ctl.find((x) => x.dir === 'out' && x.request === 6);
    const freq = u.ctl.find((x) => x.dir === 'out' && x.request === 16);
    expect(new DataView(new Uint8Array(rate?.data ?? []).buffer).getUint32(0, true)).toBe(8_000_000);
    expect(new DataView(new Uint8Array(freq?.data ?? []).buffer).getUint32(0, true)).toBe(100);
    expect(u.ctl.find((x) => x.dir === 'in' && x.request === 19)?.index).toBe(8);
    await s.stop();
    const n = u.ctl.length;
    await s.retune(101_000_000 as never);
    await s.setSampleRate(9_000_000 as never);
    await s.setGain({ vgaGainDb: 10 });
    expect(u.ctl.length).toBe(n);
  });

  it('the baseband filter follows the sample rate unless one was chosen', async () => {
    const auto = new FakeUsb();
    const a = mk(auto);
    await a.setSampleRate(8_000_000 as never);
    await a.start(sink());
    expect(filterOf(auto)).toBe(defaultBasebandFilterHz(8_000_000 as never));
    await a.stop();
    const fixed = new FakeUsb();
    const f = HACKRF_BASEBAND_FILTERS_HZ[3] as never;
    const b = mk(fixed, { basebandFilterHz: f });
    await b.setSampleRate(8_000_000 as never);
    await b.start(sink());
    expect(filterOf(fixed)).toBe(f);
    await b.stop();
  });
});
