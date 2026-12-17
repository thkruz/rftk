/**
 * Receive-only HackRF One source over WebUSB. Protocol numbers are checked against libhackrf (hackrf.c).
 * This module never transmits: it defines no transmit mode, no TX gain request and no antenna power request, and
 * every control transfer goes through `HackrfWebusbSource.out`, which refuses any request outside the receive set.
 */
import { DspError, type Hz, type IqFrame, type StreamEvent } from '@rftk/dsp-types';
import type { HardwareSettings, IqSink, IqSource, SourceInfo, SourceStats } from './types.js';

/** Pass to `navigator.usb.requestDevice({ filters: HACKRF_USB_FILTERS })`. */
export const HACKRF_USB_FILTERS: ReadonlyArray<{ vendorId: number; productId: number }> = [{ vendorId: 0x1d50, productId: 0x6089 }];

/** The WebUSB `USBDevice` members this source uses; a real `USBDevice` satisfies it structurally. */
export interface UsbControlSetup {
  requestType: 'vendor';
  recipient: 'device';
  request: number;
  value: number;
  index: number;
}
export interface UsbDeviceLike {
  readonly opened: boolean;
  readonly configuration?: unknown | null;
  readonly vendorId: number;
  readonly productId: number;
  readonly productName?: string | undefined;
  readonly serialNumber?: string | undefined;
  open(): Promise<void>;
  close(): Promise<void>;
  selectConfiguration(configurationValue: number): Promise<void>;
  claimInterface(interfaceNumber: number): Promise<void>;
  releaseInterface(interfaceNumber: number): Promise<void>;
  controlTransferOut(setup: UsbControlSetup, data?: ArrayBufferView | ArrayBuffer): Promise<{ status: string; bytesWritten?: number }>;
  controlTransferIn(setup: UsbControlSetup, length: number): Promise<{ status: string; data?: DataView | undefined }>;
  transferIn(endpointNumber: number, length: number): Promise<{ status: string; data?: DataView | undefined }>;
  /** Optional: clears a stalled endpoint (WebUSB `USBDevice.clearHalt`). Used by the RTL-SDR source after a stalled read. */
  clearHalt?(direction: 'in' | 'out', endpointNumber: number): Promise<void>;
}

export interface HackrfWebusbOptions {
  centerFrequencyHz: Hz;
  /** Default 2_048_000. Integer rates from 1 to 20 MS/s. */
  sampleRateHz?: Hz;
  /** 0..40 in 8 dB steps. Default 16. */
  lnaGainDb?: number;
  /** 0..62 in 2 dB steps. Default 16. */
  vgaGainDb?: number;
  /** One of the HackRF filter widths. Default: the largest not above 0.75 x sample rate (smallest if none). */
  basebandFilterHz?: Hz;
  /** Bulk transfer size; a multiple of 512. Default 262144. */
  transferBytes?: number;
  /**
   * Bulk reads kept queued at once, 1 to 32. Default 4. Reads are consumed strictly in the order they were submitted.
   * Measured on a HackRF One at 8 MS/s: one small read at a time overruns the radio's buffer many times a minute.
   */
  transfersInFlight?: number;
  /**
   * How often the firmware's own counters (overruns, bytes produced and sent) are read, ms. Default 1000; 0 turns it
   * off. Needs firmware with USB API 1.06 or later; on older firmware the counters are reported as unavailable.
   */
  counterPollMs?: number;
}

/**
 * What can be said about lost samples, each layer on its own. `null` means "cannot be observed", never zero.
 * The firmware reports how many overruns happened and the longest one; it does not report how many bytes were lost in
 * total, so `capabilities.exactLossCounts` stays false.
 */
export interface HackrfContinuity {
  /** Bytes received from the radio since the last start. */
  hostBytes: number;
  transfers: number;
  /** Transfers that came back with a status other than ok. */
  transportFailures: number;
  /** Transfers that came back ok but shorter than asked. */
  shortTransfers: number;
  /** null until the radio has been asked; false on firmware without the counters. */
  countersSupported: boolean | null;
  /** Times the radio's sample buffer overran because the host did not take data fast enough. */
  deviceOverrunEvents: number | null;
  deviceLongestOverrunBytes: number | null;
  /** Bytes the radio's sampling core produced, and bytes its USB core handed to the bus. */
  deviceProducedBytes: number | null;
  deviceSentBytes: number | null;
  /**
   * Bytes the radio sent minus bytes the host received. Only known after a clean stop, when every read in flight has
   * completed; null while streaming and after a stop that could not drain.
   */
  deviceSentMinusHostBytes: number | null;
  /** Firmware error code (0 none, 1 receive timeout, 2 transmit timeout, 3 missed deadline). */
  deviceError: number | null;
  counterReads: number;
  counterReadFailures: number;
}

interface M0State {
  activeMode: number;
  m0Count: number;
  m4Count: number;
  numShortfalls: number;
  longestShortfall: number;
  error: number;
}

export const HACKRF_BASEBAND_FILTERS_HZ: readonly number[] = [
  1_750_000, 2_500_000, 3_500_000, 5_000_000, 5_500_000, 6_000_000, 7_000_000, 8_000_000, 9_000_000, 10_000_000, 12_000_000, 14_000_000,
  15_000_000, 20_000_000, 24_000_000, 28_000_000,
];

// Receive-side vendor requests only (libhackrf HACKRF_VENDOR_REQUEST_*).
const REQ_TRANSCEIVER_MODE = 1;
const REQ_SAMPLE_RATE_SET = 6;
const REQ_BASEBAND_FILTER_SET = 7;
const REQ_BOARD_ID_READ = 14;
const REQ_VERSION_STRING_READ = 15;
const REQ_SET_FREQ = 16;
const REQ_AMP_ENABLE = 17;
const REQ_SET_LNA_GAIN = 19;
const REQ_SET_VGA_GAIN = 20;
/** hackrf_get_m0_state: 40 bytes, little endian (libhackrf `hackrf_m0_state`). Read only. */
const REQ_GET_M0_STATE = 41;
const M0_STATE_BYTES = 40;
/** Longest stop() waits for reads in flight to finish before telling the radio to stop, ms. */
const DRAIN_WAIT_MS = 500;
/** Longest stop() waits for the read loop after releasing the interface, ms. */
const STOP_WAIT_MS = 1000;
const MODE_OFF = 0;
const MODE_RECEIVE = 1;
const ALLOWED_OUT = new Set([REQ_TRANSCEIVER_MODE, REQ_SAMPLE_RATE_SET, REQ_BASEBAND_FILTER_SET, REQ_SET_FREQ, REQ_AMP_ENABLE]);
const ALLOWED_IN = new Set([REQ_BOARD_ID_READ, REQ_VERSION_STRING_READ, REQ_SET_LNA_GAIN, REQ_SET_VGA_GAIN, REQ_GET_M0_STATE]);

const IN_ENDPOINT = 1;
const BOARD_NAMES: Readonly<Record<number, string>> = {
  0: 'Jellybean',
  1: 'Jawbreaker',
  2: 'HackRF One (r1-r4)',
  3: 'Rad1o',
  4: 'HackRF One',
  5: 'HackRF Pro',
};

const bad = (msg: string) => new DspError('InvalidParameter', msg);
/** Difference of two 32-bit counters that wrap. */
const u32diff = (now: number, before: number): number => (now - before) >>> 0;
const freshContinuity = (): HackrfContinuity => ({
  hostBytes: 0,
  transfers: 0,
  transportFailures: 0,
  shortTransfers: 0,
  countersSupported: null,
  deviceOverrunEvents: null,
  deviceLongestOverrunBytes: null,
  deviceProducedBytes: null,
  deviceSentBytes: null,
  deviceSentMinusHostBytes: null,
  deviceError: null,
  counterReads: 0,
  counterReadFailures: 0,
});
const intIn = (name: string, v: number, lo: number, hi: number) => {
  if (!Number.isInteger(v) || v < lo || v > hi) throw bad(`${name} must be an integer from ${lo} to ${hi}, got ${v}`);
};

/** libhackrf `compute_baseband_filter_bw`: the largest width not above `hz`, or the smallest when none fits. */
export function defaultBasebandFilterHz(sampleRateHz: Hz): Hz {
  const target = 0.75 * sampleRateHz;
  let best = HACKRF_BASEBAND_FILTERS_HZ[0] as number;
  for (const f of HACKRF_BASEBAND_FILTERS_HZ) if (f <= target) best = f;
  return best;
}

function validateFrequency(hz: number): void {
  intIn('centerFrequencyHz', hz, 1_000_000, 6_000_000_000);
}
function validateRate(hz: number): void {
  intIn('sampleRateHz', hz, 1_000_000, 20_000_000);
}
function validateGain(lna: number, vga: number): void {
  intIn('lnaGainDb', lna, 0, 40);
  if (lna % 8 !== 0) throw bad(`lnaGainDb must be a multiple of 8, got ${lna}`);
  intIn('vgaGainDb', vga, 0, 62);
  if (vga % 2 !== 0) throw bad(`vgaGainDb must be a multiple of 2, got ${vga}`);
}
function validateFilter(hz: number): void {
  if (!HACKRF_BASEBAND_FILTERS_HZ.includes(hz))
    throw bad(`basebandFilterHz must be one of ${HACKRF_BASEBAND_FILTERS_HZ.join(', ')}, got ${hz}`);
}

export class HackrfWebusbSource implements IqSource {
  readonly stats: SourceStats = { framesOut: 0n, samplesOut: 0n, samplesLost: 0n, deviceOverruns: 0n, truncatedBytes: 0n };
  private freq: Hz;
  private rate: Hz;
  private lna: number;
  private vga: number;
  private filter: Hz;
  private readonly autoFilter: boolean;
  private readonly transferBytes: number;
  private readonly depth: number;
  private readonly pollMs: number;
  private cont: HackrfContinuity = freshContinuity();
  private prevM0 = 0;
  private prevM4 = 0;
  private pollTimer: ReturnType<typeof setInterval> | null = null;
  private polling: Promise<void> | null = null;
  private draining = false;
  private board: string | undefined;
  private firmware: string | undefined;
  private cachedInfo: SourceInfo | null = null;
  private running = false;
  private everStarted = false;
  private disposed = false;
  private loop: Promise<void> | null = null;
  private pending: StreamEvent[] = [];
  private nextIndex = 0n;
  private resolveDone: () => void = () => {};
  private done: Promise<void>;

  constructor(
    private readonly device: UsbDeviceLike,
    options: HackrfWebusbOptions,
  ) {
    validateFrequency(options.centerFrequencyHz);
    this.rate = options.sampleRateHz ?? 2_048_000;
    validateRate(this.rate);
    this.lna = options.lnaGainDb ?? 16;
    this.vga = options.vgaGainDb ?? 16;
    validateGain(this.lna, this.vga);
    this.autoFilter = options.basebandFilterHz === undefined;
    this.filter = options.basebandFilterHz ?? defaultBasebandFilterHz(this.rate);
    validateFilter(this.filter);
    this.transferBytes = options.transferBytes ?? 262144;
    if (!Number.isInteger(this.transferBytes) || this.transferBytes < 512 || this.transferBytes % 512 !== 0)
      throw bad(`transferBytes must be a positive multiple of 512, got ${this.transferBytes}`);
    this.depth = options.transfersInFlight ?? 4;
    intIn('transfersInFlight', this.depth, 1, 32);
    this.pollMs = options.counterPollMs ?? 1000;
    if (!Number.isFinite(this.pollMs) || this.pollMs < 0) throw bad(`counterPollMs must be 0 or more, got ${this.pollMs}`);
    this.freq = options.centerFrequencyHz;
    this.done = new Promise<void>((r) => (this.resolveDone = r));
  }

  get completed(): Promise<void> {
    return this.done;
  }

  /** Loss observability since the last start; a copy. */
  get continuity(): HackrfContinuity {
    return { ...this.cont };
  }

  // ---- firmware counters --------------------------------------------------------------------------------------------
  private async readM0(): Promise<M0State> {
    const d = await this.inn(REQ_GET_M0_STATE, 0, 0, M0_STATE_BYTES);
    if (d.byteLength < M0_STATE_BYTES)
      throw new DspError('SourceFailed', `HackRF state reply was ${d.byteLength} bytes, expected ${M0_STATE_BYTES}`);
    return {
      activeMode: d.getUint32(4, true),
      m0Count: d.getUint32(8, true),
      m4Count: d.getUint32(12, true),
      numShortfalls: d.getUint32(16, true),
      longestShortfall: d.getUint32(20, true),
      error: d.getUint32(36, true),
    };
  }
  /** Folds one counter reading in. The byte counters are 32 bits and wrap every 268 s at 8 MS/s, so they are summed by difference. */
  private absorb(s: M0State, bytesOnly = false): void {
    const c = this.cont;
    c.deviceProducedBytes = (c.deviceProducedBytes ?? 0) + u32diff(s.m0Count, this.prevM0);
    c.deviceSentBytes = (c.deviceSentBytes ?? 0) + u32diff(s.m4Count, this.prevM4);
    this.prevM0 = s.m0Count;
    this.prevM4 = s.m4Count;
    c.counterReads++;
    if (bytesOnly) return;
    const before = c.deviceOverrunEvents ?? 0;
    if (s.numShortfalls > before) {
      this.stats.deviceOverruns += BigInt(s.numShortfalls - before);
      // The radio says that it overran, not where or by how much: the stream is marked at the next frame.
      this.emit({ kind: 'loss', count: 'unknown', cause: 'overrun' });
    }
    c.deviceOverrunEvents = s.numShortfalls;
    c.deviceLongestOverrunBytes = s.longestShortfall;
    c.deviceError = s.error;
  }
  /** Reads the firmware counters now. Returns false when they are unavailable or the read failed. */
  async pollCounters(): Promise<boolean> {
    if (!this.running || this.cont.countersSupported !== true) return false;
    if (this.polling) {
      await this.polling;
      return true;
    }
    let ok = true;
    this.polling = (async () => {
      try {
        this.absorb(await this.readM0());
      } catch {
        this.cont.counterReadFailures++;
        ok = false;
      }
    })();
    await this.polling;
    this.polling = null;
    return ok;
  }
  private stopPolling(): void {
    if (this.pollTimer !== null) clearInterval(this.pollTimer);
    this.pollTimer = null;
  }

  get info(): SourceInfo {
    if (this.cachedInfo) return this.cachedInfo;
    const hardware: Record<string, number | string | boolean> = {
      lnaGainDb: this.lna,
      vgaGainDb: this.vga,
      ampEnabled: false,
      basebandFilterHz: this.filter,
    };
    if (this.board !== undefined) hardware.board = this.board;
    if (this.firmware !== undefined) hardware.firmware = this.firmware;
    if (this.device.productName) hardware.product = this.device.productName;
    if (this.device.serialNumber) hardware.serial = this.device.serialNumber;
    const meta: Record<string, string> = {};
    if (this.board !== undefined) meta.board = this.board;
    if (this.firmware !== undefined) meta.firmware = this.firmware;
    if (this.device.serialNumber) meta.serial = this.device.serialNumber;
    this.cachedInfo = {
      format: 'cs8',
      sampleRateHz: this.rate,
      centerFrequencyHz: this.freq,
      label: this.device.productName ?? 'HackRF One',
      centerFrequencyKnown: true,
      calibration: { state: 'uncalibrated' },
      hardware,
      capabilities: { live: true, seekable: false, retunable: true, finite: false, exactLossCounts: false },
      provenance: { kind: 'hackrf-webusb', meta },
    };
    return this.cachedInfo;
  }

  // ---- control transfers (the only place a request number is chosen) ------------------------------------------------
  private async out(request: number, value: number, index: number, data?: Uint8Array): Promise<void> {
    if (!ALLOWED_OUT.has(request)) throw new DspError('InternalError', `control request ${request} is not allowed (receive only)`);
    if (request === REQ_TRANSCEIVER_MODE && value !== MODE_OFF && value !== MODE_RECEIVE)
      throw new DspError('InternalError', `transceiver mode ${value} is not allowed (receive only)`);
    if (request === REQ_AMP_ENABLE && value !== 0) throw new DspError('InternalError', 'the RF amp must stay off');
    const setup: UsbControlSetup = { requestType: 'vendor', recipient: 'device', request, value, index };
    const r = await (data ? this.device.controlTransferOut(setup, data) : this.device.controlTransferOut(setup));
    if (r.status !== 'ok') throw new DspError('SourceFailed', `HackRF control request ${request} failed: ${r.status}`);
  }
  private async inn(request: number, value: number, index: number, length: number): Promise<DataView> {
    if (!ALLOWED_IN.has(request)) throw new DspError('InternalError', `control request ${request} is not allowed (receive only)`);
    const r = await this.device.controlTransferIn({ requestType: 'vendor', recipient: 'device', request, value, index }, length);
    if (r.status !== 'ok' || !r.data) throw new DspError('SourceFailed', `HackRF control request ${request} failed: ${r.status}`);
    return r.data;
  }
  private async applyRate(): Promise<void> {
    const p = new Uint8Array(8);
    const dv = new DataView(p.buffer);
    dv.setUint32(0, this.rate, true);
    dv.setUint32(4, 1, true);
    await this.out(REQ_SAMPLE_RATE_SET, 0, 0, p);
  }
  private async applyFilter(): Promise<void> {
    await this.out(REQ_BASEBAND_FILTER_SET, this.filter & 0xffff, this.filter >>> 16);
  }
  private async applyFrequency(): Promise<void> {
    const mhz = Math.floor(this.freq / 1_000_000);
    const p = new Uint8Array(8);
    const dv = new DataView(p.buffer);
    dv.setUint32(0, mhz, true);
    dv.setUint32(4, this.freq - mhz * 1_000_000, true);
    await this.out(REQ_SET_FREQ, 0, 0, p);
  }
  private async applyGain(): Promise<void> {
    const l = await this.inn(REQ_SET_LNA_GAIN, 0, this.lna, 1);
    if (l.byteLength < 1 || l.getUint8(0) === 0) throw new DspError('SourceFailed', `HackRF rejected LNA gain ${this.lna} dB`);
    const v = await this.inn(REQ_SET_VGA_GAIN, 0, this.vga, 1);
    if (v.byteLength < 1 || v.getUint8(0) === 0) throw new DspError('SourceFailed', `HackRF rejected VGA gain ${this.vga} dB`);
  }

  private hardwareNow(): HardwareSettings {
    return this.info.hardware as HardwareSettings;
  }
  private emit(e: StreamEvent): void {
    if (this.running) this.pending.push(e);
  }

  // ---- lifecycle ----------------------------------------------------------------------------------------------------
  async start(sink: IqSink): Promise<void> {
    if (this.disposed) throw new DspError('Disposed', 'source is disposed');
    if (this.running) throw new DspError('UnsupportedOperation', 'source already started');
    const d = this.device;
    try {
      if (!d.opened) await d.open();
      if (d.configuration === null || d.configuration === undefined) await d.selectConfiguration(1);
      await d.claimInterface(0);
      this.running = true;
      const bid = await this.inn(REQ_BOARD_ID_READ, 0, 0, 1);
      const ver = await this.inn(REQ_VERSION_STRING_READ, 0, 0, 255);
      const id = bid.getUint8(0);
      this.board = BOARD_NAMES[id] ?? `board ${id}`;
      this.firmware = new TextDecoder('ascii').decode(ver).replace(/\0+$/, '');
      this.cachedInfo = null;
      await this.applyRate();
      await this.applyFilter();
      await this.applyFrequency();
      await this.out(REQ_AMP_ENABLE, 0, 0);
      await this.applyGain();
      await this.out(REQ_TRANSCEIVER_MODE, MODE_RECEIVE, 0);
      // The firmware zeroes its counters when receive starts
      this.cont = freshContinuity();
      this.prevM0 = 0;
      this.prevM4 = 0;
      this.draining = false;
      if (this.pollMs > 0) {
        try {
          // Only asks whether the counters exist. The values are not used: read this soon after the mode change they
          // can still be the previous session's (measured), and folding those in corrupts every later difference.
          await this.readM0();
          this.cont.countersSupported = true;
          this.cont.deviceOverrunEvents = 0;
          this.cont.deviceLongestOverrunBytes = 0;
          this.cont.deviceProducedBytes = 0;
          this.cont.deviceSentBytes = 0;
        } catch {
          this.cont = freshContinuity();
          this.cont.countersSupported = false;
        }
      }
    } catch (e) {
      this.running = false;
      await this.shutdownQuietly();
      throw e instanceof DspError ? e : new DspError('SourceFailed', (e as Error).message);
    }
    if (this.everStarted) this.pending.push({ kind: 'loss', count: 'unknown', cause: 'unknown' });
    this.everStarted = true;
    this.done = new Promise<void>((r) => (this.resolveDone = r));
    this.loop = this.readLoop(sink).then(
      () => this.resolveDone(),
      (e) => {
        this.running = false;
        this.stopPolling();
        sink.fail(e instanceof DspError ? e : new DspError('SourceFailed', (e as Error).message));
        this.resolveDone();
      },
    );
    if (this.cont.countersSupported) this.pollTimer = setInterval(() => void this.pollCounters(), this.pollMs);
  }

  private async readLoop(sink: IqSink): Promise<void> {
    // Several reads stay queued so the radio always has somewhere to put samples. They are consumed in the order they
    // were submitted, whatever order their promises settle in, so samples can never be reordered.
    type Result = Awaited<ReturnType<UsbDeviceLike['transferIn']>>;
    const queue: Promise<Result>[] = [];
    const submit = (): void => {
      const p = this.device.transferIn(IN_ENDPOINT, this.transferBytes);
      p.catch(() => {}); // a read abandoned at stop must not surface as an unhandled rejection
      queue.push(p);
    };
    for (let i = 0; i < this.depth; i++) submit();
    while (this.running && queue.length > 0) {
      let r: Result;
      try {
        r = await (queue.shift() as Promise<Result>);
      } catch (e) {
        // A read that was pending when stop() released the interface is cancelled by the browser: that is the stop, not a fault.
        if (!this.running) return;
        throw e;
      }
      if (!this.running) return;
      if (!this.draining) submit();
      const ev = this.pending;
      this.pending = [];
      const bytes = r.status === 'ok' && r.data ? r.data.byteLength : 0;
      this.cont.transfers++;
      this.cont.hostBytes += bytes;
      if (r.status !== 'ok') this.cont.transportFailures++;
      else if (bytes < this.transferBytes) this.cont.shortTransfers++;
      if (r.status !== 'ok' || bytes < this.transferBytes) {
        this.stats.deviceOverruns++;
        ev.push({ kind: 'loss', count: 'unknown', cause: 'usb-drop' });
      }
      const count = bytes >> 1;
      if (bytes & 1) this.stats.truncatedBytes += 1n;
      if (count === 0 || !r.data) {
        this.pending = ev; // no sample to carry them: keep for the next frame
        continue;
      }
      // The WebUSB layer hands over a fresh buffer per transfer, so a view is safe and costs no copy.
      const data = new Int8Array(r.data.buffer, r.data.byteOffset, count * 2);
      const start = this.nextIndex;
      this.nextIndex += BigInt(count);
      let accepted = 0;
      if (sink.pressure !== 'full') {
        const frame: IqFrame = { data, count, startSample: start, ...(ev.length ? { events: ev } : {}) };
        accepted = sink.push(frame).accepted;
      } else {
        this.pending = ev;
      }
      if (accepted < count) {
        const lost = BigInt(count - accepted);
        this.stats.samplesLost += lost;
        // Dropped samples keep their index range, so the next frame's start shows the gap; the event says why.
        this.pending.push({ kind: 'loss', count: 'known', lostSamples: lost, cause: 'overrun' });
      }
      this.stats.framesOut++;
      this.stats.samplesOut += BigInt(accepted);
    }
  }

  private async shutdownQuietly(): Promise<void> {
    try {
      await this.out(REQ_TRANSCEIVER_MODE, MODE_OFF, 0);
    } catch {
      /* device may be gone */
    }
    try {
      await this.device.releaseInterface(0);
    } catch {
      /* ignore */
    }
  }

  async stop(): Promise<void> {
    if (this.running) {
      this.stopPolling();
      if (this.cont.countersSupported) {
        // Stop asking for more and let the reads in flight finish while the radio is still sending. Then the radio's
        // sent-bytes counter and the host's received bytes describe the same samples and can be compared exactly.
        // Overruns are read first: once reads stop being queued the radio overruns its buffer as a matter of course
        // (measured), and that overrun belongs to the stop, not to the samples that were delivered.
        await this.pollCounters();
        this.draining = true;
        let drained = false;
        await Promise.race([this.loop?.then(() => (drained = true)), new Promise<void>((r) => setTimeout(r, DRAIN_WAIT_MS))]);
        if (drained && this.running) {
          try {
            this.absorb(await this.readM0(), true);
            this.cont.deviceSentMinusHostBytes = (this.cont.deviceSentBytes ?? 0) - this.cont.hostBytes;
          } catch {
            this.cont.counterReadFailures++;
          }
        }
      }
      this.running = false;
      this.pending = [];
      try {
        await this.out(REQ_TRANSCEIVER_MODE, MODE_OFF, 0);
      } catch {
        /* device may be gone; carry on to release */
      }
      // Release before waiting for the read loop. A radio that has been told to stop sends nothing more, so a read that
      // is already pending would never complete and the device would stay claimed (and unusable by any other program).
      // Releasing the interface cancels that read.
      try {
        await this.device.releaseInterface(0);
      } catch {
        /* ignore */
      }
      await Promise.race([this.loop, new Promise<void>((r) => setTimeout(r, STOP_WAIT_MS))]);
    } else await this.loop;
    this.resolveDone();
  }

  async dispose(): Promise<void> {
    await this.stop();
    this.disposed = true;
    if (this.device.opened) await this.device.close();
  }

  // ---- live changes -------------------------------------------------------------------------------------------------
  async retune(centerFrequencyHz: Hz): Promise<void> {
    validateFrequency(centerFrequencyHz);
    this.freq = centerFrequencyHz;
    this.cachedInfo = null;
    if (!this.running) return;
    await this.applyFrequency();
    this.emit({ kind: 'retune', centerFrequencyHz });
  }

  async setSampleRate(hz: Hz): Promise<void> {
    validateRate(hz);
    this.rate = hz;
    if (this.autoFilter) this.filter = defaultBasebandFilterHz(hz);
    this.cachedInfo = null;
    if (!this.running) return;
    await this.applyRate();
    await this.applyFilter();
    this.emit({ kind: 'rate-change', sampleRateHz: hz });
  }

  async setGain(g: { lnaGainDb?: number; vgaGainDb?: number }): Promise<void> {
    const lna = g.lnaGainDb ?? this.lna;
    const vga = g.vgaGainDb ?? this.vga;
    validateGain(lna, vga);
    this.lna = lna;
    this.vga = vga;
    this.cachedInfo = null;
    if (!this.running) return;
    await this.applyGain();
    this.emit({ kind: 'gain-change', hardware: this.hardwareNow() });
  }
}
