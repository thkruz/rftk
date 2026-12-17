import type { DspError, IqFrame } from '@rftk/dsp-types';
import { describe, expect, it } from 'vitest';
import { HACKRF_USB_FILTERS, HackrfWebusbSource, type IqSink, type UsbControlSetup, type UsbDeviceLike } from '../src/index.js';
import { code } from './util.js';

interface Ctl {
  dir: 'out' | 'in';
  request: number;
  value: number;
  index: number;
  data: number[];
}
type Xfer = { status: string; bytes?: number[] | number };

class FakeUsb implements UsbDeviceLike {
  opened = false;
  configuration: unknown = null;
  vendorId = 0x1d50;
  productId = 0x6089;
  productName = 'HackRF One';
  serialNumber = '0000abcd';
  calls: string[] = [];
  ctl: Ctl[] = [];
  script: Xfer[] = [];
  throwOnTransfer = false;
  lnaReply = 1;
  /** Like the real radio: a read pending when the radio is told to stop never completes; releasing the interface cancels it. */
  hangOnOff = false;
  /** Firmware counters returned for request 41; null = firmware without them (a short reply). */
  m0: { m0Count: number; m4Count: number; numShortfalls: number; longestShortfall: number; error: number } | null = null;
  private cancels: Array<(e: Error) => void> = [];
  private waiters: Array<(r: { status: string; data?: DataView | undefined }) => void> = [];
  async open() {
    this.opened = true;
    this.calls.push('open');
  }
  async close() {
    this.opened = false;
    this.calls.push('close');
  }
  async selectConfiguration(n: number) {
    this.configuration = n;
    this.calls.push(`select${n}`);
  }
  async claimInterface(n: number) {
    this.calls.push(`claim${n}`);
  }
  async releaseInterface(n: number) {
    this.calls.push(`release${n}`);
    for (const c of this.cancels.splice(0)) c(new Error('transfer cancelled'));
  }
  async controlTransferOut(s: UsbControlSetup, data?: BufferSource) {
    const d = data ? Array.from(new Uint8Array(data as ArrayBuffer)) : [];
    this.ctl.push({ dir: 'out', request: s.request, value: s.value, index: s.index, data: d });
    if (s.request === 1 && s.value === 0 && !this.hangOnOff)
      for (const w of this.waiters.splice(0)) w({ status: 'ok', data: new DataView(new ArrayBuffer(0)) });
    return { status: 'ok', bytesWritten: d.length };
  }
  async controlTransferIn(s: UsbControlSetup) {
    this.ctl.push({ dir: 'in', request: s.request, value: s.value, index: s.index, data: [] });
    if (s.request === 14) return { status: 'ok', data: new DataView(Uint8Array.of(2).buffer) };
    if (s.request === 41 && this.m0) {
      const d = new DataView(new ArrayBuffer(40));
      d.setUint16(0, 2, true);
      d.setUint32(4, 2, true);
      d.setUint32(8, this.m0.m0Count, true);
      d.setUint32(12, this.m0.m4Count, true);
      d.setUint32(16, this.m0.numShortfalls, true);
      d.setUint32(20, this.m0.longestShortfall, true);
      d.setUint32(36, this.m0.error, true);
      return { status: 'ok', data: d };
    }
    if (s.request === 15) return { status: 'ok', data: new DataView(new TextEncoder().encode('2024.02.1\0').buffer) };
    return { status: 'ok', data: new DataView(Uint8Array.of(this.lnaReply).buffer) };
  }
  /** Completes the pending read at `index` in submission order (0 = oldest), to model promises settling out of order. */
  feedAt(index: number, x: Xfer) {
    const [w] = this.waiters.splice(index, 1);
    if (!w) throw new Error('no pending read at that index');
    const b = typeof x.bytes === 'number' ? new Array(x.bytes).fill(0) : (x.bytes ?? []);
    w({ status: x.status, data: new DataView(Int8Array.from(b).buffer) });
  }
  get pendingReads(): number {
    return this.waiters.length;
  }
  feed(x: Xfer) {
    const w = this.waiters.shift();
    if (!w) return void this.script.push(x);
    const b = typeof x.bytes === 'number' ? new Array(x.bytes).fill(0) : (x.bytes ?? []);
    w({ status: x.status, data: x.bytes === undefined ? undefined : new DataView(Int8Array.from(b).buffer) });
  }
  async transferIn() {
    this.calls.push('xfer');
    if (this.throwOnTransfer) throw new Error('device unplugged');
    const x = this.script.shift();
    if (!x)
      return new Promise<{ status: string; data?: DataView | undefined }>((r, reject) => {
        this.waiters.push(r);
        this.cancels.push(reject);
      });
    const b = typeof x.bytes === 'number' ? new Array(x.bytes).fill(0) : (x.bytes ?? []);
    return { status: x.status, data: x.bytes === undefined ? undefined : new DataView(Int8Array.from(b).buffer) };
  }
}

const ramp = (n: number, from = 0): number[] => Array.from({ length: 2 * n }, (_, i) => ((2 * from + i) % 200) - 100);

function sink(pressure: 'ok' | 'full' = 'ok') {
  const s = {
    frames: [] as IqFrame[],
    error: null as DspError | null,
    pressure: pressure as 'ok' | 'slow' | 'full',
    whenReady: async () => {},
    fail(e: DspError) {
      s.error = e;
    },
    push(f: IqFrame) {
      s.frames.push(f);
      return { accepted: f.count, droppedSamples: 0n };
    },
  };
  return s satisfies IqSink & { frames: IqFrame[] };
}
const tick = () => new Promise<void>((r) => setTimeout(r, 5));
const settle = async (u: FakeUsb) => {
  for (let i = 0; i < 20 && u.script.length; i++) await tick();
  await tick();
};
const T = 512; // small transfers keep tests short
// One read at a time and no counter polling by default, so each test controls exactly what the radio sends
const mk = (u: FakeUsb, o: object = {}) =>
  new HackrfWebusbSource(u, { centerFrequencyHz: 89_450_000, transferBytes: T, transfersInFlight: 1, counterPollMs: 0, ...o });
const full = (n = T / 2): Xfer => ({ status: 'ok', bytes: ramp(n) });

describe('HackrfWebusbSource', () => {
  it('exports the USB filter', () => {
    expect(HACKRF_USB_FILTERS).toEqual([{ vendorId: 0x1d50, productId: 0x6089 }]);
  });

  it('start sequence and payload bytes', async () => {
    const u = new FakeUsb();
    const s = mk(u);
    await s.start(sink());
    expect(u.calls.slice(0, 3)).toEqual(['open', 'select1', 'claim0']);
    expect(u.ctl.map((c) => [c.dir, c.request])).toEqual([
      ['in', 14],
      ['in', 15],
      ['out', 6],
      ['out', 7],
      ['out', 16],
      ['out', 17],
      ['in', 19],
      ['in', 20],
      ['out', 1],
    ]);
    const by = (r: number) => u.ctl.find((c) => c.request === r) as Ctl;
    expect(by(6).data).toEqual([0x00, 0x40, 0x1f, 0x00, 1, 0, 0, 0]); // 2_048_000 Hz, divider 1
    expect(by(7)).toMatchObject({ value: 0xb3f0, index: 0x1a, data: [] }); // 1.75 MHz
    expect(by(16).data).toEqual([89, 0, 0, 0, 0xd0, 0xdd, 0x06, 0]); // 89 MHz + 450000 Hz
    expect(by(17)).toMatchObject({ value: 0, data: [] });
    expect(u.ctl.find((c) => c.request === 19)).toMatchObject({ value: 0, index: 16 });
    expect(u.ctl.find((c) => c.request === 20)).toMatchObject({ value: 0, index: 16 });
    expect(by(1)).toMatchObject({ value: 1 });
    expect(s.info.hardware).toMatchObject({
      board: 'HackRF One (r1-r4)',
      firmware: '2024.02.1',
      lnaGainDb: 16,
      vgaGainDb: 16,
      ampEnabled: false,
    });
    expect(s.info.provenance).toMatchObject({ kind: 'hackrf-webusb', meta: { firmware: '2024.02.1' } });
    expect(s.info.capabilities).toEqual({ live: true, seekable: false, retunable: true, finite: false, exactLossCounts: false });
    await s.stop();
    expect(u.ctl.at(-1)).toMatchObject({ request: 1, value: 0 });
    expect(u.calls.at(-1)).toBe('release0');
    expect(u.opened).toBe(true);
  });

  it('only receive-side request numbers are ever issued, across every operation', async () => {
    const u = new FakeUsb();
    const s = mk(u);
    await s.start(sink());
    await s.retune(100_000_000);
    await s.setSampleRate(4_000_000);
    await s.setGain({ lnaGainDb: 8, vgaGainDb: 30 });
    await s.stop();
    await s.start(sink());
    await s.dispose();
    const allowedOut = new Set([1, 6, 7, 16, 17]);
    const allowedIn = new Set([14, 15, 19, 20]);
    for (const c of u.ctl) expect((c.dir === 'out' ? allowedOut : allowedIn).has(c.request)).toBe(true);
    for (const c of u.ctl.filter((x) => x.request === 1)) expect([0, 1]).toContain(c.value);
    for (const c of u.ctl.filter((x) => x.request === 17)) expect(c.value).toBe(0);
  });

  it('frames are Int8Array with contiguous indices across transfers', async () => {
    const u = new FakeUsb();
    u.script = [full(), full(), full()];
    const k = sink();
    const s = mk(u);
    await s.start(k);
    await settle(u);
    await s.stop();
    expect(k.frames).toHaveLength(3);
    for (const f of k.frames) expect(f.data).toBeInstanceOf(Int8Array);
    expect(k.frames.map((f) => f.startSample)).toEqual([0n, 256n, 512n]);
    expect(k.frames.every((f) => f.count === 256 && f.data.length === 512)).toBe(true);
    expect(Array.from(k.frames[0]?.data ?? []).slice(0, 4)).toEqual([-100, -99, -98, -97]);
    expect(s.stats).toMatchObject({ framesOut: 3n, samplesOut: 768n, samplesLost: 0n, deviceOverruns: 0n });
    expect(k.frames[0]?.events).toBeUndefined();
  });

  it('retune, gain and rate changes emit events and control transfers', async () => {
    const u = new FakeUsb();
    u.script = [full()];
    const k = sink();
    const s = mk(u);
    await s.start(k);
    await settle(u);
    const n = u.ctl.length;
    await s.retune(145_800_000);
    await s.setGain({ vgaGainDb: 40 });
    await s.setSampleRate(8_000_000);
    expect(u.ctl.slice(n).map((c) => c.request)).toEqual([16, 19, 20, 6, 7]);
    expect(u.ctl[n]?.data).toEqual([145, 0, 0, 0, 0x00, 0x35, 0x0c, 0]);
    expect(u.ctl.at(-1)).toMatchObject({ request: 7, value: 0x8d80, index: 0x5b }); // 6 MHz
    u.feed(full());
    await tick();
    await s.stop();
    const ev = k.frames[1]?.events ?? [];
    expect(ev.map((e) => e.kind)).toEqual(['retune', 'gain-change', 'rate-change']);
    expect(ev[0]).toEqual({ kind: 'retune', centerFrequencyHz: 145_800_000 });
    expect(ev[1]).toMatchObject({ kind: 'gain-change', hardware: { lnaGainDb: 16, vgaGainDb: 40 } });
    expect(ev[2]).toEqual({ kind: 'rate-change', sampleRateHz: 8_000_000 });
    expect(s.info.centerFrequencyHz).toBe(145_800_000);
    expect(s.info.sampleRateHz).toBe(8_000_000);
    expect(s.info.hardware).toMatchObject({ vgaGainDb: 40, basebandFilterHz: 6_000_000 });
  });

  it('rejects out-of-range options with InvalidParameter', async () => {
    const u = new FakeUsb();
    const bads: object[] = [
      { centerFrequencyHz: 500_000 },
      { centerFrequencyHz: 7e9 },
      { centerFrequencyHz: 100_000_000.5 },
      { sampleRateHz: 500_000 },
      { sampleRateHz: 2_048_000.5 },
      { sampleRateHz: 21_000_000 },
      { lnaGainDb: 44 },
      { lnaGainDb: 12 },
      { lnaGainDb: -8 },
      { vgaGainDb: 64 },
      { vgaGainDb: 7 },
      { basebandFilterHz: 4_000_000 },
      { transferBytes: 1000 },
      { transferBytes: 0 },
    ];
    for (const b of bads) expect([JSON.stringify(b), await code(() => mk(u, b))]).toEqual([JSON.stringify(b), 'InvalidParameter']);
    expect(() => mk(u, { sampleRateHz: 20_000_000, lnaGainDb: 40, vgaGainDb: 62, basebandFilterHz: 28_000_000 })).not.toThrow();
    const s = mk(u);
    expect(await code(() => s.retune(0))).toBe('InvalidParameter');
    expect(await code(() => s.setGain({ lnaGainDb: 9 }))).toBe('InvalidParameter');
    expect(await code(() => s.setSampleRate(1))).toBe('InvalidParameter');
    expect(s.info.centerFrequencyHz).toBe(89_450_000);
  });

  it('default baseband filter is the largest width not above 0.75 x rate', () => {
    const f = (r: number) => mk(new FakeUsb(), { sampleRateHz: r }).info.hardware?.basebandFilterHz;
    expect(f(2_048_000)).toBe(1_750_000);
    expect(f(4_000_000)).toBe(2_500_000);
    expect(f(20_000_000)).toBe(15_000_000);
  });

  it('babble, stall and short transfers are unknown losses and count overruns', async () => {
    const u = new FakeUsb();
    const k = sink();
    const s = mk(u);
    u.script = [full(), { status: 'babble' }, { status: 'stall' }, { status: 'ok', bytes: ramp(10) }, full()];
    await s.start(k);
    await settle(u);
    await s.stop();
    expect(s.stats.deviceOverruns).toBe(3n);
    expect(k.frames.map((f) => f.count)).toEqual([256, 10, 256]);
    expect(k.frames[1]?.events?.filter((e) => e.kind === 'loss')).toEqual([
      { kind: 'loss', count: 'unknown', cause: 'usb-drop' },
      { kind: 'loss', count: 'unknown', cause: 'usb-drop' },
      { kind: 'loss', count: 'unknown', cause: 'usb-drop' },
    ]);
    expect(k.frames[2]?.startSample).toBe(266n);
    expect(s.stats.samplesLost).toBe(0n); // size unknown, never guessed
  });

  it('a full sink drops transfers, counts them and reports a known loss', async () => {
    const u = new FakeUsb();
    u.script = [full(), full(), full()];
    const k = sink('full');
    const s = mk(u);
    await s.start(k);
    await settle(u);
    expect(k.frames).toHaveLength(0);
    expect(s.stats.samplesLost).toBe(768n);
    k.pressure = 'ok';
    u.feed(full());
    await tick();
    await s.stop();
    expect(k.frames).toHaveLength(1);
    expect(k.frames[0]?.startSample).toBe(768n);
    const loss = (k.frames[0]?.events ?? []).filter((e) => e.kind === 'loss');
    expect(loss).toHaveLength(3);
    expect(loss[0]).toEqual({ kind: 'loss', count: 'known', lostSamples: 256n, cause: 'overrun' });
  });

  it('stop then start again continues the index and flags the gap', async () => {
    const u = new FakeUsb();
    u.script = [full()];
    const s = mk(u);
    const a = sink();
    await s.start(a);
    await settle(u);
    await s.stop();
    await s.completed;
    expect(u.opened).toBe(true);
    u.script = [full()];
    const b = sink();
    await s.start(b);
    await settle(u);
    await s.stop();
    expect(b.frames[0]?.startSample).toBe(256n);
    expect(b.frames[0]?.events).toEqual([{ kind: 'loss', count: 'unknown', cause: 'unknown' }]);
    expect(u.calls.filter((c) => c === 'claim0')).toHaveLength(2);
    expect(u.calls.filter((c) => c === 'select1')).toHaveLength(1);
  });

  it('stop releases the device even when the pending read never completes', async () => {
    const usb = new FakeUsb();
    usb.hangOnOff = true;
    const s = new HackrfWebusbSource(usb, { centerFrequencyHz: 100e6, counterPollMs: 0 });
    const failures: DspError[] = [];
    await s.start({
      push: (f: IqFrame) => ({ accepted: f.count, droppedSamples: 0n }),
      pressure: 'ok',
      whenReady: async () => {},
      fail: (e) => failures.push(e),
    });
    await s.dispose();
    expect(usb.calls.slice(-2)).toEqual(['release0', 'close']);
    expect(usb.opened).toBe(false);
    expect(failures).toEqual([]);
  });

  describe('queued reads', () => {
    it('keeps the asked number of reads in flight and refills as they complete', async () => {
      const u = new FakeUsb();
      const s = mk(u, { transfersInFlight: 4 });
      const k = sink();
      await s.start(k);
      await tick();
      expect(u.pendingReads).toBe(4);
      u.feed(full());
      u.feed(full());
      await tick();
      expect(u.pendingReads).toBe(4);
      expect(k.frames.map((f) => f.startSample)).toEqual([0n, BigInt(T / 2)]);
      await s.stop();
    });
    it('consumes reads in submission order even when a later one settles first', async () => {
      const u = new FakeUsb();
      const s = mk(u, { transfersInFlight: 3 });
      const k = sink();
      await s.start(k);
      await tick();
      // The second read settles before the first. Each carries a different ramp so the order shows in the data.
      u.feedAt(1, { status: 'ok', bytes: ramp(T / 2, T / 2) });
      await tick();
      expect(k.frames).toHaveLength(0);
      u.feedAt(0, { status: 'ok', bytes: ramp(T / 2, 0) });
      await tick();
      expect(k.frames).toHaveLength(2);
      expect(Array.from(k.frames[0]?.data.subarray(0, 4) ?? [])).toEqual(ramp(2, 0));
      expect(Array.from(k.frames[1]?.data.subarray(0, 4) ?? [])).toEqual(ramp(2, T / 2));
      expect(k.frames.map((f) => f.startSample)).toEqual([0n, BigInt(T / 2)]);
      await s.stop();
    });
    it('rejects a queue depth outside 1 to 32', () => {
      expect(() => mk(new FakeUsb(), { transfersInFlight: 0 })).toThrow(/transfersInFlight/u);
      expect(() => mk(new FakeUsb(), { transfersInFlight: 33 })).toThrow(/transfersInFlight/u);
    });
  });

  describe('firmware counters', () => {
    const zero = { m0Count: 0, m4Count: 0, numShortfalls: 0, longestShortfall: 0, error: 0 };
    it('reports them unavailable on firmware that does not answer, never as zero', async () => {
      const u = new FakeUsb();
      const s = mk(u, { counterPollMs: 10_000 });
      await s.start(sink());
      expect(s.continuity).toMatchObject({
        countersSupported: false,
        deviceOverrunEvents: null,
        deviceSentBytes: null,
        deviceSentMinusHostBytes: null,
      });
      expect(await s.pollCounters()).toBe(false);
      await s.stop();
    });
    it('is not asked at all when polling is off', async () => {
      const u = new FakeUsb();
      u.m0 = { ...zero };
      const s = mk(u);
      await s.start(sink());
      expect(s.continuity.countersSupported).toBeNull();
      expect(u.ctl.some((c) => c.request === 41)).toBe(false);
      await s.stop();
    });
    it('counts an overrun, marks the stream, and keeps the longest size', async () => {
      const u = new FakeUsb();
      u.m0 = { ...zero };
      const s = mk(u, { counterPollMs: 10_000 });
      const k = sink();
      await s.start(k);
      expect(s.continuity).toMatchObject({ countersSupported: true, deviceOverrunEvents: 0, deviceLongestOverrunBytes: 0 });
      u.m0 = { ...zero, m0Count: 4096, m4Count: 1024, numShortfalls: 2, longestShortfall: 3072 };
      expect(await s.pollCounters()).toBe(true);
      expect(s.continuity).toMatchObject({
        deviceOverrunEvents: 2,
        deviceLongestOverrunBytes: 3072,
        deviceProducedBytes: 4096,
        deviceSentBytes: 1024,
      });
      expect(s.stats.deviceOverruns).toBe(2n);
      u.feed(full());
      await tick();
      expect(k.frames[0]?.events).toEqual([{ kind: 'loss', count: 'unknown', cause: 'overrun' }]);
      // the same reading again adds nothing
      await s.pollCounters();
      expect(s.stats.deviceOverruns).toBe(2n);
      await s.stop();
    });
    it('ignores stale counter values from the previous session at start', async () => {
      const u = new FakeUsb();
      // What the radio still reports in the first moment after receive starts: the last session's totals
      u.m0 = { m0Count: 3_000_000_000, m4Count: 3_000_000_000, numShortfalls: 7, longestShortfall: 9000, error: 0 };
      const s = mk(u, { counterPollMs: 10_000 });
      await s.start(sink());
      expect(s.continuity).toMatchObject({ deviceOverrunEvents: 0, deviceLongestOverrunBytes: 0, deviceSentBytes: 0 });
      expect(s.stats.deviceOverruns).toBe(0n);
      // By the next reading the radio has zeroed its counters for this session
      u.m0 = { ...zero };
      const stopping = s.stop();
      await tick();
      u.m0 = { ...zero, m0Count: T, m4Count: T };
      u.feed(full());
      await stopping;
      expect(s.continuity).toMatchObject({ deviceOverrunEvents: 0, deviceSentBytes: T, deviceSentMinusHostBytes: 0 });
    });
    it('sums byte counters across the 32-bit wrap', async () => {
      const u = new FakeUsb();
      u.m0 = { ...zero };
      const s = mk(u, { counterPollMs: 10_000 });
      await s.start(sink());
      u.m0 = { ...zero, m0Count: 0xffffff00, m4Count: 0xffffff00 };
      await s.pollCounters();
      u.m0 = { ...zero, m0Count: 0x100, m4Count: 0x80 };
      await s.pollCounters();
      expect(s.continuity.deviceProducedBytes).toBe(0x1_0000_0100);
      expect(s.continuity.deviceSentBytes).toBe(0x1_0000_0080);
      await s.stop();
    });
    it('counts a failed counter read without inventing a value', async () => {
      const u = new FakeUsb();
      u.m0 = { ...zero };
      const s = mk(u, { counterPollMs: 10_000 });
      await s.start(sink());
      u.m0 = null;
      expect(await s.pollCounters()).toBe(false);
      expect(s.continuity).toMatchObject({ counterReads: 0, counterReadFailures: 1, deviceOverrunEvents: 0 });
      u.m0 = { ...zero };
      await s.stop();
    });
    it('compares sent and received bytes only after the reads in flight have drained', async () => {
      for (const [sent, diff] of [
        [T, 0],
        [T + 512, 512],
        [T - 512, -512],
      ] as const) {
        const u = new FakeUsb();
        u.m0 = { ...zero };
        const s = mk(u, { counterPollMs: 10_000 });
        await s.start(sink());
        expect(s.continuity.deviceSentMinusHostBytes).toBeNull();
        const stopping = s.stop();
        await tick(); // the stop reads the overrun counter first, then stops queueing reads
        u.m0 = { ...zero, m0Count: sent, m4Count: sent };
        u.feed(full()); // the read in flight completes while the radio is still sending
        await stopping;
        expect(s.continuity).toMatchObject({ hostBytes: T, deviceSentBytes: sent, deviceSentMinusHostBytes: diff });
      }
    });
    it('does not count the overrun the radio makes while the last reads drain', async () => {
      const u = new FakeUsb();
      u.m0 = { ...zero };
      const s = mk(u, { counterPollMs: 10_000 });
      await s.start(sink());
      const stopping = s.stop();
      await tick();
      // Reads are no longer queued and the radio is still sending: it overruns. That is the stop, not a loss.
      u.m0 = { ...zero, m0Count: T + 4096, m4Count: T, numShortfalls: 1, longestShortfall: 4096 };
      u.feed(full());
      await stopping;
      expect(s.continuity).toMatchObject({ deviceOverrunEvents: 0, deviceLongestOverrunBytes: 0, deviceSentMinusHostBytes: 0 });
      expect(s.stats.deviceOverruns).toBe(0n);
    });
    it('still counts an overrun that happened just before the stop', async () => {
      const u = new FakeUsb();
      u.m0 = { ...zero };
      const s = mk(u, { counterPollMs: 10_000 });
      await s.start(sink());
      u.m0 = { ...zero, numShortfalls: 1, longestShortfall: 2048 };
      const stopping = s.stop();
      await tick();
      u.m0 = { ...zero, m0Count: T, m4Count: T, numShortfalls: 2, longestShortfall: 4096 };
      u.feed(full());
      await stopping;
      expect(s.continuity).toMatchObject({ deviceOverrunEvents: 1, deviceLongestOverrunBytes: 2048, deviceSentMinusHostBytes: 0 });
    });
    it('leaves the difference unknown when the reads in flight never complete, and still releases the device', async () => {
      const u = new FakeUsb();
      u.m0 = { ...zero };
      u.hangOnOff = true;
      const s = mk(u, { counterPollMs: 10_000 });
      await s.start(sink());
      await s.dispose();
      expect(s.continuity.deviceSentMinusHostBytes).toBeNull();
      expect(u.calls.slice(-2)).toEqual(['release0', 'close']);
    });
    it('polls on a timer while running and stops polling at stop', async () => {
      const u = new FakeUsb();
      u.m0 = { ...zero };
      const s = mk(u, { counterPollMs: 5 });
      await s.start(sink());
      await new Promise((r) => setTimeout(r, 40));
      expect(s.continuity.counterReads).toBeGreaterThan(2);
      const stopping = s.stop();
      await tick();
      u.feed(full());
      await stopping;
      const n = u.ctl.filter((c) => c.request === 41).length;
      await new Promise((r) => setTimeout(r, 25));
      expect(u.ctl.filter((c) => c.request === 41).length).toBe(n);
    });
  });

  it('dispose stops and closes the device; start then fails', async () => {
    const u = new FakeUsb();
    const s = mk(u);
    await s.start(sink());
    await s.dispose();
    expect(u.opened).toBe(false);
    expect(u.calls.at(-1)).toBe('close');
    expect(await code(() => s.start(sink()))).toBe('Disposed');
  });

  it('a thrown transfer fails the sink and resolves completed', async () => {
    const u = new FakeUsb();
    u.throwOnTransfer = true;
    const k = sink();
    const s = mk(u);
    await s.start(k);
    await s.completed;
    expect(k.error?.code).toBe('SourceFailed');
    expect(k.error?.message).toContain('unplugged');
    await s.stop();
  });

  it('a rejected gain write fails start and releases the device', async () => {
    const u = new FakeUsb();
    u.lnaReply = 0;
    const s = mk(u);
    expect(await code(() => s.start(sink()))).toBe('SourceFailed');
    expect(u.calls).toContain('release0');
    expect(u.ctl.some((c) => c.request === 1 && c.value === 1)).toBe(false);
  });
});
