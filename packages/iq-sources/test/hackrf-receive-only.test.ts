/**
 * Receive-only guard for the HackRF source, on fake devices only. Every scenario ends in `audit`, which reads the whole
 * recorded log: no bulk OUT, no request outside an allow-list written here independently of the driver, and the first
 * write permitted before the first mode OFF after the interface was claimed is the antenna-power option-clear (request 48, value 0x1B6).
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
    if (c.request === 48) expect(c.value).toBe(0x1b6);
  }
  for (const c of u.ctl.filter((x) => x.dir === 'in')) {
    expect([14, 15, 19, 20, 41]).toContain(c.request);
    expect(c.request).not.toBe(21);
  }
  // after each claim: every write before the first OFF is the option-clear 0x1B6, nothing else
  let claimAt = u.log.findIndex((e) => e.t === 'call' && e.name === 'claim0');
  while (claimAt >= 0) {
    const rest = u.log.slice(claimAt + 1);
    const next = rest.findIndex((e) => e.t === 'call' && e.name === 'claim0');
    const session = next < 0 ? rest : rest.slice(0, next);
    const offAt = session.findIndex((e) => e.t === 'ctl' && e.c.dir === 'out' && e.c.request === 1 && e.c.value === 0);
    const writesBeforeOff = (offAt < 0 ? session : session.slice(0, offAt)).filter((e) => e.t === 'ctl' && e.c.dir === 'out');
    for (const e of writesBeforeOff)
      if (e.t === 'ctl') expect([e.c.request, e.c.value, e.c.index, e.c.data.length], 'write before OFF').toEqual([48, 0x1b6, 0, 0]);
    expect(writesBeforeOff.length).toBeLessThanOrEqual(2); // at most the attach attempt and the exit retry
    claimAt = next < 0 ? -1 : claimAt + 1 + next;
  }
  const claimFirst = u.log.findIndex((e) => e.t === 'call' && e.name === 'claim0');
  // never a write before the claim
  const before = claimFirst >= 0 ? u.log.slice(0, claimFirst) : u.log;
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
    ['bias option clear for all directions', 48, 0x1b6, 0, undefined],
  ];
  for (const [name, r, v, i, d] of good)
    it(`accepts ${name}`, () => {
      expect(() => assertHackrfReceiveOnlyWrite(r, v, i, d)).not.toThrow();
    });

  it('refuses every request number outside the closed list, with any plausible value', () => {
    const allowed = new Set([1, 6, 7, 16, 17, 23, 48]);
    for (let r = 0; r <= 255; r++) {
      if (allowed.has(r)) continue;
      // Also with no data: request 24 (explicit frequency) must not fall into the shape of a plain value-0 request.
      for (const v of [0, 1, 2, 0x30, 0x1b6])
        for (const d of [goodRate, undefined]) expect(() => assertHackrfReceiveOnlyWrite(r, v, 0, d), `request ${r}`).toThrow();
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

  it('user bias tee option: the one clear-all value only (0x1B6); every other value, including any that could SET, is refused', () => {
    // every 16-bit value except 0x1B6 is refused: any other value could leave a direction set or unchanged
    for (let v = 0; v <= 0xffff; v++) if (v !== 0x1b6) expect(() => assertHackrfReceiveOnlyWrite(48, v, 0), `value ${v}`).toThrow();
    expect(() => assertHackrfReceiveOnlyWrite(48, 0x1b6, 0)).not.toThrow();
    expect(() => assertHackrfReceiveOnlyWrite(48, 0x1b6, 1)).toThrow();
    expect(() => assertHackrfReceiveOnlyWrite(48, 0x1b6, 0, u8(0))).toThrow();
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
    for (const i of [-8, -16, 1, 7, 9, 41, 48, 65535]) expect(() => assertHackrfReceiveOnlyRead(19, 0, i, 1), `lna ${i}`).toThrow();
    for (const i of [-2, -4, 1, 63, 64, 65535]) expect(() => assertHackrfReceiveOnlyRead(20, 0, i, 1), `vga ${i}`).toThrow();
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
        'refuseWhileStarting',
        'withTimeout',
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
    expect(o).toEqual(['48:438', '1:0', '23:0', '6:0', `7:${1_750_000 & 0xffff}`, '16:0', '17:0', '1:1', '23:0']);
    // read-back sits between each mode request and the antenna-off that follows it
    const seq = u.ctl.map((c) => `${c.dir === 'in' ? 'in' : 'out'}${c.request}:${c.value}`);
    const offAt = seq.indexOf('out1:0');
    expect(seq.slice(offAt, offAt + 3)).toEqual(['out1:0', 'in41:0', 'out23:0']);
    const rxAt = seq.indexOf('out1:1');
    expect(seq.slice(rxAt)).toEqual(['out1:1', 'in41:0', 'out23:0']);
    expect(s.safety).toMatchObject({
      modeOffOutcome: 'verified',
      modeObserved: 'receive',
      receiveOutcome: 'verified',
      antennaPowerOff: 'commanded',
      antennaPowerVerified: false,
      ampOff: 'commanded',
      ampVerified: false,
      antennaOption: 'commanded',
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
    expect(s.safety).toMatchObject({
      lastExitOption: 'commanded',
      lastExitOff: 'commanded',
      lastExitOffConfirmed: 'verified',
      lastExitAntennaOff: 'commanded',
      lastExitRelease: 'released',
    });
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
    expect(u.ctl.slice(0, 5).map((c) => `${c.dir}${c.request}`)).toEqual(['in14', 'in15', 'out48', 'out1', 'in41']);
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
    // the exit could not read the mode back, so the antenna-off is not claimed to be ordered after OFF took effect
    expect(s.safety).toMatchObject({
      lastExitOff: 'commanded',
      lastExitOffConfirmed: 'failed',
      lastExitAntennaOff: 'sent-order-unconfirmed',
    });
  });

  it('firmware below USB API 1.06 (mode cannot be read) is refused before anything is sent', async () => {
    const u = new FakeUsb();
    u.deviceVersionSubminor = 5;
    u.m0Stalls = true;
    const s = mk(u);
    const e = await fails(s.start(sink()));
    expect(e.message).toMatch(/below 1\.06/u);
    audit(u);
    expect(u.log.length).toBe(0);
    expect(s.safety.modeOffOutcome).toBe('not-checked');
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

  it('USB API 1.07 (no antenna option exists there): request 48 is never sent, start works, exit antenna-off is ordered', async () => {
    for (const sub of [6, 7]) {
      const u = new FakeUsb();
      u.deviceVersionSubminor = sub;
      const s = mk(u);
      await s.start(sink());
      audit(u);
      expect(u.optionWrites).toEqual([]);
      expect(u.ctl.some((c) => c.request === 48)).toBe(false);
      expect(s.safety).toMatchObject({ antennaOption: 'unsupported', antennaPowerOff: 'commanded', antennaPowerVerified: false });
      expect(outs(u)[0]).toMatchObject({ request: 1, value: 0 });
      await s.stop();
      expect(s.safety).toMatchObject({ lastExitOption: 'unsupported', lastExitAntennaOff: 'commanded' });
    }
  });

  it('B1: an OFF option left SET by another program never powers the port, because the option is cleared before OFF', async () => {
    const u = new FakeUsb();
    u.offOption = 'set'; // hackrf_biast -o on
    u.rxOption = 'set';
    u.txOption = 'set';
    u.activeMode = 2;
    const s = mk(u);
    await s.start(sink());
    audit(u);
    expect(u.optionWrites).toEqual([0x1b6]);
    expect([u.offOption, u.rxOption, u.txOption]).toEqual(['clear', 'clear', 'clear']);
    expect(u.antennaRaised).toBe(0);
    await s.stop();
    expect(u.antennaRaised).toBe(0);
    expect(u.antennaOn).toBe(false);
  });

  it('B2: the firmware applies its option when the mode is entered, after the request is acknowledged; the antenna-off after the read-back is the last word', async () => {
    // the option request is acknowledged but not honoured, so OFF and RECEIVE do raise the port when they take effect
    const u = new FakeUsb();
    u.optionRequestIgnored = true;
    u.activeMode = 2; // left receiving by another program, so OFF is a real transition
    u.offOption = 'set';
    u.rxOption = 'set';
    u.modeLagReads = 3;
    let atRate = true;
    u.afterCtl = (c) => {
      if (c.request === 6) atRate = u.antennaOn;
    };
    const s = mk(u, { modeTimeoutMs: 500 });
    await s.start(sink());
    audit(u);
    expect(u.antennaRaised).toBeGreaterThanOrEqual(2); // the fake did raise it on entering OFF and on entering RECEIVE
    expect(atRate).toBe(false); // antenna-off came after OFF took effect
    expect(u.antennaOn).toBe(false); // antenna-off came after RECEIVE took effect
    await s.stop();
    expect(u.antennaOn).toBe(false); // and at exit
    expect(s.safety.lastExitAntennaOff).toBe('commanded');
  });

  it('a mode entered only when the main loop runs: the antenna-off waits for the read-back (explicit hook)', async () => {
    const u = new FakeUsb();
    u.optionRequestIgnored = true;
    u.rxOption = 'set';
    u.holdPendingMode = true;
    // the main loop runs on the third read of the state after each request
    let reads = 0;
    u.afterCtl = (c) => {
      if (c.dir === 'in' && c.request === 41 && ++reads % 3 === 0) u.applyPendingMode();
    };
    const s = mk(u, { modeTimeoutMs: 500 });
    await s.start(sink());
    expect(u.antennaRaised).toBe(1);
    expect(u.antennaOn).toBe(false);
    await s.stop();
  });

  it('the option-clear fails on API 1.08: start is refused, nothing else is sent before OFF, OFF and antenna-off are tried, state is reported', async () => {
    for (const how of ['stall', 'throw'] as const) {
      const u = new FakeUsb();
      u.offOption = 'set';
      u.onCtl = (c) => (c.request === 48 ? how : undefined);
      const s = mk(u);
      const e = await fails(s.start(sink()));
      expect(e.message).toMatch(/could not be cleared/u);
      audit(u);
      expect(reprogrammed(u)).toBe(false);
      expect(outs(u).some((c) => c.request === 1 && c.value === 1)).toBe(false);
      expect(s.safety).toMatchObject({
        antennaOption: 'failed',
        modeOffOutcome: 'not-checked',
        receiveOutcome: 'not-checked',
        lastExitOption: 'failed',
      });
      if (how === 'stall') {
        expect(s.safety).toMatchObject({
          lastExitOff: 'commanded',
          lastExitOffConfirmed: 'verified',
          lastExitAntennaOff: 'commanded',
          lastExitRelease: 'released',
        });
        expect(outs(u).some((c) => c.request === 23)).toBe(true);
      }
    }
  });

  it('the option-clear times out: refused, reported as timed-out', async () => {
    const u = new FakeUsb();
    u.onCtl = (c) => (c.request === 48 ? 'hang' : undefined);
    const s = mk(u, { controlTimeoutMs: 20 });
    const e = await fails(s.start(sink()));
    expect(e.message).toMatch(/timed out/u);
    expect(s.safety).toMatchObject({ antennaOption: 'timed-out', lastExitOption: 'timed-out', lastExitRelease: 'released' });
    audit(u);
    expect(reprogrammed(u)).toBe(false);
  });

  it('an unknown USB API version is refused before anything is sent', async () => {
    for (const k of ['deviceVersionMajor', 'deviceVersionMinor', 'deviceVersionSubminor'] as const) {
      const u = new FakeUsb();
      u[k] = undefined;
      const e = await fails(mk(u).start(sink()));
      expect(e.message, k).toMatch(/USB API version/u);
      expect(u.log.length).toBe(0);
    }
  });

  it('a control transfer that never answers is a failed step: reported as timed-out, safe exit still runs', async () => {
    const u = new FakeUsb();
    let hung = false;
    u.onCtl = (c) => {
      if (c.dir === 'out' && c.request === 1 && c.value === 0 && !hung) {
        hung = true;
        return 'hang';
      }
      return undefined;
    };
    const s = mk(u, { controlTimeoutMs: 20 });
    const e = await fails(s.start(sink()));
    expect(e.message).toMatch(/timed out/u);
    audit(u);
    expect(reprogrammed(u)).toBe(false);
    expect(s.safety).toMatchObject({
      lastExitOption: 'commanded',
      lastExitOff: 'commanded',
      lastExitOffConfirmed: 'verified',
      lastExitRelease: 'released',
    });
  });

  it('every step that can hang is bounded: a hang at any control transfer of start ends in a failed start with the interface released', async () => {
    const probe = new FakeUsb();
    const ps = mk(probe);
    await ps.start(sink());
    const total = probe.ctl.length;
    await ps.stop();
    for (let n = 0; n < total; n++) {
      const u = new FakeUsb();
      u.onCtl = (_c, i) => (i === n ? 'hang' : undefined);
      const s = mk(u, { controlTimeoutMs: 15 });
      const e = await fails(s.start(sink()));
      expect(e.message, `hang at ${n}`).toMatch(/timed out/u);
      audit(u);
      expect(u.calls.at(-1), `hang at ${n}`).toBe('release0');
      expect(u.antennaOn).toBe(false);
    }
  });

  it('exit: a hang on the OFF write and on the release is reported, not waited on', async () => {
    const u = new FakeUsb();
    const s = mk(u, { controlTimeoutMs: 20 });
    await s.start(sink());
    u.onCtl = (c) => (c.dir === 'out' && c.request === 1 ? 'hang' : undefined);
    await s.stop();
    expect(s.safety).toMatchObject({
      lastExitOff: 'timed-out',
      lastExitOffConfirmed: 'none',
      lastExitAntennaOff: 'sent-order-unconfirmed',
      lastExitRelease: 'released',
    });
    const v = new FakeUsb();
    const t = mk(v, { controlTimeoutMs: 20 });
    await t.start(sink());
    v.releaseInterface = () => new Promise<void>(() => {});
    await t.stop();
    expect(t.safety.lastExitRelease).toBe('failed');
  });

  it('exit: a hang on the mode read-back is reported as timed-out, and the antenna-off is then not claimed as ordered', async () => {
    const u = new FakeUsb();
    const s = mk(u, { controlTimeoutMs: 20 });
    await s.start(sink());
    u.onCtl = (c) => (c.dir === 'in' && c.request === 41 ? 'hang' : undefined);
    await s.stop();
    expect(s.safety).toMatchObject({
      lastExitOff: 'commanded',
      lastExitOffConfirmed: 'timed-out',
      lastExitAntennaOff: 'sent-order-unconfirmed',
      lastExitRelease: 'released',
    });
  });

  it('exit: a failed OFF read-back at stop does not rewrite the attach-time OFF outcome', async () => {
    const u = new FakeUsb();
    const s = mk(u, { controlTimeoutMs: 20, modeTimeoutMs: 30 });
    await s.start(sink());
    expect(s.safety.modeOffOutcome).toBe('verified');
    u.stuckMode = 2; // the radio never leaves receive
    await s.stop();
    expect(s.safety.modeOffOutcome).toBe('verified');
    expect(s.safety.lastExitOffConfirmed).toBe('failed');
  });

  it('exit on USB API 1.07: no option exists, so an unreadable mode does not make the antenna-off unordered', async () => {
    const u = new FakeUsb();
    u.deviceVersionSubminor = 7;
    const s = mk(u, { controlTimeoutMs: 20 });
    await s.start(sink());
    u.m0Stalls = true;
    await s.stop();
    expect(s.safety).toMatchObject({ lastExitOption: 'unsupported', lastExitOffConfirmed: 'failed', lastExitAntennaOff: 'commanded' });
    expect(u.ctl.some((c) => c.request === 48)).toBe(false);
  });

  it('no timer of a finished control transfer is left running', async () => {
    const timers = () => process.getActiveResourcesInfo().filter((n) => n === 'Timeout').length;
    const u = new FakeUsb();
    const s = mk(u); // the default 5 s timeout
    const before = timers();
    await s.start(sink());
    // Each of the ten or more transfers of the start armed a timer; a finished transfer must have disarmed it.
    expect(timers()).toBe(before);
    await s.stop();
  });

  it('exit order: option-clear, OFF, read-back, antenna-off, release; a late OFF cannot undo the antenna-off', async () => {
    const u = new FakeUsb();
    const s = mk(u, { modeTimeoutMs: 500 });
    await s.start(sink());
    u.optionRequestIgnored = true;
    u.offOption = 'set';
    u.modeLagReads = 3;
    const n = u.log.length;
    await s.stop();
    const tail = u.log
      .slice(n)
      .map((e) => (e.t === 'ctl' ? `${e.c.dir === 'in' ? 'in' : 'out'}${e.c.request}:${e.c.value}` : e.t === 'call' ? e.name : e.t));
    const seq = tail.filter((x) => x !== 'xfer');
    expect(seq.slice(0, 3)).toEqual(['out48:438', 'out1:0', 'in41:0']);
    expect(seq.slice(-2)).toEqual(['out23:0', 'release0']);
    expect(seq.lastIndexOf('in41:0')).toBe(seq.length - 3);
    expect(u.antennaRaised).toBeGreaterThanOrEqual(1);
    expect(u.antennaOn).toBe(false);
    expect(s.safety.lastExitAntennaOff).toBe('commanded');
  });

  it('exit when the mode cannot be read back: antenna-off is sent but not called ordered; the mode observed is reset', async () => {
    const u = new FakeUsb();
    const s = mk(u);
    await s.start(sink());
    expect(s.safety.modeObserved).toBe('receive');
    u.m0Stalls = true;
    await s.stop();
    expect(s.safety).toMatchObject({
      modeObserved: 'not-read',
      lastExitOffConfirmed: 'failed',
      lastExitAntennaOff: 'sent-order-unconfirmed',
    });
    const v = new FakeUsb();
    const t = mk(v);
    await t.start(sink());
    await t.stop();
    expect(t.safety.modeObserved).toBe('idle');
  });

  it('setters send nothing while start is in progress, whatever step it is at, and do not change the staged values', async () => {
    const calls: Array<[string, () => Promise<void>]> = [];
    const probe = new FakeUsb();
    const ps = mk(probe);
    await ps.start(sink());
    const total = probe.ctl.length;
    await ps.stop();
    for (let n = 0; n < total; n++) {
      const u = new FakeUsb();
      const s = mk(u);
      calls.length = 0;
      calls.push(
        ['retune', () => s.retune(100_000_000)],
        ['rate', () => s.setSampleRate(4_000_000)],
        ['gain', () => s.setGain({ lnaGainDb: 8 })],
      );
      const before = u.ctl.length;
      let sentByThem = -1;
      let seen = 0;
      u.afterCtl = async (_c, i) => {
        if (i !== n) return;
        const k = u.ctl.length;
        for (const [name, run] of calls) {
          const e = await fails(run());
          expect(e.message, `${name} at ${n}`).toMatch(/still starting/u);
        }
        sentByThem = u.ctl.length - k;
        seen++;
      };
      await s.start(sink());
      expect(seen, `step ${n}`).toBe(1);
      expect(sentByThem, `step ${n}`).toBe(0);
      expect(before).toBe(0);
      expect(s.info.centerFrequencyHz).toBe(145_800_000);
      await s.stop();
    }
  });

  it('a setter whose transfer fails leaves the staged value as it was', async () => {
    const u = new FakeUsb();
    const s = mk(u);
    await s.start(sink());
    u.onCtl = (c) => (c.request === 16 || c.request === 6 || c.request === 19 ? 'stall' : undefined);
    await fails(s.retune(100_000_000));
    await fails(s.setSampleRate(4_000_000));
    await fails(s.setGain({ lnaGainDb: 8 }));
    expect(s.info.centerFrequencyHz).toBe(145_800_000);
    expect(s.info.sampleRateHz).toBe(2_048_000);
    expect(s.info.hardware).toMatchObject({ lnaGainDb: 16 });
    await s.stop();
  });

  it('a radio stuck in WAIT (mode 1) is not idle: start refuses and reports still-active', async () => {
    const u = new FakeUsb();
    u.activeMode = 1;
    u.stuckMode = 1;
    const s = mk(u);
    const e = await fails(s.start(sink()));
    expect(e.message).toMatch(/did not reach mode 0/u);
    expect(reprogrammed(u)).toBe(false);
    expect(s.safety).toMatchObject({ modeOffOutcome: 'still-active' });
  });

  it('a refused board gets no write at all, only the release', async () => {
    const u = new FakeUsb();
    u.boardId = 3;
    const s = mk(u);
    await fails(s.start(sink()));
    expect(outs(u).length).toBe(0);
    expect(u.calls.at(-1)).toBe('release0');
    expect(s.safety).toMatchObject({ lastExitOff: 'none', lastExitAntennaOff: 'none', lastExitRelease: 'released' });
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
      expect(outs(u).length).toBe(0); // nothing is written to a board that is not a HackRF One
      expect(u.calls.at(-1)).toBe('release0');
    });
  }
  for (const [id, name] of [
    [2, 'HackRF One (before r9)'],
    [4, 'HackRF One (r9 or later)'],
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
    expect(tailLog.filter((x) => !x.startsWith('41') && x !== 'xfer')).toEqual(['48:438', '1:0', '23:0', 'release0']);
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
    expect(s.safety.receiveOutcome).toBe('unverified');
    expect(s.safety.lastExitAntennaOff).toBe('failed');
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
      expect(first?.t === 'ctl' && [first.c.request, first.c.value]).toEqual([48, 0x1b6]);
      const second = u.log.slice(at).filter((e) => e.t === 'ctl' && e.c.dir === 'out')[1];
      expect(second?.t === 'ctl' && [second.c.request, second.c.value]).toEqual([1, 0]);
    }
  });
});
