// A simulated RTL2832U with a tuner, and what the RTL-SDR tests share.
import type { DspError, IqFrame } from '@rftk/dsp-types';
import { expect } from 'vitest';
import { type IqSink, RtlsdrWebusbSource, r82xxBitrev, type UsbControlSetup, type UsbDeviceLike } from '../src/index.js';

/** One register access as the RTL2832U sees it, decoded from wValue/wIndex the way the chip does. */
export type Op =
  | { kind: 'block'; dir: 'w' | 'r'; block: number; addr: number; data: number[] }
  | { kind: 'demod'; dir: 'w' | 'r'; page: number; addr: number; data: number[] }
  | { kind: 'i2c'; dir: 'w' | 'r'; addr: number; data: number[] };
export type Xfer = { status: string; bytes?: number[] | number };

/**
 * Models the RTL2832U control interface: USB and system register blocks (wIndex = block << 8, | 0x10 to write), demod
 * pages (wValue = addr << 8 | 0x20, wIndex = page, | 0x10 to write) and the I2C bus (block 6, wValue = 7-bit-shifted
 * address) with an R820T behind the repeater. The tuner answers only while demod page 1 register 0x01 is 0x18.
 */
export const fakes: FakeRtl[] = [];
/** Every fake created in the file; afterEach asserts that none of them ever saw a GPIO bit driven high or an EEPROM write. */
/** The after-each check: everything the fake saw that a receive-only driver must never cause. Empty means clean. */
export function fakeViolations(f: FakeRtl): string[] {
  return [...f.highGpioWrites, ...f.eepromWrites.map((a) => `EEPROM write at ${a}`)];
}
export class FakeRtl implements UsbDeviceLike {
  /** Writes that left a GPIO pin (GPD cleared, GPOE set) with GPO high, or that wrote a nonzero GPO. Must stay empty. */
  highGpioWrites: string[] = [];
  /** Writes to I2C addresses 0xa0 to 0xaf (the EEPROM). Must stay empty. */
  eepromWrites: number[] = [];
  /** Every write as `block:addr=bytes`, in order. */
  writeLog: string[] = [];
  /** Reads of these wValues stall. */
  failReadValues = new Set<number>();
  /** Reads of these wValues stall this many more times, then work. */
  failReadNext = new Map<number, number>();
  /** GPIO bits that may go high all the same: bit 5 on a Blog V4. */
  mayGoHigh = 0;
  constructor() {
    fakes.push(this);
  }
  private drivenHigh(): number {
    const g = (a: number) => this.block.get(`2:${a}`) ?? 0;
    return g(0x3001) & g(0x3003) & ~g(0x3004) & ~this.mayGoHigh & 0xff;
  }
  opened = false;
  configuration: unknown = null;
  vendorId = 0x0bda;
  productId = 0x2838;
  manufacturerName: string | undefined;
  productName = 'KerberosSDR';
  serialNumber = '001';
  calls: string[] = [];
  ops: Op[] = [];
  block = new Map<string, number>([
    ['2:12292', 0xff], // GPD 0x3004: all inputs at power-up
    ['2:12291', 0x00], // GPOE 0x3003
    ['2:12289', 0x00], // GPO 0x3001
  ]);
  demod = new Map<string, number>();
  /** R820T register file as written. */
  tuner = new Array<number>(64).fill(0);
  tunerAddr: number | null = 0x34;
  /** Status bytes the tuner reports (true bit order); the fake sends them bit-reversed like the chip. */
  lock = true;
  vcoFineTune = 2;
  calCode = 0x08;
  failValue: number | null = null;
  script: Xfer[] = [];
  halts: number[] = [];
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
  async clearHalt(_dir: 'in' | 'out', ep: number) {
    this.halts.push(ep);
  }
  private repeaterOn(): boolean {
    return this.demod.get('1:1') === 0x18;
  }
  async controlTransferOut(s: UsbControlSetup, data?: BufferSource) {
    expect(s.request).toBe(0);
    expect(s.requestType).toBe('vendor');
    expect(s.recipient).toBe('device');
    const d = data ? Array.from(new Uint8Array(data as ArrayBuffer)) : [];
    if (this.failValue === s.value) return { status: 'stall' };
    if (s.index >= 0x100) {
      expect(s.index & 0xff).toBe(0x10);
      const block = s.index >> 8;
      this.writeLog.push(`${block}:${s.value.toString(16)}=${d.join(',')}`);
      if (block === 6 && (s.value & 0xf0) === 0xa0) this.eepromWrites.push(s.value);
      if (block === 6) {
        this.ops.push({ kind: 'i2c', dir: 'w', addr: s.value, data: d });
        if (s.value !== this.tunerAddr || !this.repeaterOn()) return { status: 'stall' };
        const reg = d[0] as number;
        for (let i = 1; i < d.length; i++) this.tuner[reg + i - 1] = d[i] as number;
        return { status: 'ok', bytesWritten: d.length };
      }
      this.ops.push({ kind: 'block', dir: 'w', block, addr: s.value, data: d });
      const before = this.drivenHigh();
      // Like the chip, a multi-byte write lands byte by byte in consecutive registers, so a spill into GPO is visible.
      for (let i = 0; i < d.length; i++) {
        const addr = s.value + i;
        const byte = d[i] as number;
        if (block === 2 && addr === 0x3001) {
          const gpoBefore = this.block.get('2:12289') ?? 0;
          // Any write that sets bit 0, or any bit that was low, is "driving a GPIO high".
          if ((byte & 1) !== 0 || (byte & ~gpoBefore & ~this.mayGoHigh & 0xff) !== 0)
            this.highGpioWrites.push(`GPO=${byte} over ${gpoBefore}`);
        }
        this.block.set(`${block}:${addr}`, byte);
      }
      if (this.drivenHigh() & ~before) this.highGpioWrites.push(`drive high after ${block}:${s.value.toString(16)}`);
      return { status: 'ok', bytesWritten: d.length };
    }
    expect(s.value & 0xff).toBe(0x20);
    expect(s.index & 0xf0).toBe(0x10);
    const page = s.index & 0x0f;
    const addr = s.value >> 8;
    this.ops.push({ kind: 'demod', dir: 'w', page, addr, data: d });
    this.demod.set(`${page}:${addr}`, d.length === 2 ? ((d[0] as number) << 8) | (d[1] as number) : (d[0] as number));
    return { status: 'ok', bytesWritten: d.length };
  }
  async controlTransferIn(s: UsbControlSetup, length: number) {
    const dv = (b: number[]) => new DataView(Uint8Array.from(b).buffer);
    if (this.failValue === s.value) return { status: 'stall' };
    if (this.failReadValues.has(s.value)) return { status: 'stall' };
    const left = this.failReadNext.get(s.value) ?? 0;
    if (left > 0) {
      this.failReadNext.set(s.value, left - 1);
      return { status: 'stall' };
    }
    if (s.index >= 0x100) {
      expect(s.index & 0xff).toBe(0);
      const block = s.index >> 8;
      if (block === 6) {
        this.ops.push({ kind: 'i2c', dir: 'r', addr: s.value, data: [] });
        if (s.value !== this.tunerAddr || !this.repeaterOn()) return { status: 'stall' };
        const truth = [0x69, 0x00, this.lock ? 0x40 : 0x00, 0x00, (this.vcoFineTune << 4) | this.calCode];
        // Register 0 is the chip ID as it appears on the wire (librtlsdr compares it unreversed); the rest go LSB first.
        const wire = truth.map((v, i) => (i === 0 ? v : r82xxBitrev(v)));
        return { status: 'ok', data: dv(wire.slice(0, length)) };
      }
      this.ops.push({ kind: 'block', dir: 'r', block, addr: s.value, data: [] });
      return { status: 'ok', data: dv([this.block.get(`${block}:${s.value}`) ?? 0, 0].slice(0, length)) };
    }
    const page = s.index & 0x0f;
    this.ops.push({ kind: 'demod', dir: 'r', page, addr: s.value >> 8, data: [] });
    return { status: 'ok', data: dv([0, 0].slice(0, length)) };
  }
  feed(x: Xfer) {
    const w = this.waiters.shift();
    if (!w) return void this.script.push(x);
    const b = typeof x.bytes === 'number' ? new Array(x.bytes).fill(127) : (x.bytes ?? []);
    w({ status: x.status, data: x.bytes === undefined ? undefined : new DataView(Uint8Array.from(b).buffer) });
  }
  async transferIn(ep: number) {
    expect(ep).toBe(1);
    this.calls.push('xfer');
    const x = this.script.shift();
    if (!x)
      return new Promise<{ status: string; data?: DataView | undefined }>((r, reject) => {
        this.waiters.push(r);
        this.cancels.push(reject);
      });
    const b = typeof x.bytes === 'number' ? new Array(x.bytes).fill(127) : (x.bytes ?? []);
    return { status: x.status, data: x.bytes === undefined ? undefined : new DataView(Uint8Array.from(b).buffer) };
  }
  demodWrites(page: number, addr: number): number[] {
    return this.ops.flatMap((o) => (o.kind === 'demod' && o.dir === 'w' && o.page === page && o.addr === addr ? [this.val(o.data)] : []));
  }
  blockWrites(block: number, addr: number): number[] {
    return this.ops.flatMap((o) => (o.kind === 'block' && o.dir === 'w' && o.block === block && o.addr === addr ? [this.val(o.data)] : []));
  }
  private val(d: number[]): number {
    return d.length === 2 ? ((d[0] as number) << 8) | (d[1] as number) : (d[0] as number);
  }
}

export function sink(pressure: 'ok' | 'full' = 'ok') {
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
export const tick = () => new Promise<void>((r) => setTimeout(r, 5));
export const settle = async (u: FakeRtl) => {
  for (let i = 0; i < 20 && u.script.length; i++) await tick();
  await tick();
};
export const T = 512;
export const mk = (u: FakeRtl, o: object = {}) =>
  new RtlsdrWebusbSource(u, { centerFrequencyHz: 100_000_000, transferBytes: T, transfersInFlight: 1, ...o });
export const DEMOD_IF = (u: FakeRtl) => [u.demod.get('1:25'), u.demod.get('1:26'), u.demod.get('1:27')];
