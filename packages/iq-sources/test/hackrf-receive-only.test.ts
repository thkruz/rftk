/**
 * Receive-only guard for the HackRF source, on fake devices only. Every scenario ends in `audit`, which reads the whole
 * recorded log: no bulk OUT, no request outside an allow-list written here independently of the driver, and the first
 * write after the interface was claimed is mode OFF.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { assertHackrfReceiveOnlyRead, assertHackrfReceiveOnlyWrite, HACKRF_BASEBAND_FILTERS_HZ, HackrfWebusbSource } from '../src/index.js';
import { type Ctl, FakeUsb, sink, tick } from './hackrf-fake.js';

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
const u8 = (...b: number[]) => Uint8Array.from(b);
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
const outs = (u: FakeUsb): Ctl[] => u.ctl.filter((c) => c.dir === 'out');

/** Independent oracle: what a receive-only session may ever send, written without the driver's constants. */
function audit(u: FakeUsb): void {
  expect(u.bulkOutCalls).toBe(0);
  expect(u.log.some((e) => e.t === 'bulk-out')).toBe(false);
  for (const c of outs(u)) {
    expect([1, 6, 7, 16, 17, 23, 48]).toContain(c.request);
    if (c.request === 1) expect([0, 1]).toContain(c.value);
    if (c.request === 17 || c.request === 23) expect(c.value).toBe(0);
    if (c.request === 48) expect(c.value).toBe(0x30);
  }
  for (const c of u.ctl.filter((x) => x.dir === 'in')) {
    expect([14, 15, 19, 20, 41]).toContain(c.request);
    expect(c.request).not.toBe(21);
  }
  // after the claim, the first control write is OFF; none before it
  const claimAt = u.log.findIndex((e) => e.t === 'call' && e.name === 'claim0');
  if (claimAt >= 0) {
    const first = u.log.slice(claimAt).find((e) => e.t === 'ctl' && e.c.dir === 'out');
    if (first && first.t === 'ctl') expect([first.c.request, first.c.value]).toEqual([1, 0]);
  }
  // never a write before the claim
  const before = claimAt >= 0 ? u.log.slice(0, claimAt) : u.log;
  expect(before.some((e) => e.t === 'ctl' && e.c.dir === 'out')).toBe(false);
}
const reprogrammed = (u: FakeUsb) => outs(u).some((c) => [6, 7, 16, 17].includes(c.request) || (c.request === 1 && c.value === 1));

describe('assertHackrfReceiveOnlyWrite', () => {
  const goodRate = le32(2_048_000, 1);
  const goodFreq = le32(145, 800_000);
  const good: Array<[string, number, number, number, Uint8Array | undefined]> = [
    ['mode off', 1, 0, 0, undefined],
    ['mode receive', 1, 1, 0, undefined],
    ['rate', 6, 0, 0, goodRate],
    ['filter 1.75 MHz', 7, 1_750_000 & 0xffff, 1_750_000 >>> 16, undefined],
    ['frequency', 16, 0, 0, goodFreq],
    ['amp off', 17, 0, 0, undefined],
    ['antenna off', 23, 0, 0, undefined],
    ['rx bias option clear', 48, 0x30, 0, undefined],
  ];
  for (const [name, r, v, i, d] of good)
    it(`accepts ${name}`, () => {
      expect(() => assertHackrfReceiveOnlyWrite(r, v, i, d)).not.toThrow();
    });

  it('refuses every request number outside the closed list, with any plausible value', () => {
    const allowed = new Set([1, 6, 7, 16, 17, 23, 48]);
    for (let r = 0; r <= 255; r++) {
      if (allowed.has(r)) continue;
      for (const v of [0, 1, 2, 0x30]) expect(() => assertHackrfReceiveOnlyWrite(r, v, 0, goodRate), `request ${r}`).toThrow();
    }
  });

  it('every field of every allowed request refuses the bad values', () => {
    const bads: unknown[] = [-1, 65536, 65537, 1.5, Number.NaN, Number.POSITIVE_INFINITY, undefined, '1', null, 2 ** 32 + 1];
    for (const [name, r, v, i, d] of good) {
      for (const bad of bads) {
        expect(() => assertHackrfReceiveOnlyWrite(bad as number, v, i, d), `${name} request ${String(bad)}`).toThrow();
        expect(() => assertHackrfReceiveOnlyWrite(r, bad as number, i, d), `${name} value ${String(bad)}`).toThrow();
        expect(() => assertHackrfReceiveOnlyWrite(r, v, bad as number, d), `${name} index ${String(bad)}`).toThrow();
      }
      expect(() => assertHackrfReceiveOnlyWrite(r, v, i, [1] as unknown as Uint8Array)).toThrow();
      expect(() => assertHackrfReceiveOnlyWrite(r, v, i, new ArrayBuffer(8) as unknown as Uint8Array)).toThrow();
    }
  });

  it('mode: only OFF and RECEIVE; transmit, sweep, CPLD update and wrapped values are refused', () => {
    for (const v of [2, 3, 4, 5, 6, 255, 256, 65535, 65536, 65537])
      expect(() => assertHackrfReceiveOnlyWrite(1, v, 0), `mode ${v}`).toThrow();
    expect(() => assertHackrfReceiveOnlyWrite(1, 0, 1)).toThrow();
    expect(() => assertHackrfReceiveOnlyWrite(1, 1, 65535)).toThrow();
    expect(() => assertHackrfReceiveOnlyWrite(1, 1, 0, u8(0))).toThrow();
  });

  it('amp and antenna power: only value 0, index 0, no data', () => {
    for (const r of [17, 23]) {
      expect(() => assertHackrfReceiveOnlyWrite(r, 1, 0)).toThrow();
      expect(() => assertHackrfReceiveOnlyWrite(r, 65536, 0)).toThrow(); // wraps to 0 on the wire
      expect(() => assertHackrfReceiveOnlyWrite(r, 2, 0)).toThrow();
      expect(() => assertHackrfReceiveOnlyWrite(r, 0, 1)).toThrow();
      expect(() => assertHackrfReceiveOnlyWrite(r, 0, 0, u8(0))).toThrow();
      expect(() => assertHackrfReceiveOnlyWrite(r, 0, 0, u8())).not.toThrow(); // empty data is no data
    }
  });

  it('user bias tee option: the one RX-clear value only', () => {
    for (const v of [0, 1, 0x10, 0x20, 0x2f, 0x31, 0x38, 0x70, 0x100, 0x1b6, 0x130, 0xffff])
      expect(() => assertHackrfReceiveOnlyWrite(48, v, 0), `value ${v}`).toThrow();
    expect(() => assertHackrfReceiveOnlyWrite(48, 0x30, 1)).toThrow();
    expect(() => assertHackrfReceiveOnlyWrite(48, 0x30, 0, u8(0))).toThrow();
  });

  it('sample rate: 1..20 MS/s, divider 1, value 0, index 0, exactly 8 bytes', () => {
    const w =
      (r: number, d: number, len = 8, v = 0, i = 0) =>
      () =>
        assertHackrfReceiveOnlyWrite(6, v, i, len === 8 ? le32(r, d) : new Uint8Array(len));
    expect(w(1_000_000, 1)).not.toThrow();
    expect(w(20_000_000, 1)).not.toThrow();
    expect(w(999_999, 1)).toThrow();
    expect(w(20_000_001, 1)).toThrow();
    expect(w(0, 1)).toThrow();
    expect(w(2_048_000, 0)).toThrow();
    expect(w(2_048_000, 2)).toThrow();
    expect(w(2_048_000, 1, 7)).toThrow();
    expect(w(2_048_000, 1, 9)).toThrow();
    expect(w(2_048_000, 1, 0)).toThrow();
    expect(w(2_048_000, 1, 8, 1)).toThrow();
    expect(w(2_048_000, 1, 8, 0, 1)).toThrow();
    expect(() => assertHackrfReceiveOnlyWrite(6, 0, 0)).toThrow();
  });

  it('baseband filter: exactly the 16 widths, in value and index, no data', () => {
    for (const f of HACKRF_BASEBAND_FILTERS_HZ) {
      expect(() => assertHackrfReceiveOnlyWrite(7, f & 0xffff, f >>> 16)).not.toThrow();
      expect(() => assertHackrfReceiveOnlyWrite(7, (f + 1) & 0xffff, (f + 1) >>> 16)).toThrow();
      expect(() => assertHackrfReceiveOnlyWrite(7, f >>> 16, f & 0xffff)).toThrow(); // value and index swapped
    }
    expect(() => assertHackrfReceiveOnlyWrite(7, 0, 0)).toThrow();
    expect(() => assertHackrfReceiveOnlyWrite(7, 0xb3f0, 0x1a, u8(0))).toThrow();
  });

  it('baseband filter: a value outside 0..65535 is refused even when value plus index<<16 names a listed width', () => {
    for (const f of HACKRF_BASEBAND_FILTERS_HZ.filter((x) => x >= 65536)) {
      expect(() => assertHackrfReceiveOnlyWrite(7, (f & 0xffff) + 65536, (f >>> 16) - 1), `high value ${f}`).toThrow();
      expect(() => assertHackrfReceiveOnlyWrite(7, (f & 0xffff) - 65536, (f >>> 16) + 1), `negative value ${f}`).toThrow();
      expect(() => assertHackrfReceiveOnlyWrite(7, f & 0xffff, f >>> 16)).not.toThrow();
      expect(() => assertHackrfReceiveOnlyWrite(7, f, 0), `whole width in value ${f}`).toThrow();
    }
    // 1.5 on one side and a compensating fraction on the other that sums to a listed width exactly
    expect(() => assertHackrfReceiveOnlyWrite(7, 0xb3f0 + 0.5, 26 - 0.5 / 65536)).toThrow();
    expect(() => assertHackrfReceiveOnlyWrite(7, 0xb3f0 + 65536 * 0.5, 26 - 0.5)).toThrow();
  });

  it('data must be a real Uint8Array, not an object that looks like one', () => {
    const fake = { length: 8, buffer: goodRate.buffer, byteOffset: 0 } as unknown as Uint8Array;
    expect(() => assertHackrfReceiveOnlyWrite(6, 0, 0, fake)).toThrow();
    expect(() => assertHackrfReceiveOnlyWrite(6, 0, 0, goodRate)).not.toThrow();
  });

  it('frequency: plain request, 1 MHz to 6 GHz, remainder under 1 MHz, 8 bytes', () => {
    const w =
      (mhz: number, hz: number, len = 8, v = 0, i = 0) =>
      () =>
        assertHackrfReceiveOnlyWrite(16, v, i, len === 8 ? le32(mhz, hz) : new Uint8Array(len));
    expect(w(1, 0)).not.toThrow();
    expect(w(6000, 0)).not.toThrow();
    expect(w(145, 999_999)).not.toThrow();
    expect(w(0, 999_999)).toThrow();
    expect(w(6000, 1)).toThrow();
    expect(w(6001, 0)).toThrow();
    expect(w(145, 1_000_000)).toThrow();
    expect(w(145, 0, 7)).toThrow();
    expect(w(145, 0, 8, 1)).toThrow();
    expect(w(145, 0, 8, 0, 1)).toThrow();
    expect(() => assertHackrfReceiveOnlyWrite(16, 0, 0)).toThrow();
    expect(() => assertHackrfReceiveOnlyWrite(24, 0, 0, new Uint8Array(20))).toThrow(); // the explicit-frequency request
  });
});

describe('assertHackrfReceiveOnlyRead', () => {
  const good: Array<[string, number, number, number, number]> = [
    ['board id', 14, 0, 0, 1],
    ['version', 15, 0, 0, 255],
    ['state', 41, 0, 0, 40],
    ['LNA 0', 19, 0, 0, 1],
    ['LNA 40', 19, 0, 40, 1],
    ['VGA 0', 20, 0, 0, 1],
    ['VGA 62', 20, 0, 62, 1],
  ];
  for (const [n, r, v, i, l] of good)
    it(`accepts ${n}`, () => {
      expect(() => assertHackrfReceiveOnlyRead(r, v, i, l)).not.toThrow();
    });
  it('refuses every other request, including TX VGA gain (21)', () => {
    const ok = new Set([14, 15, 19, 20, 41]);
    for (let r = 0; r <= 255; r++) if (!ok.has(r)) expect(() => assertHackrfReceiveOnlyRead(r, 0, 0, 1), `request ${r}`).toThrow();
    expect(() => assertHackrfReceiveOnlyRead(21, 0, 0, 1)).toThrow();
  });
  it('each field refuses bad values', () => {
    const bads: unknown[] = [-1, 65536, 1.5, Number.NaN, Number.POSITIVE_INFINITY, undefined, '1', null];
    for (const [n, r, v, i, l] of good)
      for (const bad of bads) {
        expect(() => assertHackrfReceiveOnlyRead(bad as number, v, i, l), `${n} request`).toThrow();
        expect(() => assertHackrfReceiveOnlyRead(r, bad as number, i, l), `${n} value`).toThrow();
        expect(() => assertHackrfReceiveOnlyRead(r, v, bad as number, l), `${n} index`).toThrow();
        expect(() => assertHackrfReceiveOnlyRead(r, v, i, bad as number), `${n} length`).toThrow();
      }
  });
  it('gains: ranges and steps, value 0, length 1', () => {
    for (const i of [1, 7, 9, 41, 48, 65535]) expect(() => assertHackrfReceiveOnlyRead(19, 0, i, 1), `lna ${i}`).toThrow();
    for (const i of [1, 63, 64, 65535]) expect(() => assertHackrfReceiveOnlyRead(20, 0, i, 1), `vga ${i}`).toThrow();
    expect(() => assertHackrfReceiveOnlyRead(20, 0, 2, 1)).not.toThrow();
    for (const r of [19, 20]) {
      expect(() => assertHackrfReceiveOnlyRead(r, 1, 0, 1)).toThrow();
      expect(() => assertHackrfReceiveOnlyRead(r, 0, 0, 0)).toThrow();
      expect(() => assertHackrfReceiveOnlyRead(r, 0, 0, 2)).toThrow();
    }
  });
  it('fixed shapes for 14, 15 and 41', () => {
    for (const [r, l] of [
      [14, 1],
      [15, 255],
      [41, 40],
    ] as const) {
      expect(() => assertHackrfReceiveOnlyRead(r, 1, 0, l)).toThrow();
      expect(() => assertHackrfReceiveOnlyRead(r, 0, 1, l)).toThrow();
      expect(() => assertHackrfReceiveOnlyRead(r, 0, 0, l + 1)).toThrow();
      expect(() => assertHackrfReceiveOnlyRead(r, 0, 0, l - 1)).toThrow();
    }
  });
});

describe('the source routes every transfer through the guard', () => {
  const src = readFileSync(new URL('../src/hackrf-webusb.ts', import.meta.url), 'utf8')
    .split('\n')
    .filter((l) => !/^\s*(\/\/|\*|\/\*)/u.test(l))
    .join('\n');
  it('has one controlTransferOut call site, one controlTransferIn call site and no bulk OUT', () => {
    expect(src.match(/\.controlTransferOut\(/gu)?.length).toBe(2); // the two arms of one conditional in out()
    expect(src.match(/\.controlTransferIn\(/gu)?.length).toBe(1);
    expect(src.match(/(?<!control)transferOut/giu)).toBeNull();
    const out = src.slice(src.indexOf('private async out('), src.indexOf('private async inn('));
    expect(out).toContain('assertHackrfReceiveOnlyWrite(request, value, index, data);');
    expect(out.indexOf('assertHackrfReceiveOnlyWrite')).toBeLessThan(out.indexOf('controlTransferOut'));
    const inn = src.slice(src.indexOf('private async inn('), src.indexOf('private async antennaOff'));
    expect(inn.indexOf('assertHackrfReceiveOnlyRead(request, value, index, length);')).toBeGreaterThan(-1);
    expect(inn.indexOf('assertHackrfReceiveOnlyRead')).toBeLessThan(inn.indexOf('controlTransferIn'));
  });
  it('the source class has no public method that takes a request number', () => {
    const proto = Object.getOwnPropertyNames(HackrfWebusbSource.prototype).sort();
    expect(proto).toEqual(
      [
        'applyFilter',
        'applyFrequency',
        'applyGain',
        'applyRate',
        'antennaOff',
        'attach',
        'chk',
        'completed',
        'confirmMode',
        'constructor',
        'continuity',
        'dispose',
        'emit',
        'hardwareNow',
        'info',
        'inn',
        'out',
        'pollCounters',
        'readLoop',
        'readM0',
        'absorb',
        'retune',
        'safety',
        'serial',
        'setGain',
        'setSampleRate',
        'setStatus',
        'shutdownQuietly',
        'start',
        'stop',
        'stopNow',
        'stopPolling',
      ].sort(),
    );
  });
});

describe('attach: state and order', () => {
  it('a normal session: OFF first, antenna off before and after receive, mode read back, status commanded not verified', async () => {
    const u = new FakeUsb();
    const s = mk(u);
    await s.start(sink());
    audit(u);
    const o = outs(u).map((c) => `${c.request}:${c.value}`);
    expect(o).toEqual(['1:0', '23:0', '6:0', `7:${1_750_000 & 0xffff}`, '16:0', '17:0', '48:48', '1:1', '23:0']);
    expect(s.safety).toMatchObject({
      modeOffOutcome: 'verified',
      modeObserved: 'receive',
      receiveOutcome: 'verified',
      antennaPowerOff: 'commanded',
      antennaPowerVerified: false,
      ampOff: 'commanded',
      ampVerified: false,
      rxAntennaOption: 'commanded',
      usbApiVersion: 0x0108,
      serial: '0000abcd',
    });
    expect(s.safety.antennaPowerNote).toMatch(/no read for antenna power/u);
    expect(s.info.hardware).toMatchObject({
      antennaPowerOff: 'commanded',
      antennaPowerVerified: false,
      ampOff: 'commanded',
      ampVerified: false,
      modeObserved: 'receive',
    });
    // the RX write sits between two reads of state, and the OFF read comes before any reprogramming
    const kinds = u.ctl.map((c) => `${c.dir}${c.request}`);
    expect(kinds.indexOf('in41')).toBeLessThan(kinds.indexOf('out6'));
    expect(kinds.lastIndexOf('in41')).toBeGreaterThan(kinds.lastIndexOf('out1'));
    await s.stop();
    audit(u);
    expect(s.safety).toMatchObject({ lastExitOff: 'commanded', lastExitAntennaOff: 'commanded', lastExitRelease: 'released' });
    expect(u.activeMode).toBe(0);
    expect(u.antennaOn).toBe(false);
    expect(u.ampOn).toBe(false);
  });

  it('a radio left transmitting by another program is turned off and confirmed idle before anything is reprogrammed', async () => {
    const u = new FakeUsb();
    u.activeMode = 4;
    u.ampOn = true;
    u.antennaOn = true;
    u.modeLagReads = 3;
    const s = mk(u);
    await s.start(sink());
    audit(u);
    expect(u.ctl.slice(0, 5).map((c) => `${c.dir}${c.request}`)).toEqual(['in14', 'in15', 'out1', 'out23', 'in41']);
    // idle is first reported on the 4th read; nothing is reprogrammed until then
    const firstRate = u.ctl.findIndex((c) => c.request === 6);
    expect(u.ctl.slice(0, firstRate).filter((c) => c.request === 41).length).toBe(4);
    expect(u.ampOn).toBe(false);
    expect(s.safety.modeOffOutcome).toBe('verified');
    await s.stop();
  });

  it('a radio that stays in transmit: start fails, nothing reprogrammed, radio left with OFF requested, status says still-active', async () => {
    const u = new FakeUsb();
    u.activeMode = 4;
    u.stuckMode = 4;
    const s = mk(u);
    const e = await fails(s.start(sink()));
    expect(e.message).toMatch(/did not reach mode 0/u);
    audit(u);
    expect(reprogrammed(u)).toBe(false);
    expect(
      outs(u)
        .filter((c) => c.request === 1)
        .every((c) => c.value === 0),
    ).toBe(true);
    expect(s.safety.modeOffOutcome).toBe('still-active');
    expect(s.safety.modeObserved).toBe('transmit');
    expect(s.safety.lastExitOff).toBe('commanded');
    expect(u.calls.at(-1)).toBe('release0');
  });

  it('the mode cannot be read on firmware that should support it: start refuses and reports unverified', async () => {
    const u = new FakeUsb();
    u.m0Stalls = true;
    const s = mk(u);
    const e = await fails(s.start(sink()));
    expect(e.message).toMatch(/cannot read the radio's mode/u);
    audit(u);
    expect(reprogrammed(u)).toBe(false);
    expect(s.safety.modeOffOutcome).toBe('unverified');
    expect(u.calls.at(-1)).toBe('release0');
  });

  it('firmware too old to report the mode: continues after OFF, status unverified, no bias option request', async () => {
    const u = new FakeUsb();
    u.deviceVersionSubminor = 5;
    u.m0Stalls = true;
    const s = mk(u);
    await s.start(sink());
    audit(u);
    expect(s.safety).toMatchObject({
      modeOffOutcome: 'unverified',
      receiveOutcome: 'unverified',
      modeObserved: 'not-read',
      rxAntennaOption: 'unsupported',
    });
    expect(u.ctl.some((c) => c.request === 41)).toBe(false);
    expect(u.ctl.some((c) => c.request === 48)).toBe(false);
    expect(
      outs(u)
        .slice(0, 2)
        .map((c) => c.request),
    ).toEqual([1, 23]);
    await s.stop();
  });

  it('antenna-enable stalls at attach: start fails before anything is reprogrammed, status failed', async () => {
    const u = new FakeUsb();
    u.onCtl = (c) => (c.request === 23 ? 'stall' : undefined);
    const s = mk(u);
    await fails(s.start(sink()));
    audit(u);
    expect(reprogrammed(u)).toBe(false);
    expect(s.safety.antennaPowerOff).toBe('failed');
    expect(s.safety.lastExitOff).toBe('commanded');
    expect(s.safety.lastExitAntennaOff).toBe('failed');
  });

  it('antenna-enable stalls the second time (after receive): start fails and the radio is turned off', async () => {
    const u = new FakeUsb();
    let seen = 0;
    u.onCtl = (c) => (c.request === 23 && ++seen === 2 ? 'stall' : undefined);
    const s = mk(u);
    await fails(s.start(sink()));
    audit(u);
    expect(s.safety.antennaPowerOff).toBe('failed');
    expect(u.activeMode).toBe(0);
    const lastMode = outs(u)
      .filter((c) => c.request === 1)
      .at(-1);
    expect(lastMode?.value).toBe(0);
    expect(u.calls.at(-1)).toBe('release0');
  });

  it('receive turns the antenna port on through the firmware option: option cleared first on API 1.08, so it is never raised', async () => {
    const u = new FakeUsb();
    u.rxOption = 'set';
    const s = mk(u);
    await s.start(sink());
    audit(u);
    expect(u.rxOption).toBe('clear');
    expect(u.antennaRaised).toBe(0);
    expect(u.antennaOn).toBe(false);
    await s.stop();
  });

  it('on firmware without the option request, the port is raised by receive and switched off right after; status still says only commanded', async () => {
    const u = new FakeUsb();
    u.deviceVersionSubminor = 7;
    u.rxOption = 'set';
    const s = mk(u);
    await s.start(sink());
    audit(u);
    expect(u.antennaRaised).toBe(1); // a brief powered interval cannot be excluded: the fake shows it happened
    expect(u.antennaOn).toBe(false);
    expect(s.safety).toMatchObject({ rxAntennaOption: 'unsupported', antennaPowerOff: 'commanded', antennaPowerVerified: false });
    const o = outs(u).map((c) => `${c.request}:${c.value}`);
    expect(o.at(-1)).toBe('23:0');
    expect(o.at(-2)).toBe('1:1');
    await s.stop();
  });

  it('the option request fails: reported, not fatal, antenna still commanded off after receive', async () => {
    const u = new FakeUsb();
    u.onCtl = (c) => (c.request === 48 ? 'stall' : undefined);
    const s = mk(u);
    await s.start(sink());
    audit(u);
    expect(s.safety.rxAntennaOption).toBe('failed');
    expect(s.safety.antennaPowerOff).toBe('commanded');
    await s.stop();
  });

  it('the radio goes to a transmit mode after RECEIVE: start fails, OFF is the last mode request', async () => {
    const u = new FakeUsb();
    u.rxBecomes = 4;
    const s = mk(u);
    const e = await fails(s.start(sink()));
    expect(e.message).toMatch(/transmit mode/u);
    audit(u);
    expect(s.safety.receiveOutcome).toBe('failed');
    expect(
      outs(u)
        .filter((c) => c.request === 1)
        .at(-1)?.value,
    ).toBe(0);
    expect(u.activeMode).toBe(0);
  });

  it('the radio never reaches receive: start fails after the timeout and turns it off', async () => {
    const u = new FakeUsb();
    u.rxBecomes = 0;
    const s = mk(u);
    await fails(s.start(sink()));
    audit(u);
    expect(s.safety.receiveOutcome).toBe('failed');
    expect(
      outs(u)
        .filter((c) => c.request === 1)
        .at(-1)?.value,
    ).toBe(0);
  });

  it('a mode that arrives late is waited for', async () => {
    const u = new FakeUsb();
    u.modeLagReads = 5;
    const s = mk(u, { modeTimeoutMs: 500 });
    await s.start(sink());
    expect(s.safety).toMatchObject({ modeOffOutcome: 'verified', receiveOutcome: 'verified' });
    await s.stop();
  });

  it('an error at any single step leaves the log clean and the radio off', async () => {
    const probe = new FakeUsb();
    const ps = mk(probe);
    await ps.start(sink());
    const total = probe.ctl.length; // transfers made by start alone; shutdown failures are tested below
    await ps.stop();
    expect(total).toBeGreaterThan(12);
    for (let n = 0; n < total; n++) {
      for (const how of ['throw', 'stall'] as const) {
        const u = new FakeUsb();
        let hit = false;
        u.onCtl = (_c, i) => {
          if (i === n && !hit) {
            hit = true;
            return how;
          }
          return undefined;
        };
        const s = mk(u);
        let ok = true;
        try {
          await s.start(sink());
        } catch {
          ok = false;
        }
        audit(u);
        if (ok) {
          await s.stop(); // a failure confined to the optional option request or to shutdown
        }
        expect(u.activeMode, `step ${n} ${how}`).toBe(0);
        expect(u.antennaOn, `step ${n} ${how}`).toBe(false);
        expect(u.calls.at(-1), `step ${n} ${how}`).toBe('release0');
      }
    }
  });

  it('an error opening, selecting or claiming sends nothing and keeps the interface unclaimed', async () => {
    for (const name of ['open', 'select1', 'claim0']) {
      const u = new FakeUsb();
      u.failCall = (n) => n === name;
      const s = mk(u);
      await fails(s.start(sink()));
      audit(u);
      expect(u.ctl.length).toBe(0);
      expect(u.calls.includes('release0')).toBe(false);
    }
  });

  it('configuration 1 already selected is kept; another configuration is replaced', async () => {
    const a = new FakeUsb();
    a.configuration = { configurationValue: 1 };
    await mk(a).start(sink());
    expect(a.calls.includes('select1')).toBe(false);
    const b = new FakeUsb();
    b.configuration = { configurationValue: 2 };
    await mk(b).start(sink());
    expect(b.calls.includes('select1')).toBe(true);
  });
});

describe('board and device identity', () => {
  for (const id of [0, 1, 3, 5, 6, 0xfe, 0xff]) {
    it(`refuses board id ${id} and reprograms nothing`, async () => {
      const u = new FakeUsb();
      u.boardId = id;
      const s = mk(u);
      const e = await fails(s.start(sink()));
      expect(e.message).toMatch(/not a HackRF One/u);
      audit(u);
      expect(reprogrammed(u)).toBe(false);
      expect(outs(u).every((c) => c.request === 1 || c.request === 23)).toBe(true);
      expect(u.calls.at(-1)).toBe('release0');
    });
  }
  for (const [id, name] of [
    [2, 'HackRF One (r1-r4)'],
    [4, 'HackRF One'],
  ] as const) {
    it(`accepts board id ${id}`, async () => {
      const u = new FakeUsb();
      u.boardId = id;
      const s = mk(u);
      await s.start(sink());
      expect(s.info.hardware).toMatchObject({ board: name });
      await s.stop();
    });
  }
  it('a required serial that does not match is refused before the device is even opened', async () => {
    const u = new FakeUsb();
    const s = mk(u, { requiredSerial: 'other' });
    const e = await fails(s.start(sink()));
    expect(e.message).toMatch(/serial/u);
    expect(u.log.length).toBe(0);
    expect(s.serial).toBe('0000abcd');
  });
  it('a device with no serial cannot satisfy a required serial', async () => {
    const u = new FakeUsb();
    u.serialNumber = undefined;
    const s = mk(u, { requiredSerial: '0000abcd' });
    await fails(s.start(sink()));
    expect(u.log.length).toBe(0);
  });
  it('a matching required serial starts', async () => {
    const u = new FakeUsb();
    const s = mk(u, { requiredSerial: '0000abcd' });
    await s.start(sink());
    await s.stop();
  });
});

describe('exits', () => {
  it('a read-loop error turns the radio off and releases the interface before the sink hears of it', async () => {
    const u = new FakeUsb();
    const k = sink();
    const s = mk(u);
    u.throwOnTransfer = true;
    let calledAtFail: string[] = [];
    k.fail = (e) => {
      k.error = e;
      calledAtFail = [...u.calls];
    };
    await s.start(k);
    await s.completed;
    audit(u);
    expect(k.error).not.toBeNull();
    expect(calledAtFail.at(-1)).toBe('release0');
    expect(
      outs(u)
        .filter((c) => c.request === 1)
        .at(-1)?.value,
    ).toBe(0);
    expect(u.activeMode).toBe(0);
    expect(u.antennaOn).toBe(false);
    expect(s.safety).toMatchObject({ lastExitOff: 'commanded', lastExitRelease: 'released' });
    await s.stop();
    expect(outs(u).filter((c) => c.request === 1).length).toBe(3); // OFF, RECEIVE, one OFF: stop sends nothing more
    await s.dispose();
  });

  it('a read-loop error when the OFF is refused is reported as failed', async () => {
    const u = new FakeUsb();
    const s = mk(u);
    const k = sink();
    await s.start(k);
    u.onCtl = (c) => (c.request === 1 ? 'throw' : undefined);
    u.throwOnTransfer = true;
    u.feed({ status: 'ok', bytes: 0 });
    await s.completed;
    await tick();
    expect(s.safety).toMatchObject({ lastExitOff: 'failed', lastExitRelease: 'released' });
  });

  it('stop reports a failed OFF and a failed release', async () => {
    const u = new FakeUsb();
    const s = mk(u);
    await s.start(sink());
    u.onCtl = (c) => (c.request === 1 || c.request === 23 ? 'stall' : undefined);
    u.failCall = (n) => n === 'release0';
    await s.stop();
    expect(s.safety).toMatchObject({ lastExitOff: 'failed', lastExitAntennaOff: 'failed', lastExitRelease: 'failed' });
  });

  it('stop sends OFF then antenna off then releases', async () => {
    const u = new FakeUsb();
    const s = mk(u);
    await s.start(sink());
    const n = u.log.length;
    await s.stop();
    const tailLog = u.log.slice(n).map((e) => (e.t === 'ctl' ? `${e.c.request}:${e.c.value}` : e.t === 'call' ? e.name : e.t));
    expect(tailLog.filter((x) => !x.startsWith('41') && x !== 'xfer')).toEqual(['1:0', '23:0', 'release0']);
  });

  it('a device that vanishes mid-start fails the start and reports the failed OFF', async () => {
    const u = new FakeUsb();
    u.afterCtl = (c) => {
      if (c.request === 1 && c.value === 1) u.disconnect();
    };
    const s = mk(u);
    await fails(s.start(sink()));
    audit(u);
    expect(s.safety.lastExitOff).toBe('failed');
    expect(s.safety.lastExitRelease).toBe('failed');
    expect(s.safety.antennaPowerOff).toBe('failed');
  });

  it('stop during start cancels it, leaves the radio off and the interface released', async () => {
    for (const at of [14, 15, 6, 7, 16, 17, 19, 20, 48]) {
      const u = new FakeUsb();
      const s = mk(u);
      let stopped: Promise<void> | null = null;
      u.afterCtl = (c) => {
        if (c.request === at && !stopped) stopped = s.stop();
      };
      const e = await fails(s.start(sink()));
      expect(e.message, `at ${at}`).toMatch(/cancelled/u);
      await stopped;
      audit(u);
      expect(u.activeMode, `at ${at}`).toBe(0);
      expect(
        outs(u)
          .filter((c) => c.request === 1)
          .at(-1)?.value,
      ).toBe(0);
      expect(
        outs(u)
          .filter((c) => c.request === 1)
          .some((c) => c.value === 1),
      ).toBe(false);
      expect(u.calls.at(-1)).toBe('release0');
      expect(u.antennaOn).toBe(false);
    }
  });

  it('stop waits for the start in progress to finish before it returns', async () => {
    const u = new FakeUsb();
    const s = mk(u);
    let stopped: Promise<void> | null = null;
    let startSettled = false;
    let settledWhenStopReturned: boolean | null = null;
    u.afterCtl = async (c) => {
      if (c.request === 16 && !stopped) {
        stopped = s.stop().then(() => {
          settledWhenStopReturned = startSettled;
        });
        await new Promise<void>((r) => setTimeout(r, 25)); // this transfer is still in flight when stop is called
      }
    };
    await fails(s.start(sink()).finally(() => (startSettled = true)));
    await stopped;
    expect(settledWhenStopReturned).toBe(true);
    audit(u);
  });

  it('the amp-off request stalls: start fails before receive and the status says failed', async () => {
    const u = new FakeUsb();
    u.onCtl = (c) => (c.request === 17 ? 'stall' : undefined);
    const s = mk(u);
    await fails(s.start(sink()));
    audit(u);
    expect(s.safety.ampOff).toBe('failed');
    expect(outs(u).some((c) => c.request === 1 && c.value === 1)).toBe(false);
  });

  it('stop at the receive request still ends with the radio off', async () => {
    const u = new FakeUsb();
    const s = mk(u);
    let stopped: Promise<void> | null = null;
    u.afterCtl = (c) => {
      if (c.request === 1 && c.value === 1 && !stopped) stopped = s.stop();
    };
    await fails(s.start(sink()));
    await stopped;
    audit(u);
    expect(u.activeMode).toBe(0);
    expect(u.calls.at(-1)).toBe('release0');
  });

  it('a second start while starting is refused and only one interface claim is made', async () => {
    const u = new FakeUsb();
    const s = mk(u);
    const first = s.start(sink());
    const e = await fails(s.start(sink()));
    expect(e.message).toMatch(/already/u);
    await first;
    expect(u.calls.filter((c) => c === 'claim0').length).toBe(1);
    await s.stop();
  });

  it('a start while stopping is refused', async () => {
    const u = new FakeUsb();
    const s = mk(u);
    await s.start(sink());
    const stopping = s.stop();
    await fails(s.start(sink()));
    await stopping;
    await s.start(sink());
    await s.stop();
    audit(u);
  });

  it('start after dispose is refused', async () => {
    const u = new FakeUsb();
    const s = mk(u);
    await s.dispose();
    await fails(s.start(sink()));
    expect(u.log.length).toBeLessThanOrEqual(1);
  });

  it('every status is reset by the next start', async () => {
    const u = new FakeUsb();
    u.stuckMode = 4;
    u.activeMode = 4;
    const s = mk(u);
    await fails(s.start(sink()));
    expect(s.safety.modeOffOutcome).toBe('still-active');
    u.stuckMode = null;
    await s.start(sink());
    expect(s.safety).toMatchObject({ modeOffOutcome: 'verified', lastExitOff: 'none', lastExitRelease: 'none' });
    await s.stop();
  });
});

describe('the whole log over a long session', () => {
  it('start, retune, rate and gain changes, stop, start, dispose: only allowed traffic and OFF first each time', async () => {
    const u = new FakeUsb();
    const s = mk(u);
    await s.start(sink());
    await s.retune(100_000_000);
    await s.setSampleRate(4_000_000);
    await s.setGain({ lnaGainDb: 8, vgaGainDb: 30 });
    await s.stop();
    await s.start(sink());
    await s.dispose();
    audit(u);
    const claims = u.log.flatMap((e, i) => (e.t === 'call' && e.name === 'claim0' ? [i] : []));
    expect(claims.length).toBe(2);
    for (const at of claims) {
      const first = u.log.slice(at).find((e) => e.t === 'ctl' && e.c.dir === 'out');
      expect(first?.t === 'ctl' && [first.c.request, first.c.value]).toEqual([1, 0]);
    }
  });
});
