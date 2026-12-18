import type { DspError, IqFrame } from '@rftk/dsp-types';
import { HackrfWebusbSource, type IqSink, type UsbControlSetup, type UsbDeviceLike } from '../src/index.js';

export interface Ctl {
  dir: 'out' | 'in';
  request: number;
  value: number;
  index: number;
  data: number[];
}
export type Xfer = { status: string; bytes?: number[] | number };
/** One entry per thing the code did to the device, in order: a call name, or a control transfer. */
export type LogEntry = { t: 'call'; name: string } | { t: 'ctl'; c: Ctl } | { t: 'bulk-out' };

/**
 * A scriptable HackRF. It models the firmware facts the driver relies on: a mode request is acknowledged at once and applied
 * later, in the firmware's main loop (`modeLagReads` reads of request 41, or until the test calls `applyPendingMode()`),
 * and the antenna-power option for the direction entered (`offOption`, `rxOption`, `txOption`, set by request 48 with the
 * firmware's bit layout) is applied at that moment, not at the request. Antenna power is a bit that request 23 sets; nothing
 * about it can be read back. Every control and bulk transfer is
 * recorded in `log` in the order it was attempted, including ones that fail.
 */
export class FakeUsb implements UsbDeviceLike {
  opened = false;
  configuration: unknown = null;
  vendorId = 0x1d50;
  productId = 0x6089;
  productName = 'HackRF One';
  serialNumber: string | undefined = '0000abcd';
  deviceVersionMajor: number | undefined = 1;
  deviceVersionMinor: number | undefined = 0;
  deviceVersionSubminor: number | undefined = 8; // USB API 1.08
  boardId = 2;
  log: LogEntry[] = [];
  calls: string[] = [];
  ctl: Ctl[] = [];
  script: Xfer[] = [];
  throwOnTransfer = false;
  lnaReply = 1;
  /** Like the real radio: a read pending when the radio is told to stop never completes; releasing the interface cancels it. */
  hangOnOff = false;
  /** Firmware counters returned for request 41; null = a reply too short to be the state (counters unavailable). */
  m0: { m0Count: number; m4Count: number; numShortfalls: number; longestShortfall: number; error: number } | null = {
    m0Count: 0,
    m4Count: 0,
    numShortfalls: 0,
    longestShortfall: 0,
    error: 0,
  };
  // ---- firmware model, all scriptable ----
  /** Mode the firmware is running (0 idle, 1 wait, 2 receive, 3 and 4 transmit). A radio left transmitting: set to 4 before start. */
  activeMode = 0;
  /** Reads of request 41 that still show the old mode after a mode request. */
  modeLagReads = 0;
  /** When true a pending mode is applied only by `applyPendingMode()` (the main loop has not run yet). */
  holdPendingMode = false;
  /** The firmware never leaves this mode, whatever it is asked (a wedged radio). */
  stuckMode: number | null = null;
  /** Mode the firmware ends up in after a RECEIVE request (default 2); 4 models a radio that goes to transmit. */
  rxBecomes = 2;
  /** Request 41 stalls (firmware older than USB API 1.06). */
  m0Stalls = false;
  antennaOn = false;
  /** Times entering receive switched the antenna port on. */
  antennaRaised = 0;
  ampOn = false;
  /** The firmware's user options, applied when that direction is entered: 'set' powers the antenna port, 'clear' cuts it. */
  rxOption: 'nop' | 'set' | 'clear' = 'nop';
  offOption: 'nop' | 'set' | 'clear' = 'clear';
  txOption: 'nop' | 'set' | 'clear' = 'nop';
  /** Request 48 is acknowledged but changes nothing (a firmware that ignores it). */
  optionRequestIgnored = false;
  /** Request 48 values received, in order. */
  optionWrites: number[] = [];
  // ---- scripted failures ----
  /** Return 'stall' to answer a control transfer with a stall, 'throw' to reject it (device gone). */
  onCtl: ((c: Ctl, n: number) => 'stall' | 'throw' | 'hang' | undefined) | undefined;
  /** Return true to make the named call (open, select1, claim0, release0, close) reject. */
  failCall: ((name: string) => boolean) | undefined;
  /** Runs after each control transfer was handled, e.g. to call stop() or disconnect() at one exact step. */
  afterCtl: ((c: Ctl, n: number) => void | Promise<void>) | undefined;
  dead = false;
  bulkOutCalls = 0;
  private ctlCount = 0;
  private pendingMode: number | null = null;
  private lagLeft = 0;
  private cancels: Array<(e: Error) => void> = [];
  private waiters: Array<(r: { status: string; data?: DataView | undefined }) => void> = [];

  disconnect() {
    this.dead = true;
  }
  private call(name: string) {
    this.calls.push(name);
    this.log.push({ t: 'call', name });
    if (this.dead || this.failCall?.(name)) throw new Error(`${name} failed (device gone)`);
  }
  async open() {
    this.call('open');
    this.opened = true;
  }
  async close() {
    this.calls.push('close');
    this.log.push({ t: 'call', name: 'close' });
    this.opened = false;
  }
  async selectConfiguration(n: number) {
    this.call(`select${n}`);
    this.configuration = { configurationValue: n };
  }
  async claimInterface(n: number) {
    this.call(`claim${n}`);
  }
  async releaseInterface(n: number) {
    this.calls.push(`release${n}`);
    this.log.push({ t: 'call', name: `release${n}` });
    for (const c of this.cancels.splice(0)) c(new Error('transfer cancelled'));
    if (this.dead || this.failCall?.(`release${n}`)) throw new Error('release failed');
  }
  /** Not part of UsbDeviceLike: if the driver ever called it, the test log would show it. */
  async transferOut() {
    this.bulkOutCalls++;
    this.log.push({ t: 'bulk-out' });
    return { status: 'ok' };
  }
  private applyMode(target: number) {
    if (this.stuckMode !== null && target !== this.stuckMode) return;
    this.activeMode = target;
    // The firmware's direction hook (user_config_on_rf_path_direction_change): runs when the mode is entered.
    const opt = target === 0 ? this.offOption : target === 2 ? this.rxOption : target >= 3 ? this.txOption : 'nop';
    if (opt === 'set') {
      this.antennaOn = true;
      this.antennaRaised++;
    } else if (opt === 'clear') this.antennaOn = false;
  }
  /** The firmware's main loop gets to run: a mode that was requested is entered now. */
  applyPendingMode() {
    if (this.pendingMode === null) return;
    this.applyMode(this.pendingMode);
    this.pendingMode = null;
    this.lagLeft = 0;
  }
  private get apiVersion(): number {
    return ((this.deviceVersionMajor ?? 0) << 8) | ((this.deviceVersionMinor ?? 0) << 4) | (this.deviceVersionSubminor ?? 0);
  }
  /** Mirrors firmware user_config_set_bias_t_opts. */
  private setOptions(v: number) {
    const o = (n: number): 'nop' | 'set' | 'clear' => (n === 3 ? 'set' : n === 2 ? 'clear' : 'nop');
    if (v & 0x4) this.offOption = o(v & 0x3);
    if (v & 0x20) this.rxOption = o((v & 0x18) >> 3);
    if (v & 0x100) this.txOption = o((v & 0xc0) >> 6);
  }
  async controlTransferOut(s: UsbControlSetup, data?: BufferSource) {
    const d = data ? Array.from(new Uint8Array(data as ArrayBuffer)) : [];
    const c: Ctl = { dir: 'out', request: s.request, value: s.value, index: s.index, data: d };
    this.ctl.push(c);
    this.log.push({ t: 'ctl', c });
    const n = this.ctlCount++;
    if (this.dead) throw new Error('device disconnected');
    const f = this.onCtl?.(c, n);
    if (f === 'throw') throw new Error('device disconnected');
    if (f === 'hang') return new Promise<never>(() => {});
    if (f === 'stall') return { status: 'stall', bytesWritten: 0 };
    if (s.request === 1) {
      const target = s.value === 1 ? this.rxBecomes : s.value === 0 ? 0 : s.value + 1;
      if (this.modeLagReads > 0 || this.holdPendingMode) {
        this.pendingMode = target;
        this.lagLeft = this.modeLagReads;
      } else this.applyMode(target);
      if (s.value === 0 && !this.hangOnOff)
        for (const w of this.waiters.splice(0)) w({ status: 'ok', data: new DataView(new ArrayBuffer(0)) });
    }
    if (s.request === 17) this.ampOn = s.value === 1;
    if (s.request === 23) this.antennaOn = s.value === 1;
    if (s.request === 48) {
      this.optionWrites.push(s.value);
      if (this.apiVersion < 0x108) return { status: 'stall', bytesWritten: 0 }; // request does not exist on this firmware
      if (!this.optionRequestIgnored) this.setOptions(s.value);
    }
    await this.afterCtl?.(c, n);
    return { status: 'ok', bytesWritten: d.length };
  }
  async controlTransferIn(s: UsbControlSetup) {
    const c: Ctl = { dir: 'in', request: s.request, value: s.value, index: s.index, data: [] };
    this.ctl.push(c);
    this.log.push({ t: 'ctl', c });
    const n = this.ctlCount++;
    if (this.dead) throw new Error('device disconnected');
    const f = this.onCtl?.(c, n);
    if (f === 'throw') throw new Error('device disconnected');
    if (f === 'hang') return new Promise<never>(() => {});
    if (f === 'stall') return { status: 'stall' };
    await this.afterCtl?.(c, n);
    if (s.request === 14) return { status: 'ok', data: new DataView(Uint8Array.of(this.boardId).buffer) };
    if (s.request === 41) {
      if (this.m0Stalls) return { status: 'stall' };
      if (this.pendingMode !== null && !this.holdPendingMode) {
        if (this.lagLeft > 0) this.lagLeft--;
        else {
          this.applyMode(this.pendingMode);
          this.pendingMode = null;
        }
      }
      if (this.m0) {
        const d = new DataView(new ArrayBuffer(40));
        d.setUint16(0, 2, true);
        d.setUint32(4, this.activeMode, true);
        d.setUint32(8, this.m0.m0Count, true);
        d.setUint32(12, this.m0.m4Count, true);
        d.setUint32(16, this.m0.numShortfalls, true);
        d.setUint32(20, this.m0.longestShortfall, true);
        d.setUint32(36, this.m0.error, true);
        return { status: 'ok', data: d };
      }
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

export const ramp = (n: number, from = 0): number[] => Array.from({ length: 2 * n }, (_, i) => ((2 * from + i) % 200) - 100);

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
export const settle = async (u: FakeUsb) => {
  for (let i = 0; i < 20 && u.script.length; i++) await tick();
  await tick();
};
export const T = 512; // small transfers keep tests short
// One read at a time and no counter polling by default, so each test controls exactly what the radio sends
export const mk = (u: FakeUsb, o: object = {}) =>
  new HackrfWebusbSource(u, { centerFrequencyHz: 89_450_000, transferBytes: T, transfersInFlight: 1, counterPollMs: 0, ...o });
export const full = (n = T / 2): Xfer => ({ status: 'ok', bytes: ramp(n) });
