/**
 * Receive-only HackRF One source over WebUSB. Protocol numbers are checked against libhackrf (host/libhackrf/src/hackrf.h,
 * enum hackrf_vendor_request) and the firmware (firmware/hackrf_usb: usb_api_transceiver.c, usb_api_m0_state.c;
 * firmware/common/user_config.c).
 *
 * Receive-only guarantee, as far as this driver can state it:
 *  - Every control transfer OUT goes through `HackrfWebusbSource.out`, which calls `assertHackrfReceiveOnlyWrite`: a closed
 *    allow-list of requests, each limited to its receive-safe values (mode OFF or RECEIVE, amp 0, antenna power 0, the
 *    antenna-power option clear-all, the plain set-frequency request, sample rate and baseband filter in range). Every
 *    control transfer IN goes through `inn`, which calls `assertHackrfReceiveOnlyRead`. There is no bulk OUT, no transmit
 *    mode, no TX gain request. Every control transfer has a timeout; a timeout is a failed step.
 *  - Attach order: identify the board and USB API version (reads only); refuse a board that is not a HackRF One, a device
 *    whose API version is unknown or below 1.06 (mode cannot be read); on API 1.08 or later send the option-clear (request
 *    48, value 0x1B6), the ONLY write allowed before mode OFF, and refuse the start if it fails; mode OFF; read the
 *    firmware's `active_mode` (request 41) until idle; only then antenna power off. Then rate, filter, frequency, amp off,
 *    gains, mode RECEIVE, read until receive, antenna power off again (the last word is the driver's, after the firmware
 *    could last have changed the port). `running` and the setters stay shut until all of that is done.
 *  - Why the option-clear comes first: the firmware applies a per-direction antenna-power option (set by another program,
 *    e.g. hackrf_biast) whenever the radio enters that direction, asynchronously after the mode request is acknowledged.
 *    OFF itself can therefore power the port. The option exists only from USB API 1.08, so below that nothing can be
 *    cleared and nothing needs to be. A brief powered interval on mode entry cannot be excluded on a device whose option
 *    could not be cleared; that is why such a device (API 1.08 or later, option-clear failed) is refused.
 *  - Every exit (stop, failed start, read-loop error, dispose): option-clear (API 1.08 or later), mode OFF, read until
 *    idle where the mode is readable, antenna power off after that confirmation, release. If the order could not be
 *    guaranteed the status says so ('sent-order-unconfirmed'), never 'commanded'.
 *  - The firmware has NO read-back for antenna power, so it is only ever reported as "commanded".
 *  - Status (`safety`) reports the device state as far as the firmware reveals it, not the voltage on any connector.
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
  readonly manufacturerName?: string | undefined;
  readonly serialNumber?: string | undefined;
  /** WebUSB `USBDevice` bcdDevice fields; libhackrf uses bcdDevice as the firmware's USB API version (0x0108 = 1.08). */
  readonly deviceVersionMajor?: number | undefined;
  readonly deviceVersionMinor?: number | undefined;
  readonly deviceVersionSubminor?: number | undefined;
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
  /** Longest wait for any one control transfer, ms. Default 5000. A timeout fails the step and takes the safe exit. */
  controlTimeoutMs?: number;
  /** When set, start refuses unless the device reports exactly this serial number (before any request is sent). */
  requiredSerial?: string;
  /** How often the firmware's active mode is read while waiting for a mode change, ms. Default 20. */
  modePollMs?: number;
  /** Longest wait for the firmware to report the requested mode, ms. Default 2000. */
  modeTimeoutMs?: number;
}

/** Last active mode read back from the firmware (request 41), as a name. 'not-read' until a read succeeded. */
export type HackrfModeObserved = 'not-read' | 'idle' | 'wait' | 'receive' | 'transmit' | 'other';
/**
 * Outcome of establishing that the radio is idle before it is reprogrammed, reset at every start:
 *  - 'not-checked': start has not got that far;
 *  - 'verified': OFF was sent and the firmware then reported idle;
 *  - 'unverified': OFF was sent and acknowledged, but the firmware is too old to report its mode;
 *  - 'still-active': the firmware kept reporting a mode other than idle; start fails with the radio left in OFF.
 */
export type HackrfModeOutcome = 'not-checked' | 'verified' | 'unverified' | 'still-active';
/** Same for entering receive: 'failed' = the firmware reported a mode other than receive (start fails). */
export type HackrfReceiveOutcome = 'not-checked' | 'verified' | 'unverified' | 'failed';
/** What was done to an output the firmware cannot read back. 'commanded' never means 'confirmed'. */
export type HackrfCommandOutcome = 'not-sent' | 'commanded' | 'failed' | 'timed-out';
/**
 * Outcome of a step on the way out. 'commanded' (antenna power off) is used only when the write was sent AFTER the firmware
 * could last have changed the port (after mode OFF was confirmed, or on firmware that has no antenna option);
 * 'sent-order-unconfirmed' means it was sent but the firmware may have re-applied its own option afterwards.
 */
export type HackrfExitOutcome = 'none' | 'commanded' | 'sent-order-unconfirmed' | 'failed' | 'timed-out';
/** Reading the mode back after OFF on the way out. */
export type HackrfExitConfirm = 'none' | 'verified' | 'failed' | 'timed-out';

/** What this driver did to the radio and what it could observe. Fields named *Commanded or *Verified say which. */
export interface HackrfSafetyStatus {
  /** Mode OFF write was the first write after claim. */
  modeOffOutcome: HackrfModeOutcome;
  modeObserved: HackrfModeObserved;
  receiveOutcome: HackrfReceiveOutcome;
  /** Antenna power off (request 23, value 0), at attach before receive and after receive was entered. */
  antennaPowerOff: HackrfCommandOutcome;
  /** Always false: the firmware has no read for antenna power, so it can never be confirmed from here. */
  antennaPowerVerified: false;
  antennaPowerNote: string;
  /**
   * The firmware's antenna-power option for the OFF, RX and TX directions written to CLEAR (request 48, value 0x1B6, USB API
   * 1.08 or later). 'unsupported': API 1.06 or 1.07, where that option does not exist. Any 'failed' or 'timed-out' on API
   * 1.08 or later makes start fail.
   */
  antennaOption: 'not-sent' | 'commanded' | 'unsupported' | 'failed' | 'timed-out';
  /** RF amp off (request 17, value 0). Not readable back either. */
  ampOff: HackrfCommandOutcome;
  ampVerified: false;
  /** The last stop, failed start or read-loop error: was mode OFF accepted, and was the interface released. */
  lastExitOption: HackrfExitOutcome | 'unsupported';
  lastExitOff: HackrfExitOutcome;
  lastExitOffConfirmed: HackrfExitConfirm;
  lastExitAntennaOff: HackrfExitOutcome;
  lastExitRelease: 'none' | 'released' | 'failed';
  /** Firmware USB API version from bcdDevice (0x0108 = 1.08), or null if the device did not report one. */
  usbApiVersion: number | null;
  serial: string | undefined;
}
const ANTENNA_NOTE =
  'The HackRF firmware has no read for antenna power. It was commanded off; whether the port is unpowered cannot be confirmed from software.';
const freshSafety = (serial: string | undefined, api: number | null): HackrfSafetyStatus => ({
  modeOffOutcome: 'not-checked',
  modeObserved: 'not-read',
  receiveOutcome: 'not-checked',
  antennaPowerOff: 'not-sent',
  antennaPowerVerified: false,
  antennaPowerNote: ANTENNA_NOTE,
  antennaOption: 'not-sent',
  ampOff: 'not-sent',
  ampVerified: false,
  lastExitOption: 'none',
  lastExitOff: 'none',
  lastExitOffConfirmed: 'none',
  lastExitAntennaOff: 'none',
  lastExitRelease: 'none',
  usbApiVersion: api,
  serial,
});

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
/** HACKRF_VENDOR_REQUEST_ANTENNA_ENABLE: value 0 off, 1 on (firmware usb_api_transceiver.c). Only 0 is ever sent. */
const REQ_ANTENNA_ENABLE = 23;
/**
 * HACKRF_VENDOR_REQUEST_SET_USER_BIAS_T_OPTS. Source: greatscottgadgets/hackrf firmware/common/user_config.c, function
 * user_config_set_bias_t_opts and the comment above it (tag v2024.02.1); request handler
 * usb_vendor_request_user_config_set_bias_t_opts in firmware/hackrf_usb/usb_api_register.c. The request and the whole option
 * are absent from tags v2022.09.1 and v2023.01.1 (no user_config, no request 48), so they arrive with USB API 1.08
 * (libhackrf hackrf_set_user_bias_t_opts requires 0x0108). The three options are static RAM variables, lost at power-off.
 * The firmware applies the one for a direction (rf_path_set_antenna 1 for SET, 0 for CLEAR, nothing for NOP) whenever the
 * radio enters that direction (user_config_on_rf_path_direction_change).
 *
 *   wValue bits   meaning                                   firmware test
 *   0..1          OFF-direction option (0 NOP, 2 CLEAR, 3 SET)   value & 0x3
 *   2             1 = write the OFF field                         value & 0x4
 *   3..4          RX-direction option                             (value & 0x18) >> 3
 *   5             1 = write the RX field                          value & 0x20
 *   6..7          TX-direction option                             (value & 0xC0) >> 6
 *   8             1 = write the TX field                          value & 0x100
 *   9..15         ignored
 *
 *   0x1B6 = 0x100 (write TX) | 0x80 (TX = 0b10 CLEAR) | 0x20 (write RX) | 0x10 (RX = 0b10 CLEAR) | 0x04 (write OFF) | 0x02
 *   (OFF = 0b10 CLEAR). Each direction's update bit is set and its option field reads 0b10, so every direction is written
 *   to CLEAR, and no field reads 0b11 (SET), so nothing can be switched on by it.
 */
const REQ_SET_USER_BIAS_T_OPTS = 48;
const USER_BIAS_T_ALL_CLEAR = 0x1b6;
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
/** firmware m0_state.h active_mode values. */
const M0_IDLE = 0;
const M0_WAIT = 1;
const M0_RX = 2;
const M0_TX_START = 3;
const M0_TX_RUN = 4;
const API_M0_STATE = 0x0106;
const API_USER_BIAS_OPTS = 0x0108;
/** Longest wait for one control transfer, ms. Ordinary transfers take milliseconds; this tolerates a firmware busy flushing yet cannot hang. */
const CONTROL_TIMEOUT_MS = 5000;

const IN_ENDPOINT = 1;
const BOARD_NAMES: Readonly<Record<number, string>> = {
  2: 'HackRF One (before r9)',
  4: 'HackRF One (r9 or later)',
};
/** hackrf.h enum hackrf_board_id: BOARD_ID_HACKRF1_OG (2) and BOARD_ID_HACKRF1_R9 (4). Others are refused, not reviewed. */
export const HACKRF_ONE_BOARD_IDS: readonly number[] = [2, 4];

/** bcdDevice as libhackrf's USB API version (0x0108 = 1.08), from the WebUSB fields; null if the device did not report them. */
const apiVersionOf = (d: UsbDeviceLike): number | null =>
  d.deviceVersionMajor === undefined || d.deviceVersionMinor === undefined || d.deviceVersionSubminor === undefined
    ? null
    : (d.deviceVersionMajor << 8) | (d.deviceVersionMinor << 4) | d.deviceVersionSubminor;
const modeName = (m: number): HackrfModeObserved =>
  m === M0_IDLE ? 'idle' : m === M0_WAIT ? 'wait' : m === M0_RX ? 'receive' : m === M0_TX_START || m === M0_TX_RUN ? 'transmit' : 'other';
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** A control transfer or release that did not answer in time. */
class HackrfTimeout extends DspError {
  constructor(message: string) {
    super('SourceFailed', message);
  }
}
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

const isU16 = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= 0xffff;
const refuse = (msg: string) => new DspError('InternalError', `${msg} (receive only)`);
const RATE_MIN = 1_000_000;
const RATE_MAX = 20_000_000;
const FREQ_MIN = 1_000_000;
const FREQ_MAX = 6_000_000_000;

/**
 * The single check every control transfer OUT passes. Throws unless the request is on the closed allow-list AND every
 * field has the one shape that request is allowed to have. Pure: it touches no device. Arguments are checked as received
 * (a value above 65535 would be truncated by WebUSB, so it is refused, never wrapped).
 *
 *   1  TRANSCEIVER_MODE: value 0 (OFF) or 1 (RECEIVE); index 0; no data. Mode 2 is transmit, 3 sweep, 4 CPLD update.
 *   6  SAMPLE_RATE_SET: value 0, index 0, 8 bytes (rate u32 in 1..20 MHz, divider u32 = 1).
 *   7  BASEBAND_FILTER_BANDWIDTH_SET: filter width = index<<16 | value, one of the 16 widths; no data.
 *  16  SET_FREQ (the plain request; 24, explicit, is refused): value 0, index 0, 8 bytes (MHz u32, Hz u32 < 1e6).
 *  17  AMP_ENABLE: value 0 only.
 *  23  ANTENNA_ENABLE: value 0 only.
 *  48  SET_USER_BIAS_T_OPTS: the one value that sets the OFF, RX and TX options to CLEAR (0x1B6); see the bit table.
 */
export function assertHackrfReceiveOnlyWrite(request: number, value: number, index: number, data?: Uint8Array): void {
  if (!isU16(request) || !isU16(value) || !isU16(index)) throw refuse('control request, value and index must be integers from 0 to 65535');
  if (data !== undefined && !(data instanceof Uint8Array)) throw refuse('control data must be a Uint8Array');
  const len = data === undefined ? 0 : data.length;
  const plain = (name: string, v: number): void => {
    if (value !== v || index !== 0 || len !== 0) throw refuse(`${name} must be value ${v}, index 0, no data`);
  };
  switch (request) {
    case REQ_TRANSCEIVER_MODE:
      if (value !== MODE_OFF && value !== MODE_RECEIVE) throw refuse(`transceiver mode ${value} is not allowed`);
      if (index !== 0 || len !== 0) throw refuse('transceiver mode takes index 0 and no data');
      return;
    case REQ_SAMPLE_RATE_SET: {
      if (value !== 0 || index !== 0 || len !== 8) throw refuse('sample rate must be value 0, index 0, 8 bytes');
      const dv = new DataView((data as Uint8Array).buffer, (data as Uint8Array).byteOffset, 8);
      const hz = dv.getUint32(0, true);
      if (hz < RATE_MIN || hz > RATE_MAX) throw refuse(`sample rate ${hz} is out of range`);
      if (dv.getUint32(4, true) !== 1) throw refuse('sample rate divider must be 1');
      return;
    }
    case REQ_BASEBAND_FILTER_SET:
      if (len !== 0) throw refuse('baseband filter takes no data');
      if (!HACKRF_BASEBAND_FILTERS_HZ.includes(index * 65536 + value))
        throw refuse(`baseband filter ${index * 65536 + value} is not a listed width`);
      return;
    case REQ_SET_FREQ: {
      if (value !== 0 || index !== 0 || len !== 8) throw refuse('frequency must be value 0, index 0, 8 bytes');
      const dv = new DataView((data as Uint8Array).buffer, (data as Uint8Array).byteOffset, 8);
      const mhz = dv.getUint32(0, true);
      const rem = dv.getUint32(4, true);
      const hz = mhz * 1_000_000 + rem;
      if (rem >= 1_000_000 || hz < FREQ_MIN || hz > FREQ_MAX) throw refuse(`frequency ${hz} is out of range`);
      return;
    }
    case REQ_AMP_ENABLE:
      plain('the RF amp request', 0);
      return;
    case REQ_ANTENNA_ENABLE:
      plain('the antenna power request', 0);
      return;
    case REQ_SET_USER_BIAS_T_OPTS:
      plain('the user bias tee option request', USER_BIAS_T_ALL_CLEAR);
      return;
    default:
      throw refuse(`control request ${request} is not allowed`);
  }
}

/**
 * The check every control transfer IN passes (explicit allow-list; request 21, TX VGA gain, is not on it). The gain
 * requests are IN by protocol and the gain rides in the index field, so their ranges and steps are checked here too.
 */
export function assertHackrfReceiveOnlyRead(request: number, value: number, index: number, length: number): void {
  if (!isU16(request) || !isU16(value) || !isU16(index) || !isU16(length))
    throw refuse('control request, value, index and length must be integers from 0 to 65535');
  const shape = (v: number, i: number, l: number, name: string): void => {
    if (value !== v || index !== i || length !== l) throw refuse(`${name} must be value ${v}, index ${i}, length ${l}`);
  };
  switch (request) {
    case REQ_BOARD_ID_READ:
      shape(0, 0, 1, 'board id read');
      return;
    case REQ_VERSION_STRING_READ:
      shape(0, 0, 255, 'version read');
      return;
    case REQ_GET_M0_STATE:
      shape(0, 0, M0_STATE_BYTES, 'state read');
      return;
    case REQ_SET_LNA_GAIN:
      if (value !== 0 || length !== 1 || index < 0 || index > 40 || index % 8 !== 0)
        throw refuse(`LNA gain ${index} is not value 0, 0..40 step 8, length 1`);
      return;
    case REQ_SET_VGA_GAIN:
      if (value !== 0 || length !== 1 || index < 0 || index > 62 || index % 2 !== 0)
        throw refuse(`VGA gain ${index} is not value 0, 0..62 step 2, length 1`);
      return;
    default:
      throw refuse(`control request ${request} is not allowed`);
  }
}

/** libhackrf `compute_baseband_filter_bw`: the largest width not above `hz`, or the smallest when none fits. */
export function defaultBasebandFilterHz(sampleRateHz: Hz): Hz {
  const target = 0.75 * sampleRateHz;
  let best = HACKRF_BASEBAND_FILTERS_HZ[0] as number;
  for (const f of HACKRF_BASEBAND_FILTERS_HZ) if (f <= target) best = f;
  return best;
}

function validateFrequency(hz: number): void {
  intIn('centerFrequencyHz', hz, FREQ_MIN, FREQ_MAX);
}
function validateRate(hz: number): void {
  intIn('sampleRateHz', hz, RATE_MIN, RATE_MAX);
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
  private claimed = false;
  private starting: Promise<void> | null = null;
  private stopping: Promise<void> | null = null;
  private gen = 0;
  private status: HackrfSafetyStatus;
  private readonly requiredSerial: string | undefined;
  private readonly modePollMs: number;
  private readonly modeTimeoutMs: number;
  private readonly controlTimeoutMs: number;
  /** The board was identified as something other than a HackRF One: it gets no writes at all, only a release. */
  private refusedBoard = false;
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
    this.requiredSerial = options.requiredSerial;
    this.modePollMs = options.modePollMs ?? 20;
    this.modeTimeoutMs = options.modeTimeoutMs ?? 2000;
    if (!Number.isFinite(this.modePollMs) || this.modePollMs < 0) throw bad(`modePollMs must be 0 or more, got ${this.modePollMs}`);
    if (!Number.isFinite(this.modeTimeoutMs) || this.modeTimeoutMs < 0)
      throw bad(`modeTimeoutMs must be 0 or more, got ${this.modeTimeoutMs}`);
    this.controlTimeoutMs = options.controlTimeoutMs ?? CONTROL_TIMEOUT_MS;
    if (!Number.isFinite(this.controlTimeoutMs) || this.controlTimeoutMs <= 0)
      throw bad(`controlTimeoutMs must be more than 0, got ${this.controlTimeoutMs}`);
    this.status = freshSafety(device.serialNumber, apiVersionOf(device));
    this.freq = options.centerFrequencyHz;
    this.done = new Promise<void>((r) => (this.resolveDone = r));
  }

  get completed(): Promise<void> {
    return this.done;
  }

  /** What this driver commanded and what it observed about the radio's mode; a copy. See HackrfSafetyStatus. */
  get safety(): HackrfSafetyStatus {
    return { ...this.status };
  }

  /** Serial number the device reports, so a caller can check it is the unit it meant to open. */
  get serial(): string | undefined {
    return this.device.serialNumber;
  }

  private setStatus(patch: Partial<HackrfSafetyStatus>): void {
    this.status = { ...this.status, ...patch };
    this.cachedInfo = null;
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
      // Deprecated alias: says only that this driver never enables the amp, not that it was read back. Use ampOff.
      ampEnabled: false,
      basebandFilterHz: this.filter,
      modeObserved: this.status.modeObserved,
      antennaPowerOff: this.status.antennaPowerOff,
      antennaPowerVerified: false,
      ampOff: this.status.ampOff,
      ampVerified: false,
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
  private withTimeout<T>(what: string, p: Promise<T>): Promise<T> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const limit = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new HackrfTimeout(`${what} timed out after ${this.controlTimeoutMs} ms`)), this.controlTimeoutMs);
    });
    return Promise.race([p, limit]).finally(() => clearTimeout(timer));
  }
  private async out(request: number, value: number, index: number, data?: Uint8Array): Promise<void> {
    assertHackrfReceiveOnlyWrite(request, value, index, data);
    const setup: UsbControlSetup = { requestType: 'vendor', recipient: 'device', request, value, index };
    const r = await this.withTimeout(
      `HackRF control request ${request}`,
      data ? this.device.controlTransferOut(setup, data) : this.device.controlTransferOut(setup),
    );
    if (r.status !== 'ok') throw new DspError('SourceFailed', `HackRF control request ${request} failed: ${r.status}`);
  }
  private async inn(request: number, value: number, index: number, length: number): Promise<DataView> {
    assertHackrfReceiveOnlyRead(request, value, index, length);
    const r = await this.withTimeout(
      `HackRF control request ${request}`,
      this.device.controlTransferIn({ requestType: 'vendor', recipient: 'device', request, value, index }, length),
    );
    if (r.status !== 'ok' || !r.data) throw new DspError('SourceFailed', `HackRF control request ${request} failed: ${r.status}`);
    return r.data;
  }
  /** Antenna power off, commanded. Callers order it after the mode change it must outlast. */
  private async antennaOff(): Promise<void> {
    try {
      await this.out(REQ_ANTENNA_ENABLE, 0, 0);
    } catch (e) {
      this.setStatus({ antennaPowerOff: e instanceof HackrfTimeout ? 'timed-out' : 'failed' });
      throw e;
    }
    this.setStatus({ antennaPowerOff: 'commanded' });
  }
  /**
   * Reads the firmware's active mode until it is `target`. The mode request is applied asynchronously, so this is the only
   * proof of the mode. Returns 'verified'. Throws when the mode cannot be read (callers have already refused USB API
   * below 1.06), when a transmit mode is seen on the way to receive, or when the mode is not reached in time. `g` null is
   * the exit path, which must not be cancelled and does not touch the start outcomes.
   */
  private async confirmMode(target: number, g: number | null, record = true): Promise<'verified'> {
    const isOff = target === M0_IDLE;
    // `unverified`: the mode could not be read. Otherwise the mode was read and is wrong or never arrived.
    const fail = (unverified: boolean): void => {
      if (!record) return;
      this.setStatus(
        isOff ? { modeOffOutcome: unverified ? 'unverified' : 'still-active' } : { receiveOutcome: unverified ? 'unverified' : 'failed' },
      );
    };
    const deadline = Date.now() + this.modeTimeoutMs;
    for (;;) {
      let st: M0State;
      try {
        st = await this.readM0();
      } catch (e) {
        fail(true);
        if (e instanceof HackrfTimeout) throw e;
        throw new DspError('SourceFailed', `cannot read the radio's mode, so its state is unknown: ${(e as Error).message}`);
      }
      if (g !== null) this.chk(g);
      this.setStatus({ modeObserved: modeName(st.activeMode) });
      if (st.activeMode === target) return 'verified';
      if (!isOff && (st.activeMode === M0_TX_START || st.activeMode === M0_TX_RUN)) {
        fail(false);
        throw new DspError('SourceFailed', 'the radio reports a transmit mode while receive was requested');
      }
      if (Date.now() >= deadline) {
        fail(false);
        throw new DspError(
          'SourceFailed',
          `the radio did not reach mode ${target} in ${this.modeTimeoutMs} ms (it reports ${st.activeMode})`,
        );
      }
      await sleep(this.modePollMs);
      if (g !== null) this.chk(g);
    }
  }
  /** Throws when stop() or dispose() ran since this start began. */
  private chk(g: number): void {
    if (g !== this.gen) throw new DspError('SourceFailed', 'start cancelled by stop');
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
    if (this.running || this.starting || this.stopping)
      throw new DspError('UnsupportedOperation', 'source already started, starting or stopping');
    const g = ++this.gen;
    const p = this.attach(sink, g);
    this.starting = p;
    try {
      await p;
    } finally {
      if (this.starting === p) this.starting = null;
    }
  }

  private async attach(sink: IqSink, g: number): Promise<void> {
    const d = this.device;
    this.status = freshSafety(d.serialNumber, apiVersionOf(d));
    this.cachedInfo = null;
    this.cont = freshContinuity();
    this.refusedBoard = false;
    if (this.requiredSerial !== undefined && d.serialNumber !== this.requiredSerial)
      throw new DspError('InvalidParameter', 'the device serial number does not match the required serial; nothing was sent to it');
    const api = this.status.usbApiVersion;
    if (api === null)
      throw new DspError(
        'SourceFailed',
        'the device did not report its USB API version, so its antenna power option cannot be handled; nothing was sent to it',
      );
    if (api < API_M0_STATE)
      throw new DspError(
        'SourceFailed',
        `USB API ${api.toString(16)} is below 1.06, so the radio's mode cannot be read back; nothing was sent to it`,
      );
    try {
      if (!d.opened) await d.open();
      this.chk(g);
      if ((d.configuration as { configurationValue?: number } | null | undefined)?.configurationValue !== 1) await d.selectConfiguration(1);
      this.chk(g);
      await d.claimInterface(0);
      this.claimed = true;
      this.chk(g);
      const bid = await this.inn(REQ_BOARD_ID_READ, 0, 0, 1);
      this.chk(g);
      const ver = await this.inn(REQ_VERSION_STRING_READ, 0, 0, 255);
      this.chk(g);
      const id = bid.getUint8(0);
      this.firmware = new TextDecoder('ascii').decode(ver).replace(/\0+$/, '');
      if (!HACKRF_ONE_BOARD_IDS.includes(id)) {
        this.refusedBoard = true;
        throw new DspError('SourceFailed', `board id ${id} is not a HackRF One (2 or 4); only the HackRF One is supported`);
      }
      this.board = BOARD_NAMES[id];
      this.cachedInfo = null;
      // The only write allowed before mode OFF: clear the antenna-power option for every direction, so that entering OFF
      // (and later RX) cannot power the port. Fatal if it fails: the option could not be cleared, so the port could be powered.
      if (api >= API_USER_BIAS_OPTS) {
        try {
          await this.out(REQ_SET_USER_BIAS_T_OPTS, USER_BIAS_T_ALL_CLEAR, 0);
        } catch (e) {
          this.setStatus({ antennaOption: e instanceof HackrfTimeout ? 'timed-out' : 'failed' });
          throw new DspError('SourceFailed', `the antenna power option could not be cleared, so start is refused: ${(e as Error).message}`);
        }
        this.setStatus({ antennaOption: 'commanded' });
      } else this.setStatus({ antennaOption: 'unsupported' });
      this.chk(g);
      await this.out(REQ_TRANSCEIVER_MODE, MODE_OFF, 0);
      this.chk(g);
      this.setStatus({ modeOffOutcome: await this.confirmMode(M0_IDLE, g) });
      // After the confirmation: the firmware has finished entering OFF, so nothing of its own can follow this write.
      await this.antennaOff();
      this.chk(g);
      await this.applyRate();
      this.chk(g);
      await this.applyFilter();
      this.chk(g);
      await this.applyFrequency();
      this.chk(g);
      try {
        await this.out(REQ_AMP_ENABLE, 0, 0);
      } catch (e) {
        this.setStatus({ ampOff: e instanceof HackrfTimeout ? 'timed-out' : 'failed' });
        throw e;
      }
      this.setStatus({ ampOff: 'commanded' });
      this.chk(g);
      await this.applyGain();
      this.chk(g);
      await this.out(REQ_TRANSCEIVER_MODE, MODE_RECEIVE, 0);
      // The firmware applies its option when the mode is entered, after the acknowledgement: confirm the mode first, so the
      // antenna-off that follows is the last word.
      this.setStatus({ receiveOutcome: await this.confirmMode(M0_RX, g) });
      await this.antennaOff();
      this.chk(g);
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
      this.chk(g);
      // Only now: OFF sent and confirmed, receive confirmed, antenna-off last. Setters and the read loop wait for this.
      this.running = true;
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
      async (e) => {
        this.running = false;
        this.stopPolling();
        // The radio must not be left receiving with the interface claimed: OFF and release first, then tell the sink.
        await this.shutdownQuietly();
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

  /**
   * The exit, every time: option-clear (API 1.08 or later), mode OFF, read the mode until idle where it is readable, antenna
   * power off AFTER that, release. Each is attempted whatever the others did; what happened is recorded in the status.
   * A board that was refused gets nothing but the release.
   */
  private async shutdownQuietly(): Promise<void> {
    if (!this.claimed) return;
    this.claimed = false;
    // Past the version check in attach(), so known; 0 (the oldest) only to keep the type simple.
    const api = this.status.usbApiVersion ?? 0;
    const kind = (e: unknown): 'failed' | 'timed-out' => (e instanceof HackrfTimeout ? 'timed-out' : 'failed');
    if (!this.refusedBoard) {
      if (api >= API_USER_BIAS_OPTS) {
        try {
          await this.out(REQ_SET_USER_BIAS_T_OPTS, USER_BIAS_T_ALL_CLEAR, 0);
          this.setStatus({ lastExitOption: 'commanded' });
        } catch (e) {
          this.setStatus({ lastExitOption: kind(e) });
        }
      } else this.setStatus({ lastExitOption: 'unsupported' });
      let offSent = false;
      try {
        await this.out(REQ_TRANSCEIVER_MODE, MODE_OFF, 0);
        offSent = true;
        this.setStatus({ lastExitOff: 'commanded' });
      } catch (e) {
        this.setStatus({ lastExitOff: kind(e) }); /* device may be gone */
      }
      let confirmed = false;
      this.setStatus({ modeObserved: 'not-read' });
      if (offSent) {
        // The mode is readable: attach() refused every device below USB API 1.06 before claiming it.
        try {
          await this.confirmMode(M0_IDLE, null, false);
          confirmed = true;
          this.setStatus({ lastExitOffConfirmed: 'verified' });
        } catch (e) {
          this.setStatus({ lastExitOffConfirmed: kind(e) });
        }
      }
      // 'commanded' only if the firmware cannot have changed the port after this write: OFF confirmed, or no option exists.
      const ordered = confirmed || api < API_USER_BIAS_OPTS;
      try {
        await this.out(REQ_ANTENNA_ENABLE, 0, 0);
        this.setStatus({ lastExitAntennaOff: ordered ? 'commanded' : 'sent-order-unconfirmed' });
      } catch (e) {
        this.setStatus({ lastExitAntennaOff: kind(e) });
      }
    }
    try {
      await this.withTimeout('releasing the interface', this.device.releaseInterface(0));
      this.setStatus({ lastExitRelease: 'released' });
    } catch {
      this.setStatus({ lastExitRelease: 'failed' });
    }
  }

  /** Stops, whatever state start is in: a start in progress is cancelled and awaited first. Calls overlap safely. */
  stop(): Promise<void> {
    this.gen++;
    this.stopping ??= this.stopNow().finally(() => {
      this.stopping = null;
    });
    return this.stopping;
  }

  private async stopNow(): Promise<void> {
    if (this.starting) {
      try {
        await this.starting;
      } catch {
        /* the cancelled start already shut the radio down */
      }
    }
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
      // Release comes before waiting for the read loop. A radio that has been told to stop sends nothing more, so a read that
      // is already pending would never complete and the device would stay claimed (and unusable by any other program).
      // Releasing the interface cancels that read.
      await this.shutdownQuietly();
      await Promise.race([this.loop, new Promise<void>((r) => setTimeout(r, STOP_WAIT_MS))]);
    } else await this.loop;
    if (this.claimed) await this.shutdownQuietly();
    this.resolveDone();
  }

  async dispose(): Promise<void> {
    await this.stop();
    this.disposed = true;
    if (this.device.opened) await this.device.close();
  }

  // ---- live changes -------------------------------------------------------------------------------------------------
  private refuseWhileStarting(): void {
    if (this.starting)
      throw new DspError('UnsupportedOperation', 'the radio is still starting; nothing is sent to it until OFF and receive are confirmed');
  }

  async retune(centerFrequencyHz: Hz): Promise<void> {
    this.refuseWhileStarting();
    validateFrequency(centerFrequencyHz);
    if (!this.running) {
      this.freq = centerFrequencyHz;
      this.cachedInfo = null;
      return;
    }
    const before = this.freq;
    this.freq = centerFrequencyHz;
    try {
      await this.applyFrequency();
    } catch (e) {
      this.freq = before;
      throw e;
    }
    this.cachedInfo = null;
    this.emit({ kind: 'retune', centerFrequencyHz });
  }

  async setSampleRate(hz: Hz): Promise<void> {
    this.refuseWhileStarting();
    validateRate(hz);
    const before = { rate: this.rate, filter: this.filter };
    this.rate = hz;
    if (this.autoFilter) this.filter = defaultBasebandFilterHz(hz);
    if (!this.running) {
      this.cachedInfo = null;
      return;
    }
    try {
      await this.applyRate();
      await this.applyFilter();
    } catch (e) {
      this.rate = before.rate;
      this.filter = before.filter;
      throw e;
    }
    this.cachedInfo = null;
    this.emit({ kind: 'rate-change', sampleRateHz: hz });
  }

  async setGain(g: { lnaGainDb?: number; vgaGainDb?: number }): Promise<void> {
    this.refuseWhileStarting();
    const lna = g.lnaGainDb ?? this.lna;
    const vga = g.vgaGainDb ?? this.vga;
    validateGain(lna, vga);
    const before = { lna: this.lna, vga: this.vga };
    this.lna = lna;
    this.vga = vga;
    if (!this.running) {
      this.cachedInfo = null;
      return;
    }
    try {
      await this.applyGain();
    } catch (e) {
      this.lna = before.lna;
      this.vga = before.vga;
      throw e;
    }
    this.cachedInfo = null;
    this.emit({ kind: 'gain-change', hardware: this.hardwareNow() });
  }
}
