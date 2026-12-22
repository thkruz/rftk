import type { DspError, IqFrame } from '@rftk/dsp-types';
import fc from 'fast-check';
import { afterEach, describe, expect, it } from 'vitest';
import {
  assertReceiveOnlyWrite,
  type IqSink,
  RTLSDR_R820T_GAINS_DB,
  RTLSDR_USB_FILTERS,
  RtlsdrWebusbSource,
  r82xxBitrev,
  rtlsdrResamplerRatio,
  snapR820tGainDb,
  type UsbControlSetup,
  type UsbDeviceLike,
} from '../src/index.js';
import { code } from './util.js';

/** One register access as the RTL2832U sees it, decoded from wValue/wIndex the way the chip does. */
type Op =
  | { kind: 'block'; dir: 'w' | 'r'; block: number; addr: number; data: number[] }
  | { kind: 'demod'; dir: 'w' | 'r'; page: number; addr: number; data: number[] }
  | { kind: 'i2c'; dir: 'w' | 'r'; addr: number; data: number[] };
type Xfer = { status: string; bytes?: number[] | number };

/**
 * Models the RTL2832U control interface: USB and system register blocks (wIndex = block << 8, | 0x10 to write), demod
 * pages (wValue = addr << 8 | 0x20, wIndex = page, | 0x10 to write) and the I2C bus (block 6, wValue = 7-bit-shifted
 * address) with an R820T behind the repeater. The tuner answers only while demod page 1 register 0x01 is 0x18.
 */
const fakes: FakeRtl[] = [];
/** Every fake created in the file; afterEach asserts that none of them ever saw a GPIO bit driven high or an EEPROM write. */
/** The after-each check: everything the fake saw that a receive-only driver must never cause. Empty means clean. */
function fakeViolations(f: FakeRtl): string[] {
  return [...f.highGpioWrites, ...f.eepromWrites.map((a) => `EEPROM write at ${a}`)];
}
afterEach(() => {
  for (const f of fakes.splice(0)) expect(fakeViolations(f)).toEqual([]);
});

class FakeRtl implements UsbDeviceLike {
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
  constructor() {
    fakes.push(this);
  }
  private drivenHigh(): number {
    const g = (a: number) => this.block.get(`2:${a}`) ?? 0;
    return g(0x3001) & g(0x3003) & ~g(0x3004) & 0xff;
  }
  opened = false;
  configuration: unknown = null;
  vendorId = 0x0bda;
  productId = 0x2838;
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
          if ((byte & 1) !== 0 || (byte & ~gpoBefore & 0xff) !== 0) this.highGpioWrites.push(`GPO=${byte} over ${gpoBefore}`);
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
const settle = async (u: FakeRtl) => {
  for (let i = 0; i < 20 && u.script.length; i++) await tick();
  await tick();
};
const T = 512;
const mk = (u: FakeRtl, o: object = {}) =>
  new RtlsdrWebusbSource(u, { centerFrequencyHz: 100_000_000, transferBytes: T, transfersInFlight: 1, ...o });
const DEMOD_IF = (u: FakeRtl) => [u.demod.get('1:25'), u.demod.get('1:26'), u.demod.get('1:27')];

describe('RtlsdrWebusbSource', () => {
  it('exports the USB filters, the R820T gain table and the bit reversal', () => {
    expect(RTLSDR_USB_FILTERS).toEqual([
      { vendorId: 0x0bda, productId: 0x2838 },
      { vendorId: 0x0bda, productId: 0x2832 },
    ]);
    expect(RTLSDR_R820T_GAINS_DB.length).toBe(29);
    expect(RTLSDR_R820T_GAINS_DB[0]).toBe(0);
    expect(RTLSDR_R820T_GAINS_DB[28]).toBe(49.6);
    expect(r82xxBitrev(0x01)).toBe(0x80);
    expect(r82xxBitrev(0x40)).toBe(0x02);
    expect(r82xxBitrev(0x96)).toBe(0x69);
  });

  it('initialises the baseband in librtlsdr order', async () => {
    const u = new FakeRtl();
    const s = mk(u);
    await s.start(sink());
    expect(u.calls.slice(0, 3)).toEqual(['open', 'select1', 'claim0']);
    const writes = u.ops.filter((o) => o.dir === 'w');
    // dummy write, then rtlsdr_init_baseband: USB_SYSCTL, EPA_MAXPKT (2 bytes, MSB first), EPA_CTL, DEMOD_CTL_1, DEMOD_CTL
    expect(writes.slice(0, 6)).toEqual([
      { kind: 'block', dir: 'w', block: 1, addr: 0x2000, data: [0x09] },
      { kind: 'block', dir: 'w', block: 1, addr: 0x2000, data: [0x09] },
      { kind: 'block', dir: 'w', block: 1, addr: 0x2158, data: [0x00, 0x02] },
      { kind: 'block', dir: 'w', block: 1, addr: 0x2148, data: [0x10, 0x02] },
      { kind: 'block', dir: 'w', block: 2, addr: 0x300b, data: [0x22] },
      { kind: 'block', dir: 'w', block: 2, addr: 0x3000, data: [0xe8] },
    ]);
    // soft reset, inversion off, then the 16-bit write of 0x16
    expect(writes.slice(6, 10)).toEqual([
      { kind: 'demod', dir: 'w', page: 1, addr: 0x01, data: [0x14] },
      { kind: 'demod', dir: 'w', page: 1, addr: 0x01, data: [0x10] },
      { kind: 'demod', dir: 'w', page: 1, addr: 0x15, data: [0x00] },
      { kind: 'demod', dir: 'w', page: 1, addr: 0x16, data: [0x00, 0x00] },
    ]);
    // FIR (fir_default): int8 -54 -36 -41 -40 -32 -14 14 53 as bytes, then int12 pairs packed (a>>4, a<<4 | b>>8, b):
    // 101,156 -> 06 50 9c; 215,273 -> 0d 71 11; 327,372 -> 14 71 74; 404,421 -> 19 41 a5
    const fir = Array.from({ length: 20 }, (_, i) => u.demodWrites(1, 0x1c + i)[0]);
    expect(fir).toEqual([
      0xca, 0xdc, 0xd7, 0xd8, 0xe0, 0xf2, 0x0e, 0x35, 0x06, 0x50, 0x9c, 0x0d, 0x71, 0x11, 0x14, 0x71, 0x74, 0x19, 0x41, 0xa5,
    ]);
    expect(u.demodWrites(0, 0x19)).toEqual([0x05]); // SDR mode, DAGC off; RTL AGC never enabled
    expect(u.demodWrites(1, 0x93)).toEqual([0xf0]);
    expect(u.demodWrites(1, 0x94)).toEqual([0x0f]);
    expect(u.demodWrites(0, 0x61)).toEqual([0x60]);
    expect(u.demodWrites(0, 0x06)).toEqual([0x80]);
    expect(u.demodWrites(1, 0xb1)).toEqual([0x1b, 0x1a]); // zero-IF on in init, off for the R820T
    expect(u.demodWrites(0, 0x0d)).toEqual([0x83]);
    expect(u.demodWrites(0, 0x08)).toEqual([0x4d]);
    expect(u.demodWrites(1, 0x15)).toEqual([0x00, 0x01]); // spectrum inversion on for the R820T
    // every demod write is followed by the dummy read of page 0x0a register 0x01
    u.ops.forEach((o, i) => {
      if (o.kind === 'demod' && o.dir === 'w') expect(u.ops[i + 1]).toEqual({ kind: 'demod', dir: 'r', page: 0x0a, addr: 0x01, data: [] });
    });
    expect(s.tuner).toBe('r820t');
    expect(s.info.format).toBe('cu8');
    await s.dispose();
  });

  it('probes the R820T at I2C 0x34 with the repeater on and writes the init array in 7-byte chunks', async () => {
    const u = new FakeRtl();
    const s = mk(u);
    await s.start(sink());
    const i2c = u.ops.filter((o) => o.kind === 'i2c');
    expect(i2c[0]).toEqual({ kind: 'i2c', dir: 'w', addr: 0x34, data: [0x00] });
    expect(i2c[1]).toEqual({ kind: 'i2c', dir: 'r', addr: 0x34, data: [] });
    // r82xx_init: 30 bytes from register 0x05 (27 table values plus three zeros), max_i2c_msg_len 8 -> 7 data bytes per transfer
    expect(i2c.slice(2, 7).map((o) => o.data)).toEqual([
      [0x05, 0x83, 0x30, 0x75, 0xc0, 0x40, 0xd6, 0x6c],
      [0x0c, 0xf5, 0x63, 0x75, 0x68, 0x6c, 0x83, 0x80],
      [0x13, 0x00, 0x0f, 0x00, 0xc0, 0x30, 0x48, 0xcc],
      [0x1a, 0x60, 0x00, 0x54, 0xae, 0x4a, 0xc0, 0x00],
      [0x21, 0x00, 0x00],
    ]);
    // r82xx_set_tv_standard: version, filter calibration code into 0x0a (filt_q 0x10 | cal 0x08 under mask 0x1f); the
    // later r82xx_set_bandwidth for a 2.048 MHz bandwidth clears bit 4 (reg_0a = 0x00 under mask 0x10), leaving 0x08
    expect(u.tuner[0x13]! & 0x3f).toBe(49);
    expect(u.tuner[0x0a]! & 0x1f).toBe(0x08);
    // rtlsdr_set_tuner_gain leaves the repeater on (its repeater-off call is commented out in librtlsdr), so start ends on
    expect(u.demod.get('1:1')).toBe(0x18);
    await s.dispose();
  });

  it('2.048 MS/s at 100 MHz: IF, resampler and PLL registers', async () => {
    const u = new FakeRtl();
    const s = mk(u, { sampleRateHz: 2_048_000, centerFrequencyHz: 100_000_000 });
    await s.start(sink());
    // r82xx_set_bandwidth(2048000): not > 2.43 MHz; not > 2.05 MHz -> 0x0b |= 0x20, IF 2.3 MHz; > 1.7 MHz -> bw 1.698 MHz,
    // IF 2.65 MHz, real 350 kHz; first LPF below 1.698 MHz is index 1 -> i = 0, 0x0b |= 15, real += 1.7 MHz = 2.05 MHz;
    // IF = 2.65 - 1.025 = 1.625 MHz.
    expect(s.info.hardware?.ifFrequencyHz).toBe(1_625_000);
    // demod IF: -(1.625e6 x 2^22 / 28.8e6) = -236657.78 -> -236657 = 0xfffc638f -> 0x3c (bits 21:16 & 0x3f), 0x63, 0x8f
    expect(DEMOD_IF(u)).toEqual([0x3c, 0x63, 0x8f]);
    // init_baseband clears 0x16..0x1b, then the R820T init sets the 3.57 MHz IF:
    // -(3.57e6 x 2^22 / 28.8e6) = -519918.9 -> -519918 = 0xfff81112 -> 0x38, 0x11, 0x12
    expect(u.demodWrites(1, 0x19)).toEqual([0x00, 0x38, 0x3c]);
    expect(u.demodWrites(1, 0x1a)).toEqual([0x00, 0x11, 0x63]);
    expect(u.demodWrites(1, 0x1b)).toEqual([0x00, 0x12, 0x8f]);
    // rsamp_ratio = 28.8e6 x 2^22 / 2.048e6 = 14.0625 x 4194304 = 58982400 = 0x03840000
    expect(u.demodWrites(1, 0x9f)).toEqual([0x0384]);
    expect(u.demodWrites(1, 0xa1)).toEqual([0x0000]);
    expect(u.demodWrites(1, 0x3f)).toEqual([0]); // ppm 0
    expect(s.info.sampleRateHz).toBe(2_048_000);
    // LO = 100 MHz + 1.625 MHz = 101.625 MHz. mix_div: 101625 kHz x 32 = 3252000 is the first in [1770000, 3540000) ->
    // mix_div 32, div_num 4 (32->16->8->4->2); vco_fine_tune 2 == vco_power_ref 2, unchanged -> 0x10[7:5] = 4 -> 0x80.
    expect(u.tuner[0x10]! & 0xe0).toBe(0x80);
    // vco = 101.625e6 x 32 = 3252e6; nint = floor(3252e6 / 57.6e6) = 56; vco_fra = (3252e6 - 3225.6e6) / 1000 = 26400 kHz;
    // ni = (56 - 13) / 4 = 10, si = 56 - 40 - 13 = 3 -> 0x14 = 10 + (3 << 6) = 0xca
    expect(u.tuner[0x14]).toBe(0xca);
    // sdm: at n_sdm = N the step is 57600 / N kHz and adds 65536 / N. Steps taken at N = 4 (14400), 8 (7200), 16 (3600),
    // 64 (900), 256 (225), 1024 (56), 4096 (14), 16384 (3), 32768 (1): 16384 + 8192 + 4096 + 1024 + 256 + 64 + 16 + 4 + 2
    // = 30038 = 0x7556 (30038 / 65536 x 57600 = 26400.5 kHz)
    expect(u.tuner[0x16]).toBe(0x75);
    expect(u.tuner[0x15]).toBe(0x56);
    expect(u.tuner[0x12]! & 0x08).toBe(0); // pw_sdm on (fractional part present)
    // set_mux for 101 MHz: the 100 MHz row, tf_c 0x34, open_d 0 (reg 0x17 bit 3 clear)
    expect(u.tuner[0x1b]).toBe(0x34);
    expect(u.tuner[0x17]! & 0x08).toBe(0);
    expect(s.pllLocked).toBe(true);
    expect(u.tuner[0x1a]! & 0x08).toBe(0x08); // autotune 8 kHz after lock
    await s.dispose();
  });

  it('2.4 MS/s at 433.92 MHz: IF, resampler and PLL registers', async () => {
    const u = new FakeRtl();
    const s = mk(u, { sampleRateHz: 2_400_000, centerFrequencyHz: 433_920_000 });
    await s.start(sink());
    // bandwidth 2.4 MHz: > 2.05 MHz -> bw 2.02 MHz, IF 2.68 MHz, real 380 kHz; > 1.7 MHz -> bw 1.67 MHz, IF 3.03 MHz,
    // real 730 kHz; LPF index 0 (1.7 MHz) -> real 2.43 MHz; IF = 3.03 - 1.215 = 1.815 MHz
    expect(s.info.hardware?.ifFrequencyHz).toBe(1_815_000);
    // -(1.815e6 x 2^22 / 28.8e6) = -264328.53 -> -264328 = 0xfffbf778 -> 0x3b, 0xf7, 0x78
    expect(DEMOD_IF(u)).toEqual([0x3b, 0xf7, 0x78]);
    // rsamp_ratio = 12 x 4194304 = 50331648 = 0x03000000
    expect(u.demodWrites(1, 0x9f)).toEqual([0x0300]);
    expect(u.demodWrites(1, 0xa1)).toEqual([0x0000]);
    // LO = 435.735 MHz; x 8 = 3485880 kHz -> mix_div 8, div_num 2 -> 0x40
    expect(u.tuner[0x10]! & 0xe0).toBe(0x40);
    // vco 3485.88e6; nint = 60 (60 x 57.6 = 3456); vco_fra 29880 kHz; ni = 47 / 4 = 11, si = 60 - 44 - 13 = 3 -> 0xcb
    expect(u.tuner[0x14]).toBe(0xcb);
    // sdm steps at N = 2 (28800, +32768), 64 (900, +1024), 512 (112, +128), 1024 (56, +64), 8192 (7, +8), 16384 (3, +4),
    // 32768 (1, +2) = 33998 = 0x84ce (33998 / 65536 x 57600 = 29880.7 kHz)
    expect(u.tuner[0x16]).toBe(0x84);
    expect(u.tuner[0x15]).toBe(0xce);
    // 435 MHz uses the 310 MHz row: rf_mux_ploy 0x41 under mask 0xc3, tf_c 0
    expect(u.tuner[0x1b]).toBe(0x00);
    expect(u.tuner[0x1a]! & 0xc3).toBe(0x41);
    await s.dispose();
  });

  it('resampler ratios outside the exact rates', () => {
    // 3.0 MS/s: 28.8e6 x 2^22 / 3e6 = 40265318.4 -> 40265318 & ~3 = 40265316 -> 3e6 x 40265318.4 / 40265316 = 3000000.1788
    const r3 = rtlsdrResamplerRatio(3_000_000);
    expect(r3.ratio).toBe(40265316);
    expect(r3.realRateHz).toBeCloseTo(3_000_000.1788, 3);
    // 250 kS/s: 483183820 = 0x1ccccccc; & 0x0ffffffc = 0x0ccccccc; bit 27 set -> real ratio 0x1ccccccc -> 250000.0004
    const r250 = rtlsdrResamplerRatio(250_000);
    expect(r250.ratio).toBe(0x0ccccccc);
    expect(r250.realRateHz).toBeCloseTo(250_000.0004, 3);
  });

  it('ppm correction writes the sample-rate offset and corrects the crystal', async () => {
    const u = new FakeRtl();
    const s = mk(u, { ppm: 10 });
    await s.start(sink());
    // offs = trunc(10 x -1 x 2^24 / 1e6) = trunc(-167.77) = -167 = 0xff59 -> 0x3f = 0x59, 0x3e = 0xff & 0x3f = 0x3f
    expect(u.demodWrites(1, 0x3f)).toEqual([0x59]);
    expect(u.demodWrites(1, 0x3e)).toEqual([0x3f]);
    // corrected crystal 28800288: IF 1.625 MHz -> -(1.625e6 x 2^22 / 28800288) = -236655.41 -> -236655 = 0xfffc6391
    expect(DEMOD_IF(u)).toEqual([0x3c, 0x63, 0x91]);
    await s.dispose();
  });

  describe('gain', () => {
    it('snaps to the nearest table step', async () => {
      expect(snapR820tGainDb(20)).toBe(19.7);
      expect(snapR820tGainDb(21)).toBe(20.7);
      expect(snapR820tGainDb(100)).toBe(49.6);
      expect(snapR820tGainDb(-5)).toBe(0);
      expect(await code(() => snapR820tGainDb(Number.NaN))).toBe('InvalidParameter');
    });

    it('auto: LNA and mixer AGC on, VGA fixed at 0x0b', async () => {
      const u = new FakeRtl();
      const s = mk(u);
      await s.start(sink());
      expect(u.tuner[0x05]! & 0x10).toBe(0);
      expect(u.tuner[0x07]! & 0x10).toBe(0x10);
      expect(u.tuner[0x0c]! & 0x9f).toBe(0x0b);
      expect(s.info.hardware?.tunerGainDb).toBe('auto');
      await s.dispose();
    });

    it('manual 21 dB snaps to 20.7 and sets LNA index 6, mixer index 6', async () => {
      const u = new FakeRtl();
      const s = mk(u, { tunerGainDb: 21 });
      const sk = sink();
      await s.start(sk);
      // 207 tenths: 9+5+13+10+40+10+38+19+13+9+31+10 = 207 after six LNA and six mixer steps
      expect(u.tuner[0x05]! & 0x1f).toBe(0x10 | 6);
      expect(u.tuner[0x07]! & 0x1f).toBe(6);
      expect(u.tuner[0x0c]! & 0x9f).toBe(0x08);
      expect(s.info.hardware?.tunerGainDb).toBe(20.7);
      // live change back to auto emits a gain-change event on the next frame
      await s.setGain({ tunerGainDb: 'auto' });
      expect(u.tuner[0x05]! & 0x10).toBe(0);
      u.feed({ status: 'ok', bytes: T });
      await settle(u);
      expect((sk.frames[0]?.events ?? []).map((e) => e.kind)).toEqual(['gain-change']);
      await s.dispose();
    });
  });

  describe('receive-only GPIO and EEPROM guard', () => {
    const GPO = 0x3001;
    const GPOE = 0x3003;
    const GPD = 0x3004;
    const SYS = (value: number) => 0x0210 + 0 * value;
    const w = (v: number[]) => Uint8Array.from(v);

    it('has no way to ask for the bias tee: setGpio is gone and forceBiasTeeOff only drives it off', async () => {
      const u = new FakeRtl();
      const s = mk(u);
      expect('setGpio' in s).toBe(false);
      await expect(s.forceBiasTeeOff()).rejects.toMatchObject({ code: 'UnsupportedOperation' }); // stopped: a clear error, nothing sent
      expect(u.ops.length).toBe(0);
      expect(s.info.hardware?.biasTeeForcedOff).toBe('not-checked');
      await s.start(sink());
      expect(u.blockWrites(2, GPO)).toEqual([]); // observed off: no GPIO write at all
      expect(s.biasTeeObserved).toBe('off');
      expect(s.info.hardware?.biasTeeObserved).toBe('off');
      expect(s.info.hardware?.biasTeeForcedOff).toBe('not-needed');
      await s.forceBiasTeeOff();
      expect(u.blockWrites(2, GPO)).toEqual([0x00]);
      await s.dispose();
      expect(u.blockWrites(2, GPO).every((v) => v === 0)).toBe(true);
    });

    it('the low-level guard refuses hand-built high GPIO writes and EEPROM writes, direct and through ctlOut', async () => {
      const refuse = (value: number, data: number[], known: number | null) =>
        expect(() => assertReceiveOnlyWrite(value, SYS(value), w(data), known)).toThrow(/receive-only|enable|direction|GPIO/u);
      refuse(GPO, [0x01], null);
      refuse(GPO, [0x01], 0x00);
      refuse(GPO, [0xff], 0x01);
      refuse(GPO, [0x04], 0x01); // a new high bit even when another is already high
      refuse(GPOE, [0x01], null); // output enable with GPO unknown
      refuse(GPOE, [0x01], 0x01); // output enable on a pin that is high
      refuse(GPD, [0xfe], null); // direction output (bit cleared) with GPO unknown
      refuse(GPD, [0xfe], 0x01);
      refuse(0x3000, [0x00, 0x01], null); // 16-bit write at DEMOD_CTL spills into GPO
      refuse(GPO, [0x01, 0x00], 0x00);
      // allowed: off writes, input directions, unrelated registers
      expect(() => assertReceiveOnlyWrite(GPO, SYS(GPO), w([0x00]), null)).not.toThrow();
      expect(() => assertReceiveOnlyWrite(GPO, SYS(GPO), w([0x04]), 0x04)).not.toThrow(); // keeping an observed bit is not a new high
      expect(() => assertReceiveOnlyWrite(GPO, SYS(GPO), w([0x05]), 0x05)).toThrow(/high/u); // but bit 0 is never written high
      expect(() => assertReceiveOnlyWrite(GPO, SYS(GPO), w([0x04]), 0x05)).not.toThrow(); // clearing only bit 0 passes
      expect(() => assertReceiveOnlyWrite(GPOE, SYS(GPOE), w([0x01]), 0x00)).not.toThrow();
      expect(() => assertReceiveOnlyWrite(GPOE, SYS(GPOE), w([0x00]), null)).not.toThrow();
      expect(() => assertReceiveOnlyWrite(GPD, SYS(GPD), w([0xff]), null)).not.toThrow();
      expect(() => assertReceiveOnlyWrite(0x300b, SYS(0), w([0x22]), null)).not.toThrow();
      for (const a of [0xa0, 0xa1, 0xa2, 0xaf]) expect(() => assertReceiveOnlyWrite(a, 0x0610, w([0, 1]), 0)).toThrow(/EEPROM/u);
      expect(() => assertReceiveOnlyWrite(0x34, 0x0610, w([0x05]), 0)).not.toThrow(); // the tuner
      // only the I2C block holds the EEPROM, only the system block holds the GPIO registers
      expect(() => assertReceiveOnlyWrite(0xa0, 0x0110, w([0x01]), 0)).not.toThrow();
      expect(() => assertReceiveOnlyWrite(0xa0, 0x0010, w([0x01]), 0)).not.toThrow();
      for (const reg of [GPO, GPOE]) expect(() => assertReceiveOnlyWrite(reg, 0x0110, w([0x01]), null)).not.toThrow();
      expect(() => assertReceiveOnlyWrite(GPD, 0x0610, w([0x00]), null)).not.toThrow();
      expect(() => assertReceiveOnlyWrite(GPOE, 0x0210, w([0x01]), 0x01)).toThrow(/output-enable/u);
      expect(() => assertReceiveOnlyWrite(GPD, 0x0210, w([0xfe]), 0x01)).toThrow(/direction/u);
      for (const [reg, data, known] of [
        [GPO, 0x01, 0x00],
        [GPOE, 0x01, 0x01],
        [GPD, 0xfe, 0x01],
        [0xa0, 0x00, 0x00],
      ] as const) {
        const index = reg === 0xa0 ? 0x0610 : 0x0210;
        let err: unknown;
        try {
          assertReceiveOnlyWrite(reg, index, w([data]), known);
        } catch (e) {
          err = e;
        }
        expect(err).toMatchObject({ code: 'UnsupportedOperation' });
      }
      // through the driver's own write function, with the fake counting what reaches the bus
      const u = new FakeRtl();
      const s = mk(u);
      await s.start(sink());
      const priv = s as unknown as { ctlOut(v: number, i: number, d: Uint8Array): Promise<void> };
      await expect(priv.ctlOut(GPO, 0x0210, w([0x01]))).rejects.toMatchObject({ code: 'UnsupportedOperation' });
      await expect(priv.ctlOut(0xa0, 0x0610, w([0x00, 0x01]))).rejects.toMatchObject({ code: 'UnsupportedOperation' });
      expect(u.writeLog.filter((l) => l.startsWith('2:3001=1') || l.startsWith('6:a0'))).toEqual([]);
      await s.dispose();
    });

    it('attach with GPO 0 high reports on, drives it off and the write log shows only off writes', async () => {
      const u = new FakeRtl();
      u.block.set('2:12289', 0x01); // GPO bit 0 high
      u.block.set('2:12291', 0x01); // GPOE: driven by someone else
      u.block.set('2:12292', 0xfe);
      const s = mk(u);
      await s.start(sink());
      expect(s.biasTeeObserved).toBe('on');
      expect(s.info.hardware?.biasTeeObserved).toBe('on');
      expect(s.info.hardware?.biasTeeForcedOff).toBe('verified');
      expect(u.blockWrites(2, GPO)).toEqual([0x00]);
      expect(u.block.get('2:12289')).toBe(0);
      expect(u.writeLog.filter((l) => l.startsWith('2:3001'))).toEqual(['2:3001=0']);
      await s.dispose();
    });

    it('attach with GPO 0 high but not an output still drives it low and enables the output only after GPO is low', async () => {
      const u = new FakeRtl();
      u.block.set('2:12289', 0x01);
      const s = mk(u);
      await s.start(sink());
      const gpioOrder = u.writeLog.filter((l) => /^2:(3001|3003|3004)=/u.test(l));
      expect(gpioOrder).toEqual(['2:3001=0', '2:3004=254', '2:3003=1']);
      await s.dispose();
    });

    const priv = (s: RtlsdrWebusbSource) =>
      s as unknown as { ctlOut(v: number, i: number, d: Uint8Array): Promise<void>; gpoKnown: number | null };
    /** Counts GPO reads (wValue 0x3001, wIndex 0x0200) and fails the ones listed (1-based). */
    const failGpoReads = (u: FakeRtl, nth: number[]) => {
      let n = 0;
      const orig = u.controlTransferIn.bind(u);
      u.controlTransferIn = async (st, len) => {
        if (st.value === GPO && st.index === 0x0200 && nth.includes(++n)) return { status: 'stall' };
        return orig(st, len);
      };
    };

    it('an unreadable GPO fails the start without any GPIO write, says to unplug the radio, and reports unverified', async () => {
      const u = new FakeRtl();
      u.block.set('2:12289', 0x05);
      u.failReadValues.add(GPO);
      const s = mk(u);
      await expect(s.start(sink())).rejects.toMatchObject({
        code: 'SourceFailed',
        message: expect.stringMatching(/unplug the radio.*off-write unverified/su),
      });
      expect(u.blockWrites(2, GPO)).toEqual([]); // nothing is known about the other pins: no write at all
      expect(u.blockWrites(2, GPD)).toEqual([]);
      expect(u.blockWrites(2, GPOE)).toEqual([]);
      expect(s.biasTeeObserved).toBe('unknown');
      expect(s.info.hardware?.biasTeeForcedOff).toBe('unverified');
      expect(u.block.get('2:12289')).toBe(0x05);
      await s.dispose();
    });

    it('M2: a failed read-back after the off write is unverified: start fails, nothing is reported as forced off', async () => {
      const u = new FakeRtl();
      u.block.set('2:12289', 0x01);
      failGpoReads(u, [2]); // read 1 (the early observation) works, read 2 (the read-back) stalls
      const s = mk(u);
      await expect(s.start(sink())).rejects.toMatchObject({
        code: 'SourceFailed',
        message: expect.stringMatching(/not verified.*unplug the radio.*off-write unverified/su),
      });
      expect(u.blockWrites(2, GPO)).toEqual([0x00]);
      expect(u.blockWrites(2, GPD)).toEqual([]); // the pin is not made an output on an unverified result
      expect(s.info.hardware?.biasTeeForcedOff).toBe('unverified');
      expect(s.info.hardware?.biasTeeForcedOff).not.toBe('verified');
      expect(s.info.hardware?.biasTeeForcedOff).not.toBe(true);
      await s.dispose();
    });

    it('a stalled read-back with an acknowledged but unapplied write also fails the start', async () => {
      const u = new FakeRtl();
      u.block.set('2:12289', 0x01);
      const orig = u.controlTransferOut.bind(u);
      u.controlTransferOut = async (st, d) => (st.value === GPO && st.index === 0x0210 ? { status: 'ok', bytesWritten: 1 } : orig(st, d));
      failGpoReads(u, [2]);
      await expect(mk(u).start(sink())).rejects.toMatchObject({ code: 'SourceFailed', message: expect.stringMatching(/unverified/u) });
    });

    it('M1: a failing tuner probe with GPO 0 high still gets the off write, and the error carries the outcome', async () => {
      const u = new FakeRtl();
      u.block.set('2:12289', 0x01);
      u.tunerAddr = null; // the probe fails
      const s = mk(u);
      await expect(s.start(sink())).rejects.toMatchObject({
        message: expect.stringMatching(/bias tee: observed on, off-write verified/u),
      });
      expect(u.blockWrites(2, GPO)).toEqual([0x00]);
      expect(u.block.get('2:12289')).toBe(0);
      // the observation came before the tuner probe
      const firstI2c = u.ops.findIndex((o) => o.kind === 'i2c');
      const firstGpoWrite = u.ops.findIndex((o) => o.kind === 'block' && o.dir === 'w' && o.addr === GPO);
      expect(firstGpoWrite).toBeGreaterThanOrEqual(0);
      expect(firstGpoWrite).toBeLessThan(firstI2c);
    });

    it('M1: when the early reads fail, the failure path still attempts the off write after the probe fails', async () => {
      const u = new FakeRtl();
      u.block.set('2:12289', 0x01);
      u.tunerAddr = null;
      failGpoReads(u, [1, 2]); // before and after baseband init: unreadable
      const s = mk(u);
      await expect(s.start(sink())).rejects.toMatchObject({ message: expect.stringMatching(/observed on, off-write verified/u) });
      expect(u.blockWrites(2, GPO)).toEqual([0x00]);
      const firstI2c = u.ops.findIndex((o) => o.kind === 'i2c');
      expect(u.ops.findIndex((o) => o.kind === 'block' && o.dir === 'w' && o.addr === GPO)).toBeGreaterThan(firstI2c);
    });

    it('M1: a failure that happens before the radio can be read reports the bias tee outcome as unverified', async () => {
      const u = new FakeRtl();
      u.block.set('2:12289', 0x01);
      u.failValue = 0x2000; // the very first write stalls
      u.failReadValues.add(GPO);
      const s = mk(u);
      await expect(s.start(sink())).rejects.toMatchObject({ message: expect.stringMatching(/observed unknown, off-write unverified/u) });
      expect(u.blockWrites(2, GPO)).toEqual([]);
    });

    it('M3: the off write clears only bit 0: GPO 0x05 gets 0x04, never 0x00; bit 2 is untouched', async () => {
      const u = new FakeRtl();
      u.block.set('2:12289', 0x05);
      u.block.set('2:12292', 0xff);
      const s = mk(u);
      await s.start(sink());
      expect(u.blockWrites(2, GPO)).toEqual([0x04]);
      expect(u.block.get('2:12289')).toBe(0x04);
      expect(s.info.hardware?.biasTeeForcedOff).toBe('verified');
      expect(u.blockWrites(2, GPD)).toEqual([0xfe]); // read-modify-write: only bit 0 becomes an output
      expect(u.blockWrites(2, GPOE)).toEqual([0x01]);
      await s.dispose();
    });

    it('M3: GPO 0x04 (bit 0 low) needs no write at all, bit 2 untouched', async () => {
      const u = new FakeRtl();
      u.block.set('2:12289', 0x04);
      const s = mk(u);
      await s.start(sink());
      expect(u.writeLog.filter((l) => /^2:300[134]=/u.test(l))).toEqual([]);
      expect(u.block.get('2:12289')).toBe(0x04);
      expect(s.info.hardware?.biasTeeForcedOff).toBe('not-needed');
      await s.forceBiasTeeOff(); // writes the same value back: bit 2 stays
      expect(u.blockWrites(2, GPO)).toEqual([0x04]);
      await s.dispose();
    });

    it('M3: an output pin held high elsewhere may be kept (read-modify-write) but never newly enabled while high', () => {
      // GPO 0x04 high, GPOE already has bit 2 as an output, GPD bit 2 already an output: rewriting them is no change
      expect(() => assertReceiveOnlyWrite(GPOE, SYS(GPOE), w([0x05]), 0x04, { gpoe: 0x04 })).not.toThrow(); // only bit 0 newly enabled, low
      expect(() => assertReceiveOnlyWrite(GPOE, SYS(GPOE), w([0x04]), 0x04, { gpoe: 0x00 })).toThrow(/output-enable/u); // bit 2 newly enabled while high
      expect(() => assertReceiveOnlyWrite(GPD, SYS(GPD), w([0xfb]), 0x04, { gpd: 0xff })).toThrow(/direction/u); // bit 2 changes to output while high
      expect(() => assertReceiveOnlyWrite(GPD, SYS(GPD), w([0xfa]), 0x04, { gpd: 0xfa })).not.toThrow(); // already an output: unchanged
      expect(() => assertReceiveOnlyWrite(GPD, SYS(GPD), w([0xfe]), 0x04, { gpd: 0xff })).not.toThrow(); // bit 0 becomes output, low
    });

    it('M4: out-of-range or fractional wValue, wIndex and data bytes are refused before they can wrap to a GPIO address', async () => {
      const g = (v: number, i: number, d: number[]) => () => assertReceiveOnlyWrite(v, i, w(d), 0x00);
      expect(g(GPO, 0x10210, [0x01])).toThrow(/outside 0\.\.0xffff/u);
      expect(g(GPO, 0x10210, [0x01])).toThrow(expect.objectContaining({ code: 'UnsupportedOperation' }));
      expect(g(0x13001, 0x0210, [0x01])).toThrow(/outside 0\.\.0xffff/u);
      expect(g(12289.5, 0x0210, [0x01])).toThrow(/outside 0\.\.0xffff/u);
      expect(g(GPO, 528.5, [0x01])).toThrow(/outside 0\.\.0xffff/u);
      expect(g(-1, 0x0210, [0x00])).toThrow(/outside 0\.\.0xffff/u);
      expect(g(Number.NaN, 0x0210, [0x00])).toThrow(/outside 0\.\.0xffff/u);
      expect(g(0x10000, 0x0210, [0x00])).toThrow(/outside 0\.\.0xffff/u);
      expect(g(GPO, 0x10000, [0x00])).toThrow(/outside 0\.\.0xffff/u);
      expect(g(0xffff, 0xffff, [0x00])).not.toThrow(); // the largest legal values pass the range check
      expect(g(0, 0, [0x00])).not.toThrow();
      expect(() => assertReceiveOnlyWrite(GPO, 0x0210, Uint8Array.from([0x00]), 0)).not.toThrow();
      const bad = { length: 1, 0: 256 } as unknown as Uint8Array;
      expect(() => assertReceiveOnlyWrite(GPO, 0x0210, bad, 0)).toThrow(/outside 0\.\.0xff/u);
      expect(() => assertReceiveOnlyWrite(GPO, 0x0210, { length: 1, 0: 1.5 } as unknown as Uint8Array, 0)).toThrow(/outside 0\.\.0xff/u);
      expect(() => assertReceiveOnlyWrite(GPO, 0x0210, { length: 1, 0: -1 } as unknown as Uint8Array, 0)).toThrow(/outside 0\.\.0xff/u);
      expect(() => assertReceiveOnlyWrite(GPO, 0x0210, { length: 2, 0: 0, 1: 0x100 } as unknown as Uint8Array, 0)).toThrow(
        /outside 0\.\.0xff/u,
      );
      // through the driver, with nothing reaching the bus
      const u = new FakeRtl();
      const s = mk(u);
      await s.start(sink());
      const before = u.writeLog.length;
      for (const [v, i] of [
        [GPO, 0x10210],
        [0x13001, 0x0210],
        [12289.5, 0x0210],
      ] as const)
        await expect(priv(s).ctlOut(v, i, w([0x01]))).rejects.toMatchObject({ code: 'UnsupportedOperation' });
      expect(u.writeLog.length).toBe(before);
      await s.dispose();
    });

    it('L1: after a failed start nothing is remembered: a high write is refused, and also during the next start before the re-read', async () => {
      const u = new FakeRtl();
      u.block.set('2:12289', 0x05);
      u.tunerAddr = null;
      const s = mk(u);
      await expect(s.start(sink())).rejects.toBeDefined();
      expect(priv(s).gpoKnown).toBeNull(); // it was 0x04 after the off write
      await expect(priv(s).ctlOut(GPO, 0x0210, w([0x04]))).rejects.toMatchObject({ code: 'UnsupportedOperation' });
      // start again; before the first GPO read comes back, try a high write that stale knowledge (0x04) would have allowed
      u.tunerAddr = 0x34;
      let attempt: unknown = 'not attempted';
      const orig = u.controlTransferIn.bind(u);
      u.controlTransferIn = async (st, len) => {
        if (st.value === GPO && st.index === 0x0200 && attempt === 'not attempted')
          attempt = await priv(s)
            .ctlOut(GPO, 0x0210, w([0x04]))
            .then(
              () => 'written',
              (e: unknown) => e,
            );
        return orig(st, len);
      };
      await s.start(sink());
      expect(attempt).toMatchObject({ code: 'UnsupportedOperation' });
      await s.dispose();
    });

    it('L1: stop forgets the tracked GPO value too', async () => {
      const u = new FakeRtl();
      u.block.set('2:12289', 0x05);
      const s = mk(u);
      await s.start(sink());
      expect(priv(s).gpoKnown).toBe(0x04);
      await s.stop();
      expect(priv(s).gpoKnown).toBeNull();
      await expect(priv(s).ctlOut(GPO, 0x0210, w([0x04]))).rejects.toMatchObject({ code: 'UnsupportedOperation' });
      await s.dispose();
    });

    it('L2: the forced-off status is reset at each start, and forceBiasTeeOff updates it while running', async () => {
      const u = new FakeRtl();
      u.block.set('2:12289', 0x01);
      let drop = true;
      const orig = u.controlTransferOut.bind(u);
      u.controlTransferOut = async (st, d) =>
        drop && st.value === GPO && st.index === 0x0210 ? { status: 'ok', bytesWritten: 1 } : orig(st, d);
      const s = mk(u);
      await expect(s.start(sink())).rejects.toMatchObject({ message: expect.stringMatching(/still reads on.*off-write still-on/su) });
      expect(s.info.hardware?.biasTeeForcedOff).toBe('still-on');
      drop = false;
      u.block.set('2:12289', 0x00); // the radio was power-cycled
      await s.start(sink());
      expect(s.info.hardware?.biasTeeForcedOff).toBe('not-needed'); // not the cached 'still-on'
      u.block.set('2:12289', 0x01); // another program turns it on while running
      await s.forceBiasTeeOff();
      expect(s.info.hardware?.biasTeeForcedOff).toBe('verified'); // info is not stale
      expect(u.block.get('2:12289')).toBe(0);
      await s.dispose();
    });

    it('L3: the pin-function and status registers are refused; only the registers the driver uses pass', () => {
      for (const reg of [0x3002, 0x3005, 0x3006, 0x3007, 0x3008, 0x3009, 0x300a, 0x300c])
        expect(() => assertReceiveOnlyWrite(reg, SYS(reg), w([0x00]), 0), `0x${reg.toString(16)}`).toThrow(/pin function and status/u);
      expect(() => assertReceiveOnlyWrite(0x300b, SYS(0), w([0x22, 0x00]), 0)).toThrow(/0x300c/u); // spills into IR_SUSPEND
      expect(() => assertReceiveOnlyWrite(0x3006, SYS(0), w([0x00, 0x00]), 0)).toThrow(/0x3006/u);
      expect(() => assertReceiveOnlyWrite(0x3000, SYS(0), w([0xe8]), 0)).not.toThrow();
      expect(() => assertReceiveOnlyWrite(0x3000, SYS(0), w([0x20]), 0)).not.toThrow();
      expect(() => assertReceiveOnlyWrite(0x300b, SYS(0), w([0x22]), 0)).not.toThrow();
      // the same register numbers on another block are not the system block
      expect(() => assertReceiveOnlyWrite(0x3007, 0x0110, w([0x00]), 0)).not.toThrow();
    });

    it('L4: the fake stores a multi-byte write byte by byte, so a write that spills into GPO is caught by the after-each check', async () => {
      const bad = new FakeRtl();
      fakes.splice(fakes.indexOf(bad), 1); // this fake is deliberately dirty: keep it out of the afterEach check
      const setup = (value: number) => ({ requestType: 'vendor', recipient: 'device', request: 0, value, index: 0x0210 }) as const;
      expect(fakeViolations(bad)).toEqual([]);
      await bad.controlTransferOut(setup(0x3000), w([0x20, 0x04])); // DEMOD_CTL, second byte lands in GPO
      expect(bad.block.get('2:12289')).toBe(0x04);
      expect(fakeViolations(bad).length).toBeGreaterThan(0);
      const bit0 = new FakeRtl();
      fakes.splice(fakes.indexOf(bit0), 1);
      await bit0.controlTransferOut(setup(0x3001), w([0x01]));
      expect(fakeViolations(bit0).length).toBeGreaterThan(0);
      const clean = new FakeRtl();
      await clean.controlTransferOut(setup(0x3000), w([0x20, 0x00]));
      await clean.controlTransferOut(setup(0x3001), w([0x00]));
      expect(fakeViolations(clean)).toEqual([]);
      const eeprom = new FakeRtl();
      fakes.splice(fakes.indexOf(eeprom), 1);
      await eeprom.controlTransferOut({ ...setup(0xa0), index: 0x0610 }, w([0x00, 0x01]));
      expect(fakeViolations(eeprom).length).toBeGreaterThan(0);
    });

    it('a failing GPD or GPOE read after the bias tee read on still verifies it off, but does not make the pin an output', async () => {
      const on = new FakeRtl();
      on.block.set('2:12289', 0x01);
      on.failReadValues.add(GPD);
      const s = mk(on);
      await s.start(sink());
      expect(s.info.hardware?.biasTeeForcedOff).toBe('verified');
      expect(on.blockWrites(2, GPO)).toEqual([0x00]);
      expect(on.blockWrites(2, GPD)).toEqual([]);
      expect(on.blockWrites(2, GPOE)).toEqual([]);
      await s.dispose();
    });

    it('an early GPO read failure is retried after baseband init: no write when the retry reads low', async () => {
      const u = new FakeRtl();
      u.failReadNext.set(GPO, 1);
      const s = mk(u);
      await s.start(sink());
      expect(s.biasTeeObserved).toBe('off');
      expect(u.blockWrites(2, GPO)).toEqual([]);
      await s.dispose();
    });

    it('tracks the GPO value it wrote: output enable is refused until GPO is known low, then allowed', async () => {
      const u = new FakeRtl();
      const s = mk(u);
      await s.start(sink());
      const p = priv(s) as unknown as {
        ctlOut(v: number, i: number, d: Uint8Array): Promise<void>;
        gpoKnown: number | null;
        gpoeKnown: number | null;
        gpdKnown: number | null;
      };
      p.gpoKnown = null; // forget what the attach read
      p.gpoeKnown = null;
      p.gpdKnown = null;
      const priv2 = p;
      await expect(priv2.ctlOut(GPOE, 0x0210, w([0x01]))).rejects.toMatchObject({ code: 'UnsupportedOperation' });
      await priv2.ctlOut(GPO, 0x0210, w([0x00]));
      await priv2.ctlOut(GPOE, 0x0210, w([0x01]));
      await priv2.ctlOut(GPOE, 0x0210, w([0x00]));
      // a 16-bit write from DEMOD_CTL covers GPO in its second byte
      await expect(priv2.ctlOut(GPO, 0x0210, w([0x01]))).rejects.toMatchObject({ code: 'UnsupportedOperation' });
      await priv2.ctlOut(0x3000, 0x0210, w([0x20, 0x00]));
      await priv2.ctlOut(GPOE, 0x0210, w([0x01]));
      await priv2.ctlOut(GPOE, 0x0210, w([0x00]));
      // a one-byte write at DEMOD_CTL ends exactly before GPO and must not touch the record
      await priv2.ctlOut(0x3000, 0x0210, w([0x20]));
      await priv2.ctlOut(GPOE, 0x0210, w([0x01]));
      await priv2.ctlOut(GPOE, 0x0210, w([0x00]));
      // a write to another block does not touch the record either
      await priv2.ctlOut(0x2000, 0x0110, w([0x09]));
      await priv2.ctlOut(GPOE, 0x0210, w([0x01]));
      await priv2.ctlOut(GPOE, 0x0210, w([0x00]));
      // a write that starts after GPO does not touch the record
      await priv2.ctlOut(0x300b, 0x0210, w([0x22]));
      await priv2.ctlOut(GPOE, 0x0210, w([0x01]));
      await priv2.ctlOut(GPOE, 0x0210, w([0x00]));
      await priv2.ctlOut(GPD, 0x0210, w([0xff]));
      await expect(priv2.ctlOut(GPOE, 0x0210, w([0x01]))).resolves.toBeUndefined();
      await s.dispose();
    });

    it('tracks GPOE and GPD from its own writes, one-byte and two-byte, so a keep-as-is read-modify-write is not refused', async () => {
      const u = new FakeRtl();
      const s = mk(u);
      await s.start(sink());
      const p = priv(s) as unknown as Record<string, number | null> & { ctlOut(v: number, i: number, d: Uint8Array): Promise<void> };
      p.gpoKnown = 0x00;
      p.gpoeKnown = null;
      p.gpdKnown = null;
      await p.ctlOut(GPOE, 0x0210, w([0x04])); // GPO low: allowed, and recorded
      expect(p.gpoeKnown).toBe(0x04);
      expect(p.gpdKnown).toBeNull();
      p.gpoKnown = 0x04;
      await p.ctlOut(GPOE, 0x0210, w([0x05])); // bit 2 is not a new output, bit 0 is low: allowed only because GPOE is tracked
      p.gpoKnown = 0x00;
      p.gpoeKnown = null;
      await p.ctlOut(GPD, 0x0210, w([0xfb]));
      expect(p.gpdKnown).toBe(0xfb);
      expect(p.gpoeKnown).toBeNull(); // a GPD write does not touch GPOE
      p.gpoKnown = 0x04;
      await p.ctlOut(GPD, 0x0210, w([0xfa])); // bit 2 already an output: allowed only because GPD is tracked
      // a two-byte write from GPOE lands GPOE then GPD
      p.gpoKnown = 0x00;
      p.gpoeKnown = null;
      p.gpdKnown = null;
      await p.ctlOut(GPOE, 0x0210, w([0x10, 0xef]));
      expect(p.gpoeKnown).toBe(0x10);
      expect(p.gpdKnown).toBe(0xef);
      // writes to other registers leave all three alone, and the same register numbers on another block are not these registers
      await p.ctlOut(0x300b, 0x0210, w([0x22]));
      await p.ctlOut(0x2000, 0x0110, w([0x09]));
      for (const reg of [GPO, GPOE, GPD]) await p.ctlOut(reg, 0x0110, w([0x09]));
      expect([p.gpoKnown, p.gpoeKnown, p.gpdKnown]).toEqual([0x00, 0x10, 0xef]);
      await s.dispose();
    });

    it('the control-write acknowledgement is checked: stall, short write and missing count', async () => {
      const u = new FakeRtl();
      const s = mk(u);
      await s.start(sink());
      const p = priv(s);
      const next: { r: { status: string; bytesWritten?: number } } = { r: { status: 'ok' } };
      u.controlTransferOut = async () => next.r;
      next.r = { status: 'stall' };
      await expect(p.ctlOut(0x3000, 0x0210, w([0x20]))).rejects.toMatchObject({
        code: 'SourceFailed',
        message: expect.stringMatching(/write 0x3000\/0x210 failed: stall/u),
      });
      next.r = { status: 'ok', bytesWritten: 1 };
      await expect(p.ctlOut(0x3000, 0x0210, w([0x20, 0x00]))).rejects.toMatchObject({
        code: 'SourceFailed',
        message: expect.stringMatching(/wrote 1 of 2 bytes/u),
      });
      next.r = { status: 'ok', bytesWritten: 3 };
      await expect(p.ctlOut(0x3000, 0x0210, w([0x20, 0x00]))).rejects.toMatchObject({
        message: expect.stringMatching(/wrote 3 of 2 bytes/u),
      });
      next.r = { status: 'ok', bytesWritten: 2 };
      await expect(p.ctlOut(0x3000, 0x0210, w([0x20, 0x00]))).resolves.toBeUndefined();
      next.r = { status: 'ok' };
      await expect(p.ctlOut(0x3000, 0x0210, w([0x20, 0x00]))).resolves.toBeUndefined(); // the platform did not report a count
      // an unacknowledged GPO write does not update the tracked value
      p.gpoKnown = 0x04;
      next.r = { status: 'ok', bytesWritten: 0 };
      await expect(p.ctlOut(GPO, 0x0210, w([0x00]))).rejects.toBeDefined();
      expect(p.gpoKnown).toBe(0x04);
      next.r = { status: 'stall' };
      await expect(p.ctlOut(GPO, 0x0210, w([0x00]))).rejects.toBeDefined();
      expect(p.gpoKnown).toBe(0x04);
    });

    it('the first write of a session already carries stale-state protection and a reset status', async () => {
      const u = new FakeRtl();
      u.block.set('2:12289', 0x05);
      u.tunerAddr = null;
      const s = mk(u);
      await expect(s.start(sink())).rejects.toBeDefined(); // leaves the outcome 'verified'
      expect(s.info.hardware?.biasTeeForcedOff).toBe('verified');
      priv(s).gpoKnown = 0x04; // stale knowledge planted on a stopped source
      u.tunerAddr = 0x34;
      const seen: { info?: unknown; attempt?: unknown; known?: unknown } = {};
      const orig = u.controlTransferOut.bind(u);
      u.controlTransferOut = async (st, d) => {
        if (seen.attempt === undefined) {
          seen.info = [s.info.hardware?.biasTeeObserved, s.info.hardware?.biasTeeForcedOff];
          seen.known = priv(s).gpoKnown;
          seen.attempt = await priv(s)
            .ctlOut(GPO, 0x0210, w([0x04]))
            .then(
              () => 'written',
              (e: unknown) => e,
            );
        }
        return orig(st, d);
      };
      await s.start(sink());
      expect(seen.info).toEqual(['unknown', 'not-checked']);
      expect(seen.known).toBeNull();
      expect(seen.attempt).toMatchObject({ code: 'UnsupportedOperation' });
      await s.dispose();
    });

    it('the bias tee is read once when it is off, and a failed check is not repeated by the failure path', async () => {
      const count = (u: FakeRtl) => {
        const n = { gpo: 0 };
        const orig = u.controlTransferIn.bind(u);
        u.controlTransferIn = async (st, len) => {
          if (st.value === GPO && st.index === 0x0200) n.gpo++;
          return orig(st, len);
        };
        return n;
      };
      const off = new FakeRtl();
      const nOff = count(off);
      const s = mk(off);
      expect(s.info.hardware?.biasTeeObserved).toBe('unknown');
      expect(s.info.hardware?.biasTeeForcedOff).toBe('not-checked');
      await s.start(sink());
      expect(nOff.gpo).toBe(1);
      await s.dispose();
      const unreadable = new FakeRtl();
      unreadable.failReadValues.add(GPO);
      const nUnreadable = count(unreadable);
      await expect(mk(unreadable).start(sink())).rejects.toBeDefined();
      expect(nUnreadable.gpo).toBe(3); // before init, after init, final: the failure path does not read again
      const readback = new FakeRtl();
      readback.block.set('2:12289', 0x01);
      failGpoReads(readback, [2]);
      const nReadback = count(readback);
      await expect(mk(readback).start(sink())).rejects.toMatchObject({ message: expect.stringMatching(/off-write unverified/u) });
      expect(nReadback.gpo).toBe(2); // observe, read-back; the failure path does not read again
    });

    it('forceBiasTeeOff: stopped it throws; running it re-reads, reports not-needed on a clean radio, and fails closed when unreadable', async () => {
      const u = new FakeRtl();
      u.block.set('2:12289', 0x04);
      const s = mk(u);
      await expect(s.forceBiasTeeOff()).rejects.toMatchObject({
        code: 'UnsupportedOperation',
        message: expect.stringMatching(/needs a started source/u),
      });
      await s.start(sink());
      await s.forceBiasTeeOff();
      expect(s.info.hardware?.biasTeeForcedOff).toBe('not-needed');
      expect(u.blockWrites(2, GPO)).toEqual([0x04]);
      u.block.set('2:12289', 0x05);
      await s.forceBiasTeeOff();
      expect(s.info.hardware?.biasTeeForcedOff).toBe('verified');
      expect(u.block.get('2:12289')).toBe(0x04);
      u.failReadValues.add(GPO);
      await expect(s.forceBiasTeeOff()).rejects.toMatchObject({
        code: 'SourceFailed',
        message: expect.stringMatching(/unplug the radio/u),
      });
      expect(s.info.hardware?.biasTeeForcedOff).toBe('unverified');
      expect([priv(s).gpoKnown, (priv(s) as unknown as { gpdKnown: number | null }).gpdKnown]).toEqual([null, null]);
      u.failReadValues.delete(GPO);
      // a read-back failure during a forced check also forgets what it knew
      u.block.set('2:12289', 0x05);
      failGpoReads(u, [2]);
      await expect(s.forceBiasTeeOff()).rejects.toMatchObject({ message: expect.stringMatching(/not verified/u) });
      expect(priv(s).gpoKnown).toBeNull();
      await s.dispose();
    });

    it('a GPD or GPOE read that fails alone leaves both unknown and the pin not made an output', async () => {
      for (const failing of [GPD, 0x3003]) {
        const u = new FakeRtl();
        u.block.set('2:12289', 0x01);
        u.failReadValues.add(failing);
        const s = mk(u);
        await s.start(sink());
        const p = priv(s) as unknown as { gpdKnown: number | null; gpoeKnown: number | null };
        expect([p.gpdKnown, p.gpoeKnown]).toEqual([null, null]);
        expect(s.biasTeeObserved).toBe('on');
        expect(s.info.hardware?.biasTeeForcedOff).toBe('verified');
        expect(u.blockWrites(2, GPD)).toEqual([]);
        expect(u.blockWrites(2, GPOE)).toEqual([]);
        await s.dispose();
      }
    });

    it('refusals use the UnsupportedOperation code for every kind of bad write', () => {
      const code1 = (fn: () => void) => {
        try {
          fn();
        } catch (e) {
          return (e as { code?: string }).code;
        }
        return 'no error';
      };
      expect(code1(() => assertReceiveOnlyWrite(GPO, 0x0210, { length: 1, 0: 256 } as unknown as Uint8Array, 0))).toBe(
        'UnsupportedOperation',
      );
      expect(code1(() => assertReceiveOnlyWrite(0x3007, 0x0210, w([0]), 0))).toBe('UnsupportedOperation');
      expect(code1(() => assertReceiveOnlyWrite(0x3100, 0x0210, w([0]), 0))).toBe('UnsupportedOperation'); // the whole system block is closed
      expect(code1(() => assertReceiveOnlyWrite(0x2fff, 0x0210, w([0]), 0))).toBe('UnsupportedOperation');
      expect(code1(() => assertReceiveOnlyWrite(0x3000, 0x0210, w([0]), 0))).toBe('no error');
    });

    it('fails the start when the bias tee still reads on after the off write', async () => {
      const u = new FakeRtl();
      u.block.set('2:12289', 0x01);
      const orig = u.controlTransferOut.bind(u);
      u.controlTransferOut = async (st, d) => {
        if (st.value === GPO && st.index === 0x0210) return { status: 'ok', bytesWritten: 1 }; // acknowledged, never applied
        return orig(st, d);
      };
      const s = mk(u);
      await expect(s.start(sink())).rejects.toMatchObject({
        code: 'SourceFailed',
        message: expect.stringMatching(/still reads on.*unplug the radio/su),
      });
    });

    it('never forms an EEPROM write: no public method reaches the I2C block at an EEPROM address', async () => {
      const u = new FakeRtl();
      const s = mk(u);
      await s.start(sink());
      await s.retune(433_000_000 as never);
      await s.setGain({ tunerGainDb: 20.7 });
      await s.setSampleRate(1_024_000 as never);
      await s.forceBiasTeeOff();
      await s.dispose();
      expect(u.writeLog.filter((l) => /^6:a[0-9a-f]=/u.test(l))).toEqual([]);
      const names = Object.getOwnPropertyNames(RtlsdrWebusbSource.prototype).filter((n) => /eeprom|gpio|bias/iu.test(n));
      expect(names.sort()).toEqual([
        'biasTeeObserved',
        'forceBiasTeeOff',
        'forgetGpioState',
        'readGpio',
        'resetBiasState',
        'settleBiasTee',
      ]);
    });

    it('property: random sequences of public calls never drive a GPIO high (fixed seed)', async () => {
      const call = fc.constantFrom('retune', 'rate', 'gain', 'gainAuto', 'bias', 'stop', 'restart', 'info');
      await fc.assert(
        fc.asyncProperty(
          fc.array(call, { maxLength: 12 }),
          fc.integer({ min: 0, max: 255 }),
          fc.boolean(),
          async (calls, gpo, failRead) => {
            const u = new FakeRtl();
            u.block.set('2:12289', gpo);
            u.block.set('2:12291', gpo);
            u.block.set('2:12292', gpo ? 0x00 : 0xff);
            if (failRead) u.failReadValues.add(GPO);
            const s = mk(u);
            const sk = sink();
            try {
              await s.start(sk);
            } catch {
              /* an unreadable GPO fails the start by design */
            }
            for (const c of calls) {
              try {
                if (c === 'retune') await s.retune((24_000_000 + calls.length * 1_000_000) as never);
                else if (c === 'rate') await s.setSampleRate(1_024_000 as never);
                else if (c === 'gain') await s.setGain({ tunerGainDb: 20.7 });
                else if (c === 'gainAuto') await s.setGain({ tunerGainDb: 'auto' });
                else if (c === 'bias') await s.forceBiasTeeOff();
                else if (c === 'stop') await s.stop();
                else if (c === 'restart') {
                  await s.stop();
                  await s.start(sk);
                } else void s.info;
              } catch {
                /* a refused or failed call is fine; a high write is not */
              }
            }
            await s.dispose();
            const highs = u.highGpioWrites.length;
            u.highGpioWrites.length = 0;
            // every GPO write only clears bits of the starting value, and never leaves bit 0 set
            return highs === 0 && u.blockWrites(2, GPO).every((v) => (v & ~gpo & 0xff) === 0 && (v & 1) === 0);
          },
        ),
        { seed: 20261218, numRuns: 60 },
      );
    });
  });

  it('frames are cu8 Uint8Array with contiguous indices; stop halts the FIFO and releases', async () => {
    const u = new FakeRtl();
    const s = mk(u);
    const sk = sink();
    await s.start(sk);
    // rtlsdr_reset_buffer is the last thing before streaming
    expect(u.blockWrites(1, 0x2148).slice(-2)).toEqual([0x1002, 0x0000]);
    const bytes = Array.from({ length: T }, (_, i) => i & 0xff);
    u.feed({ status: 'ok', bytes });
    u.feed({ status: 'ok', bytes: T });
    await settle(u);
    expect(sk.frames.length).toBe(2);
    const f0 = sk.frames[0] as IqFrame;
    expect(f0.data).toBeInstanceOf(Uint8Array);
    expect(f0.count).toBe(T / 2);
    expect(Array.from(f0.data.slice(0, 4))).toEqual([0, 1, 2, 3]);
    expect(f0.startSample).toBe(0n);
    expect((sk.frames[1] as IqFrame).startSample).toBe(BigInt(T / 2));
    expect(s.stats.samplesOut).toBe(BigInt(T));
    expect(s.continuity).toEqual({ hostBytes: 2 * T, transfers: 2, transportFailures: 0, shortTransfers: 0 });
    await s.stop();
    // stop must not stall the endpoint: with a read pending, 0x1002 halts the pipe for every later program
    expect(u.blockWrites(1, 0x2148).at(-1)).toBe(0x0000);
    expect(u.calls).toContain('release0');
    await s.completed;
  });

  it('short and stalled transfers are unknown losses; a stall clears the halt', async () => {
    const u = new FakeRtl();
    const s = mk(u);
    const sk = sink();
    await s.start(sk);
    u.feed({ status: 'stall' });
    u.feed({ status: 'ok', bytes: T / 2 });
    u.feed({ status: 'ok', bytes: T });
    await settle(u);
    expect(u.halts).toEqual([1, 1]) /* once at start (a halt left by an earlier program), once for the stalled read */;
    expect(s.continuity.transportFailures).toBe(1);
    expect(s.continuity.shortTransfers).toBe(1);
    expect(s.stats.deviceOverruns).toBe(2n);
    const evs = sk.frames.flatMap((f) => f.events ?? []);
    expect(evs.filter((e) => e.kind === 'loss').length).toBe(2);
    await s.dispose();
  });

  it('retune and rate changes reprogram the radio and emit events', async () => {
    const u = new FakeRtl();
    const s = mk(u);
    const sk = sink();
    await s.start(sk);
    await s.retune(433_920_000);
    expect(u.tuner[0x14]).not.toBe(0xca);
    await s.setSampleRate(2_400_000);
    expect(u.demodWrites(1, 0x9f).at(-1)).toBe(0x0300);
    expect(s.info.sampleRateHz).toBe(2_400_000);
    expect(s.info.centerFrequencyHz).toBe(433_920_000);
    // now IF 1.815 MHz: same PLL values as the 2.4 MS/s start test
    expect(u.tuner[0x14]).toBe(0xcb);
    expect(u.tuner[0x15]).toBe(0xce);
    u.feed({ status: 'ok', bytes: T });
    await settle(u);
    const kinds = (sk.frames[0]?.events ?? []).map((e) => e.kind);
    expect(kinds).toEqual(['retune', 'rate-change']);
    await s.dispose();
  });

  it('reports an unlocked PLL without failing, as librtlsdr does', async () => {
    const u = new FakeRtl();
    const s = mk(u);
    await s.start(sink());
    u.lock = false;
    await s.retune(200_000_000);
    expect(s.pllLocked).toBe(false);
    expect(s.info.hardware?.pllLocked).toBe(false);
    await s.dispose();
  });

  it('rejects bad options with InvalidParameter', async () => {
    const u = new FakeRtl();
    expect(await code(() => mk(u, { centerFrequencyHz: 23_999_999 }))).toBe('InvalidParameter');
    expect(await code(() => mk(u, { centerFrequencyHz: 1_766_000_001 }))).toBe('InvalidParameter');
    expect(await code(() => mk(u, { sampleRateHz: 225_000 }))).toBe('InvalidParameter');
    expect(await code(() => mk(u, { sampleRateHz: 500_000 }))).toBe('InvalidParameter');
    expect(await code(() => mk(u, { sampleRateHz: 3_200_001 }))).toBe('InvalidParameter');
    expect(await code(() => mk(u, { sampleRateHz: 900_001 }))).toBe('no error');
    expect(await code(() => mk(u, { ppm: 0.5 }))).toBe('InvalidParameter');
    expect(await code(() => mk(u, { transferBytes: 1000 }))).toBe('InvalidParameter');
    expect(await code(() => mk(u, { transfersInFlight: 0 }))).toBe('InvalidParameter');
    expect(await code(() => mk(u, { tunerGainDb: Number.POSITIVE_INFINITY }))).toBe('InvalidParameter');
  });

  it('fails clearly without an R820T and releases the device', async () => {
    const u = new FakeRtl();
    u.tunerAddr = null;
    const s = mk(u);
    await expect(s.start(sink())).rejects.toMatchObject({ code: 'UnsupportedOperation', message: expect.stringMatching(/R820T/u) });
    expect(u.calls).toContain('release0');
    expect(s.tuner).toBe('unknown');
    const v = new FakeRtl();
    v.tunerAddr = 0x74;
    await expect(mk(v).start(sink())).rejects.toMatchObject({ message: expect.stringMatching(/R828D/u) });
  });

  it('a failed control transfer fails start with SourceFailed', async () => {
    const u = new FakeRtl();
    u.failValue = 0x2158; // USB_EPA_MAXPKT
    const s = mk(u);
    await expect(s.start(sink())).rejects.toMatchObject({ code: 'SourceFailed' });
    expect(u.calls).toContain('release0');
  });

  it('dispose puts the tuner in standby, powers the demod off and closes; start then fails', async () => {
    const u = new FakeRtl();
    const s = mk(u);
    await s.start(sink());
    await s.dispose();
    expect(u.tuner[0x06]).toBe(0xb1);
    expect(u.tuner[0x19]).toBe(0x0c);
    expect(u.blockWrites(2, 0x3000).at(-1)).toBe(0x20);
    expect(u.calls.at(-1)).toBe('close');
    await expect(s.start(sink())).rejects.toMatchObject({ code: 'Disposed' });
  });

  it('a thrown transfer fails the sink and resolves completed', async () => {
    const u = new FakeRtl();
    u.transferIn = async () => {
      throw new Error('device unplugged');
    };
    const s = mk(u);
    const sk = sink();
    await s.start(sk);
    await s.completed;
    expect(sk.error?.code).toBe('SourceFailed');
    await s.dispose();
  });
});
