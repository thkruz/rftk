/**
 * Receive-only RTL-SDR source over WebUSB: Realtek RTL2832U demodulator with a Rafael Micro R820T or R820T2 tuner, and
 * the RTL-SDR Blog V4 (R828D) and V4 Lite.
 *
 * NOT CONFIRMED ON HARDWARE: the V4 and V4 Lite paths have never run on a real stick. They are checked against register
 * traces recorded from the reference C code compiled with a simulated chip (test/fixtures/blog-v4/). `info.hardware`
 * says so with `modelUnconfirmed: true`.
 *
 * Register-level port of librtlsdr, RTL-SDR Blog fork (https://github.com/rtlsdrblog/rtl-sdr-blog), commit
 * 81c394da3c97542734d16899d8b34c2fb62d76ba, files src/librtlsdr.c and src/tuner_r82xx.c.
 *   librtlsdr.c:    Copyright (C) 2012-2014 Steve Markgraf, Copyright (C) 2012 Dimitri Stolnikov.
 *   tuner_r82xx.c:  Copyright (C) 2013 Mauro Carvalho Chehab, Copyright (C) 2013 Steve Markgraf, with RTL-SDR Blog changes.
 * Both are licensed GPL-2.0-or-later; this port is distributed under rftk's AGPL-3.0-or-later, which the "or later"
 * grant permits. Function names in the comments below are the librtlsdr functions each block mirrors.
 *
 * Scope of the port: baseband init, FIR, demod and USB/system register access, I2C repeater, R820T probe, r82xx init
 * (filter calibration, system frequency select), mux and PLL programming with the lock check, bandwidth and IF,
 * sample-rate resampler ratio, ppm correction, tuner AGC and manual gain, buffer reset and bulk reads. General GPIO control
 * is deliberately not ported (see "Known limitation" below).
 * Not ported: other tuners (E4000, FC0012, FC0013, FC2580, an R828D on any stick but the Blog V4: start fails with a
 * clear error), direct sampling (frequencies below 24 MHz are rejected instead, except on the V4 and V4 Lite, whose
 * upconverter covers them), offset tuning, the EEPROM "force bias tee" flag and the RTL digital AGC.
 *
 * The RTL2832U has no transmit path: it is a receiver and demodulator only, so this module has no transmit code to omit.
 *
 * Receive-only guarantee: the antenna port can carry DC (the bias tee, GPIO 0 on RTL-SDR Blog sticks). This driver can
 * never turn it on or write the EEPROM, and drives no GPIO high but one: GPIO 5 on a Blog V4 or V4 Lite, which switches
 * the HF upconverter on newer batches and is high above 28.8 MHz. Every register or control write goes through `ctlOut`,
 * which calls `assertReceiveOnlyWrite`; see that function for exactly what is refused. At start the driver reads the
 * GPIO output register as early as the init order allows (right after the first dummy write, again after baseband init,
 * and in a `finally`-style path if the start fails for any reason, e.g. a tuner that is not an R820T), reports what it
 * found (`biasTeeObserved`) and, if bit 0 was high, clears only that bit and reads it back (`biasTeeForcedOff`:
 * 'not-needed' | 'verified' | 'unverified' | 'still-on' | 'not-checked'). If the state cannot be read, or the read-back
 * fails, the start fails and says so: the bias tee may still be on and the user should unplug the radio to clear it.
 * Whether the GPO register can be read before baseband init on real hardware is not known (no hardware evidence).
 *
 * What is reported is the GPO register latch (what the chip was told to drive), not the voltage on the antenna
 * connector. Some dongles have an always-on bias tee, or a hard-wired DC feed, that no register controls: this driver
 * cannot see or switch those off, and "off" here never proves there is no DC on the connector.
 *
 * Known limitation: because the guard refuses every GPIO write that could drive a pin high, other features that need
 * a GPIO output high are not available through this driver. That includes the KerberosSDR noise source (GPIO 0), GPIO-switched
 * band or antenna selection on other dongles, and librtlsdr's GPIO 4 tuner reset and GPIO 6 FC0012 band switch if
 * FC-series tuners are ever ported. The I2C 0xa0 to 0xaf refusal also covers the FC2580 tuner (0xac).
 */
import { DspError, type Hz, type IqFrame, type StreamEvent } from '@rftk/dsp-types';
import type { UsbControlSetup, UsbDeviceLike } from './hackrf-webusb.js';
import type { HardwareSettings, IqSink, IqSource, SourceInfo, SourceStats } from './types.js';

/** Pass to `navigator.usb.requestDevice({ filters: RTLSDR_USB_FILTERS })`. 0bda:2838 is the common SDR stick ID, 0bda:2832 the generic RTL2832U one. */
export const RTLSDR_USB_FILTERS: ReadonlyArray<{ vendorId: number; productId: number }> = [
  { vendorId: 0x0bda, productId: 0x2838 },
  { vendorId: 0x0bda, productId: 0x2832 },
];

/** librtlsdr `rtlsdr_get_tuner_gains`, R820T/R828D table (tenths of a dB there), in dB. */
export const RTLSDR_R820T_GAINS_DB: readonly number[] = [
  0, 0.9, 1.4, 2.7, 3.7, 7.7, 8.7, 12.5, 14.4, 15.7, 16.6, 19.7, 20.7, 22.9, 25.4, 28.0, 29.7, 32.8, 33.8, 36.4, 37.2, 38.6, 40.2, 42.1,
  43.4, 43.9, 44.5, 48.0, 49.6,
];

export interface RtlsdrWebusbOptions {
  /** 24 MHz to 1766 MHz (the R820T range without direct sampling), or what `rtlsdrTuningRange` says; integer Hz. */
  centerFrequencyHz: Hz;
  /** Default 2_048_000. Integer Hz in 225_001..300_000 or 900_001..3_200_000 (the resampler's ranges). */
  sampleRateHz?: Hz;
  /** Default 'auto' (the tuner's own LNA and mixer AGC). A number snaps to the nearest `RTLSDR_R820T_GAINS_DB` step. */
  tunerGainDb?: number | 'auto';
  /** Crystal correction in parts per million, integer. Default 0. */
  ppm?: number;
  /** Bulk transfer size; a multiple of 512. Default 262144 (librtlsdr's DEFAULT_BUF_LENGTH). */
  transferBytes?: number;
  /** Bulk reads kept queued at once, 1 to 32. Default 4. Reads are consumed strictly in the order they were submitted. */
  transfersInFlight?: number;
}

/**
 * What can be said about lost samples. The RTL2832U keeps no overrun or byte counters, so only the host side is
 * observable and `capabilities.exactLossCounts` is false.
 */
export interface RtlsdrContinuity {
  /** Bytes received from the radio since the last start. */
  hostBytes: number;
  transfers: number;
  /** Transfers that came back with a status other than ok. */
  transportFailures: number;
  /** Transfers that came back ok but shorter than asked. */
  shortTransfers: number;
}

/** Sticks whose USB strings ask for their own handling (rtlsdr_check_dongle_model). */
export type RtlsdrModel = 'blog-v4' | 'blog-v4l';

/**
 * The model by its USB manufacturer and product strings, compared exactly as librtlsdr does; null for every other stick.
 * Known without opening the device.
 */
export function rtlsdrModel(device: Pick<UsbDeviceLike, 'manufacturerName' | 'productName'>): RtlsdrModel | null {
  if (device.manufacturerName !== 'RTLSDRBlog') return null;
  return device.productName === 'Blog V4' ? 'blog-v4' : device.productName === 'Blog V4L' ? 'blog-v4l' : null;
}

/** What a stick tunes to, Hz. A Blog V4 or V4 Lite goes down to 500 kHz (V4 datasheet 1.0), any other to 24 MHz. */
export function rtlsdrTuningRange(device: Pick<UsbDeviceLike, 'manufacturerName' | 'productName'>): { minHz: Hz; maxHz: Hz } {
  return { minHz: rtlsdrModel(device) ? BLOG_V4_MIN_FREQ_HZ : MIN_FREQ_HZ, maxHz: MAX_FREQ_HZ };
}

const freshContinuity = (): RtlsdrContinuity => ({ hostBytes: 0, transfers: 0, transportFailures: 0, shortTransfers: 0 });

// ---- RTL2832U (librtlsdr.c) ------------------------------------------------------------------------------------------
/** enum blocks */
const USBB = 1;
const SYSB = 2;
const IICB = 6;
/** enum usb_reg */
const USB_SYSCTL = 0x2000;
const USB_EPA_CTL = 0x2148;
const USB_EPA_MAXPKT = 0x2158;
/** enum sys_reg */
const DEMOD_CTL = 0x3000;
const GPO = 0x3001;
const GPOE = 0x3003;
const GPD = 0x3004;
const DEMOD_CTL_1 = 0x300b;
/** GPIO 5: the upconverter switch of newer Blog V4 and V4 Lite batches (r82xx_set_freq). Not the bias tee, which is GPIO 0. */
const BAND_SWITCH_BIT = 1 << 5;
/** I2C addresses 0xa0 to 0xaf on the IICB block are the 24Cxx EEPROM (librtlsdr EEPROM_ADDR 0xa0). */
const EEPROM_ADDR_MASK = 0xf0;
const EEPROM_ADDR = 0xa0;

/** What the driver found on GPIO 0 (the bias tee on RTL-SDR Blog sticks) when it attached. */
export type BiasTeeObserved = 'off' | 'on' | 'unknown';

/**
 * Outcome of the attach-time bias tee check, reported as `biasTeeForcedOff`. Reset at every start.
 *  - 'not-checked': no check has finished in this session (before start, or the radio could not be read at all);
 *  - 'not-needed': GPO bit 0 read low, so no GPIO write was made;
 *  - 'verified': GPO bit 0 read high (or `forceBiasTeeOff` was called), bit 0 was cleared and a read-back showed it low;
 *  - 'unverified': the state could not be read, or the read-back failed: the bias tee may still be on, start fails;
 *  - 'still-on': the read-back still shows bit 0 high, start fails.
 * The value describes the GPO register latch, not the voltage on the antenna connector.
 */
export type BiasTeeOutcome = 'not-checked' | 'not-needed' | 'verified' | 'unverified' | 'still-on';

/** System-block registers the driver may write at all (librtlsdr enum sys_reg): DEMOD_CTL, GPO, GPOE, GPD, DEMOD_CTL_1. */
const SYSB_WRITABLE: ReadonlySet<number> = new Set([DEMOD_CTL, GPO, GPOE, GPD, DEMOD_CTL_1]);

/**
 * Receive-only write guard, applied to every control write the driver issues (the RTL2832U has no other path).
 * Refused, with an `UnsupportedOperation` error:
 *  - any wValue or wIndex that is not an integer in 0..0xffff, or data byte not an integer in 0..0xff (a WebUSB
 *    `unsigned short` conversion would otherwise wrap it to a different register on the wire);
 *  - any write on the I2C block (IICB) to address 0xa0 to 0xaf: that is the EEPROM, which holds the "force bias tee" flag;
 *  - a write to GPO (0x3001, GPIO output value) that sets bit 0 (the bias tee) in any case, or any other bit the driver
 *    has not observed high. With `known.gpo` null (never read) only 0x00 is allowed; with it known, a bit already high may
 *    be kept high (never bit 0). With `known.bandSwitch`, set only for a Blog V4 or V4 Lite, bit 5 may be set too;
 *  - a write to GPOE (0x3003, output enable) or GPD (0x3004, direction; a cleared bit is an output) that changes a pin to
 *    an output while its GPO bit is, or may be, high. With the current GPOE or GPD value known only the bits that change
 *    count; with it unknown every bit counts. Bit 5 is exempt with `known.bandSwitch`. Turning pins off or back to inputs is always allowed;
 *  - any other system-block write outside DEMOD_CTL (0x3000) and DEMOD_CTL_1 (0x300b), the only ones the driver makes
 *    (the whole block is closed, not just 0x3000 to 0x30ff: the chip's address decoding is not known to ignore other bits).
 *    That includes GPI (0x3002, input level), SYSINTE/SYSINTS (0x3005, 0x3006, 0x3009, 0x300a), GP_CFG0 and GP_CFG1
 *    (0x3007, 0x3008, the pin function and configuration registers in librtlsdr's sys_reg enum, which could re-route a
 *    GPIO pad) and IR_SUSPEND (0x300c). The driver's init writes only 0x3000 (0xe8, 0x20) and 0x300b (0x22).
 * Multi-byte writes are checked byte by byte, so a 16-bit write that overlaps these registers is covered too.
 * Writes to every other block (tuner, demod, USB, resampler) pass.
 */
export function assertReceiveOnlyWrite(
  value: number,
  index: number,
  data: Uint8Array,
  knownGpo: number | null,
  known: { gpoe?: number | null; gpd?: number | null; bandSwitch?: boolean } = {},
): void {
  const int16 = (n: number) => Number.isInteger(n) && n >= 0 && n <= 0xffff;
  if (!int16(value) || !int16(index))
    throw new DspError(
      'UnsupportedOperation',
      `RTL-SDR control write with wValue ${String(value)} or wIndex ${String(index)} outside 0..0xffff is refused`,
    );
  for (let i = 0; i < data.length; i++) {
    const b = data[i] as number;
    if (!Number.isInteger(b) || b < 0 || b > 0xff)
      throw new DspError('UnsupportedOperation', `RTL-SDR control write data byte ${String(b)} outside 0..0xff is refused`);
  }
  const block = index >> 8;
  if (block === IICB && (value & EEPROM_ADDR_MASK) === EEPROM_ADDR)
    throw new DspError('UnsupportedOperation', `RTL-SDR EEPROM writes are refused (I2C address ${hex(value)})`);
  if (block !== SYSB) return;
  const free = known.bandSwitch ? BAND_SWITCH_BIT : 0;
  const high = (knownGpo ?? 0xff) & ~free;
  for (let i = 0; i < data.length; i++) {
    const reg = value + i;
    const b = data[i] as number;
    if (!SYSB_WRITABLE.has(reg))
      throw new DspError(
        'UnsupportedOperation',
        `RTL-SDR system register ${hex(reg)} writes are refused (pin function and status registers)`,
      );
    if (reg === GPO && ((b & 1) !== 0 || (b & ~((knownGpo ?? 0) | free) & 0xff) !== 0))
      throw new DspError(
        'UnsupportedOperation',
        `RTL-SDR GPIO write ${hex(b)} would drive a pin high; this driver is receive-only with the bias tee off`,
      );
    if (reg === GPOE && (b & ~(known.gpoe ?? 0) & high) !== 0)
      throw new DspError('UnsupportedOperation', `RTL-SDR GPIO output-enable ${hex(b)} would enable an output that is or may be high`);
    if (reg === GPD && (~b & (known.gpd ?? 0xff) & high) !== 0)
      throw new DspError('UnsupportedOperation', `RTL-SDR GPIO direction ${hex(b)} would make an output of a pin that is or may be high`);
  }
}
const DEF_RTL_XTAL_FREQ = 28_800_000;
/** fir_default: 8 int8 then 8 int12 coefficients of a symmetric 32-tap filter. */
const FIR_DEFAULT = [-54, -36, -41, -40, -32, -14, 14, 53, 101, 156, 215, 273, 327, 372, 404, 421];
const TWO_POW_22 = 4_194_304;
const TWO_POW_24 = 16_777_216;

// ---- R820T (tuner_r82xx.c / tuner_r82xx.h) ---------------------------------------------------------------------------
const R820T_I2C_ADDR = 0x34;
const R828D_I2C_ADDR = 0x74;
const R82XX_CHECK_ADDR = 0x00;
const R82XX_CHECK_VAL = 0x69;
const R82XX_IF_FREQ = 3_570_000;
const REG_SHADOW_START = 5;
const NUM_REGS = 30;
const VER_NUM = 49;
/** max_i2c_msg_len set in r820t_init: one register byte plus up to 7 data bytes per transfer. */
const MAX_I2C_MSG_LEN = 8;
/**
 * r82xx_init_array, registers 0x05 to 0x1f. The C array is declared [NUM_REGS] = 30 with 27 initialisers, so r82xx_init
 * writes three trailing zeros (registers 0x20 to 0x22) as well; kept here for an identical bus sequence.
 */
const R82XX_INIT_ARRAY = [
  0x83, 0x30, 0x75, 0xc0, 0x40, 0xd6, 0x6c, 0xf5, 0x63, 0x75, 0x68, 0x6c, 0x83, 0x80, 0x00, 0x0f, 0x00, 0xc0, 0x30, 0x48, 0xcc, 0x60, 0x00,
  0x54, 0xae, 0x4a, 0xc0, 0x00, 0x00, 0x00,
];
/** freq_ranges: [start MHz, open_d, rf_mux_ploy, tf_c, xtal_cap20p, xtal_cap10p, xtal_cap0p]. */
const FREQ_RANGES: ReadonlyArray<readonly [number, number, number, number, number, number, number]> = [
  [0, 0x08, 0x02, 0xdf, 0x02, 0x01, 0x00],
  [50, 0x08, 0x02, 0xbe, 0x02, 0x01, 0x00],
  [55, 0x08, 0x02, 0x8b, 0x02, 0x01, 0x00],
  [60, 0x08, 0x02, 0x7b, 0x02, 0x01, 0x00],
  [65, 0x08, 0x02, 0x69, 0x02, 0x01, 0x00],
  [70, 0x08, 0x02, 0x58, 0x02, 0x01, 0x00],
  [75, 0x00, 0x02, 0x44, 0x02, 0x01, 0x00],
  [80, 0x00, 0x02, 0x44, 0x02, 0x01, 0x00],
  [90, 0x00, 0x02, 0x34, 0x01, 0x01, 0x00],
  [100, 0x00, 0x02, 0x34, 0x01, 0x01, 0x00],
  [110, 0x00, 0x02, 0x24, 0x01, 0x01, 0x00],
  [120, 0x00, 0x02, 0x24, 0x01, 0x01, 0x00],
  [140, 0x00, 0x02, 0x14, 0x01, 0x01, 0x00],
  [180, 0x00, 0x02, 0x13, 0x00, 0x00, 0x00],
  [220, 0x00, 0x02, 0x13, 0x00, 0x00, 0x00],
  [250, 0x00, 0x02, 0x11, 0x00, 0x00, 0x00],
  [280, 0x00, 0x02, 0x00, 0x00, 0x00, 0x00],
  [310, 0x00, 0x41, 0x00, 0x00, 0x00, 0x00],
  [450, 0x00, 0x41, 0x00, 0x00, 0x00, 0x00],
  [588, 0x00, 0x40, 0x00, 0x00, 0x00, 0x00],
  [650, 0x00, 0x40, 0x00, 0x00, 0x00, 0x00],
];
/** r82xx_lna_gain_steps and r82xx_mixer_gain_steps, tenths of a dB. */
const LNA_GAIN_STEPS = [0, 9, 13, 40, 38, 13, 31, 22, 26, 31, 26, 14, 19, 5, 35, 13];
const MIXER_GAIN_STEPS = [0, 5, 10, 10, 19, 9, 10, 25, 17, 10, 8, 16, 13, 6, 3, -8];
/** r82xx_if_low_pass_bw_table, Hz. */
const IF_LOW_PASS_BW_TABLE = [1_700_000, 1_600_000, 1_550_000, 1_450_000, 1_200_000, 900_000, 700_000, 550_000, 450_000, 350_000];
const FILT_HP_BW1 = 350_000;
const FILT_HP_BW2 = 380_000;

const IN_ENDPOINT = 1;
/** Longest stop() waits for the read loop after releasing the interface, ms. */
const STOP_WAIT_MS = 1000;
const MIN_FREQ_HZ = 24_000_000;
const BLOG_V4_MIN_FREQ_HZ = 500_000;
/** The Blog V4 and V4 Lite mix anything below this up by as much. */
const UPCONVERT_HZ = 28_800_000;
const MAX_FREQ_HZ = 1_766_000_000;

const bad = (msg: string) => new DspError('InvalidParameter', msg);
const at = (a: readonly number[], i: number): number => a[i] as number;
const intIn = (name: string, v: number, lo: number, hi: number) => {
  if (!Number.isInteger(v) || v < lo || v > hi) throw bad(`${name} must be an integer from ${lo} to ${hi}, got ${v}`);
};
const hex = (v: number) => `0x${v.toString(16).padStart(2, '0')}`;

/** r82xx_bitrev: the R820T sends each read byte least significant bit first. */
export function r82xxBitrev(byte: number): number {
  const lut = [0x0, 0x8, 0x4, 0xc, 0x2, 0xa, 0x6, 0xe, 0x1, 0x9, 0x5, 0xd, 0x3, 0xb, 0x7, 0xf];
  return ((at(lut, byte & 0xf) << 4) | at(lut, (byte >> 4) & 0xf)) & 0xff;
}

/** Nearest entry of `RTLSDR_R820T_GAINS_DB` (the lower one on a tie). */
export function snapR820tGainDb(db: number): number {
  if (!Number.isFinite(db)) throw bad(`tunerGainDb must be a finite number or 'auto', got ${db}`);
  let best = at(RTLSDR_R820T_GAINS_DB, 0);
  for (const g of RTLSDR_R820T_GAINS_DB) if (Math.abs(g - db) < Math.abs(best - db)) best = g;
  return best;
}

/** rtlsdr_set_sample_rate: the resampler ratio register value and the rate it really gives (with the nominal crystal). */
export function rtlsdrResamplerRatio(sampleRateHz: Hz): { ratio: number; realRateHz: number } {
  validateRate(sampleRateHz);
  const ratio = Math.floor((DEF_RTL_XTAL_FREQ * TWO_POW_22) / sampleRateHz) & 0x0ffffffc;
  const realRatio = (ratio | ((ratio & 0x08000000) * 2)) >>> 0;
  return { ratio, realRateHz: (DEF_RTL_XTAL_FREQ * TWO_POW_22) / realRatio };
}

function validateFrequency(hz: number, minHz: number): void {
  intIn('centerFrequencyHz', hz, minHz, MAX_FREQ_HZ);
}
function validateRate(hz: number): void {
  if (!Number.isInteger(hz) || hz <= 225_000 || hz > 3_200_000 || (hz > 300_000 && hz <= 900_000))
    throw bad(`sampleRateHz must be an integer in 225001..300000 or 900001..3200000, got ${hz}`);
}
function validateGain(g: number | 'auto'): number | 'auto' {
  return g === 'auto' ? 'auto' : snapR820tGainDb(g);
}

export class RtlsdrWebusbSource implements IqSource {
  readonly stats: SourceStats = { framesOut: 0n, samplesOut: 0n, samplesLost: 0n, deviceOverruns: 0n, truncatedBytes: 0n };
  private freq: Hz;
  private rate: Hz;
  private realRate: number;
  private gain: number | 'auto';
  private readonly ppm: number;
  private readonly transferBytes: number;
  private readonly depth: number;
  private cont: RtlsdrContinuity = freshContinuity();
  private tunerKind: 'r820t' | 'r828d' | 'unknown' = 'unknown';
  private readonly model: RtlsdrModel | null;
  /** r82xx_priv.input on a Blog V4 or V4 Lite: the antenna input in use, null until the first tune after an init. */
  private band: 'hf' | 'vhf' | 'uhf' | null = null;
  /** r82xx_priv state */
  private regs: number[] = R82XX_INIT_ARRAY.slice();
  private intFreq = R82XX_IF_FREQ;
  private hasLock: boolean | null = null;
  private filCalCode = 0;
  private initDone = false;
  /** GPO register as last read or written; null until known. Feeds the write guard. */
  private gpoKnown: number | null = null;
  /** GPOE and GPD as last read or written; null when unknown. Only used by the write guard. */
  private gpoeKnown: number | null = null;
  private gpdKnown: number | null = null;
  private biasObserved: BiasTeeObserved = 'unknown';
  private biasOutcome: BiasTeeOutcome = 'not-checked';
  /** True once this start's bias tee check has reached a conclusion (any outcome). */
  private biasSettled = false;
  private chain: Promise<unknown> = Promise.resolve();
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
    options: RtlsdrWebusbOptions,
  ) {
    this.model = rtlsdrModel(device);
    validateFrequency(options.centerFrequencyHz, rtlsdrTuningRange(device).minHz);
    this.rate = options.sampleRateHz ?? 2_048_000;
    validateRate(this.rate);
    this.realRate = rtlsdrResamplerRatio(this.rate).realRateHz;
    this.gain = validateGain(options.tunerGainDb ?? 'auto');
    this.ppm = options.ppm ?? 0;
    intIn('ppm', this.ppm, -1000, 1000);
    this.transferBytes = options.transferBytes ?? 262144;
    if (!Number.isInteger(this.transferBytes) || this.transferBytes < 512 || this.transferBytes % 512 !== 0)
      throw bad(`transferBytes must be a positive multiple of 512, got ${this.transferBytes}`);
    this.depth = options.transfersInFlight ?? 4;
    intIn('transfersInFlight', this.depth, 1, 32);
    this.freq = options.centerFrequencyHz;
    this.done = new Promise<void>((r) => (this.resolveDone = r));
  }

  get completed(): Promise<void> {
    return this.done;
  }
  /** Loss observability since the last start; a copy. */
  get continuity(): RtlsdrContinuity {
    return { ...this.cont };
  }
  /** The tuner found at the last start; 'unknown' before any start. */
  get tuner(): 'r820t' | 'r828d' | 'unknown' {
    return this.tunerKind;
  }
  /** Whether the tuner PLL locked at the last tune; null before the first tune. librtlsdr does not fail an unlocked tune either. */
  get pllLocked(): boolean | null {
    return this.hasLock;
  }

  /** GPIO 0 (bias tee) as found at the last start: read from the chip, not remembered. 'unknown' before any start. */
  get biasTeeObserved(): BiasTeeObserved {
    return this.biasObserved;
  }

  get info(): SourceInfo {
    if (this.cachedInfo) return this.cachedInfo;
    const hardware: Record<string, number | string | boolean> = {
      tuner: this.tunerKind,
      tunerGainDb: this.gain,
      ppm: this.ppm,
      requestedSampleRateHz: this.rate,
      ifFrequencyHz: this.intFreq,
      biasTeeObserved: this.biasObserved,
      biasTeeForcedOff: this.biasOutcome,
    };
    if (this.model) Object.assign(hardware, { model: this.model, modelUnconfirmed: true });
    if (this.hasLock !== null) hardware.pllLocked = this.hasLock;
    if (this.device.productName) hardware.product = this.device.productName;
    if (this.device.serialNumber) hardware.serial = this.device.serialNumber;
    const meta: Record<string, string> = { tuner: this.tunerKind };
    if (this.device.serialNumber) meta.serial = this.device.serialNumber;
    this.cachedInfo = {
      format: 'cu8',
      sampleRateHz: this.realRate,
      centerFrequencyHz: this.freq,
      label: this.device.productName ?? 'RTL-SDR',
      centerFrequencyKnown: true,
      calibration: { state: 'uncalibrated' },
      hardware,
      capabilities: { live: true, seekable: false, retunable: true, finite: false, exactLossCounts: false },
      provenance: { kind: 'rtlsdr-webusb', meta },
    };
    return this.cachedInfo;
  }

  // ---- USB control transfers -----------------------------------------------------------------------------------------
  /** Runs register sequences one at a time, so an I2C pointer write and its read can never interleave with another. */
  private serial<T>(fn: () => Promise<T>): Promise<T> {
    const p = this.chain.then(fn, fn);
    this.chain = p.catch(() => {});
    return p;
  }
  private async ctlOut(value: number, index: number, data: Uint8Array): Promise<void> {
    assertReceiveOnlyWrite(value, index, data, this.gpoKnown, {
      gpoe: this.gpoeKnown,
      gpd: this.gpdKnown,
      bandSwitch: this.model !== null,
    });
    const setup: UsbControlSetup = { requestType: 'vendor', recipient: 'device', request: 0, value, index };
    const r = await this.device.controlTransferOut(setup, data);
    if (r.status !== 'ok') throw new DspError('SourceFailed', `RTL2832U write ${hex(value)}/${hex(index)} failed: ${r.status}`);
    if (r.bytesWritten !== undefined && r.bytesWritten !== data.length)
      throw new DspError('SourceFailed', `RTL2832U write ${hex(value)}/${hex(index)} wrote ${r.bytesWritten} of ${data.length} bytes`);
    if (index >> 8 === SYSB) {
      for (let i = 0; i < data.length; i++) {
        const reg = value + i;
        if (reg === GPO) this.gpoKnown = data[i] as number;
        else if (reg === GPOE) this.gpoeKnown = data[i] as number;
        else if (reg === GPD) this.gpdKnown = data[i] as number;
      }
    }
  }
  private async ctlIn(value: number, index: number, length: number): Promise<Uint8Array> {
    const r = await this.device.controlTransferIn({ requestType: 'vendor', recipient: 'device', request: 0, value, index }, length);
    if (r.status !== 'ok' || !r.data) throw new DspError('SourceFailed', `RTL2832U read ${hex(value)}/${hex(index)} failed: ${r.status}`);
    if (r.data.byteLength < length)
      throw new DspError('SourceFailed', `RTL2832U read ${hex(value)}/${hex(index)} returned ${r.data.byteLength} of ${length} bytes`);
    return new Uint8Array(r.data.buffer, r.data.byteOffset, length);
  }
  /** rtlsdr_write_reg: wIndex = block << 8 | 0x10; a two-byte value goes most significant byte first. */
  private writeReg(block: number, addr: number, val: number, len: 1 | 2): Promise<void> {
    const data = len === 1 ? Uint8Array.of(val & 0xff) : Uint8Array.of((val >> 8) & 0xff, val & 0xff);
    return this.ctlOut(addr, (block << 8) | 0x10, data);
  }
  /** rtlsdr_read_reg (one byte): wIndex = block << 8. */
  private async readReg(block: number, addr: number): Promise<number> {
    return (await this.ctlIn(addr, block << 8, 1))[0] as number;
  }
  /** rtlsdr_demod_write_reg: wValue = addr << 8 | 0x20, wIndex = 0x10 | page, then the dummy read of page 0x0a register 0x01. */
  private async demodWrite(page: number, addr: number, val: number, len: 1 | 2): Promise<void> {
    const data = len === 1 ? Uint8Array.of(val & 0xff) : Uint8Array.of((val >> 8) & 0xff, val & 0xff);
    await this.ctlOut(((addr << 8) | 0x20) & 0xffff, 0x10 | page, data);
    await this.ctlIn((0x01 << 8) | 0x20, 0x0a, 1);
  }
  /** rtlsdr_set_i2c_repeater */
  private i2cRepeater(on: boolean): Promise<void> {
    return this.demodWrite(1, 0x01, on ? 0x18 : 0x10, 1);
  }
  /** rtlsdr_i2c_write / rtlsdr_write_array on IICB. */
  private i2cWrite(addr: number, bytes: Uint8Array): Promise<void> {
    return this.ctlOut(addr, (IICB << 8) | 0x10, bytes);
  }
  /** rtlsdr_i2c_read / rtlsdr_read_array on IICB. */
  private i2cRead(addr: number, len: number): Promise<Uint8Array> {
    return this.ctlIn(addr, IICB << 8, len);
  }
  /** rtlsdr_i2c_read_reg, used for the tuner probe only. A device that does not answer reads as 0, as in librtlsdr. */
  private async i2cProbe(addr: number, reg: number): Promise<number> {
    try {
      await this.i2cWrite(addr, Uint8Array.of(reg));
      return (await this.i2cRead(addr, 1))[0] as number;
    } catch {
      return 0;
    }
  }

  // ---- R820T register access (tuner_r82xx.c) -------------------------------------------------------------------------
  private get tunerAddr(): number {
    return this.tunerKind === 'r828d' ? R828D_I2C_ADDR : R820T_I2C_ADDR;
  }
  /** r82xx_write with shadow_store; split into transfers of at most MAX_I2C_MSG_LEN - 1 data bytes. */
  private async r82xxWrite(reg: number, val: readonly number[]): Promise<void> {
    let r = reg - REG_SHADOW_START;
    let len = val.length;
    let off = 0;
    if (r < 0) {
      len += r;
      off = -r;
      r = 0;
    }
    if (len > NUM_REGS - r) len = NUM_REGS - r;
    for (let i = 0; i < len; i++) this.regs[r + i] = at(val, off + i) & 0xff;
    let pos = 0;
    let left = val.length;
    let cur = reg;
    while (left > 0) {
      const size = Math.min(left, MAX_I2C_MSG_LEN - 1);
      const buf = new Uint8Array(size + 1);
      buf[0] = cur;
      for (let i = 0; i < size; i++) buf[1 + i] = at(val, pos + i) & 0xff;
      await this.i2cWrite(this.tunerAddr, buf);
      cur += size;
      left -= size;
      pos += size;
    }
  }
  private r82xxWriteReg(reg: number, val: number): Promise<void> {
    return this.r82xxWrite(reg, [val & 0xff]);
  }
  /** r82xx_write_reg_mask: read-modify-write against the shadow registers. */
  private r82xxWriteRegMask(reg: number, val: number, mask: number): Promise<void> {
    const idx = reg - REG_SHADOW_START;
    if (idx < 0 || idx >= NUM_REGS) throw new DspError('InternalError', `R820T register ${hex(reg)} has no shadow`);
    const cur = this.regs[idx] as number;
    return this.r82xxWriteReg(reg, (cur & ~mask) | (val & mask));
  }
  /** r82xx_read: writes the register pointer, reads `len` bytes and undoes the chip's bit order. */
  private async r82xxRead(reg: number, len: number): Promise<number[]> {
    await this.i2cWrite(this.tunerAddr, Uint8Array.of(reg));
    const raw = await this.i2cRead(this.tunerAddr, len);
    return Array.from(raw, r82xxBitrev);
  }

  /** r82xx_set_mux (xtal_cap_sel is XTAL_HIGH_CAP_0P, set by r82xx_init) */
  private async r82xxSetMux(freqHz: number): Promise<void> {
    const mhz = Math.floor(freqHz / 1_000_000);
    let i = 0;
    for (; i < FREQ_RANGES.length - 1; i++) if (mhz < at(FREQ_RANGES[i + 1] as readonly number[], 0)) break;
    const range = FREQ_RANGES[i] as readonly number[];
    await this.r82xxWriteRegMask(0x17, at(range, 1), 0x08);
    await this.r82xxWriteRegMask(0x1a, at(range, 2), 0xc3);
    await this.r82xxWriteReg(0x1b, at(range, 3));
    await this.r82xxWriteRegMask(0x10, at(range, 6) | 0x00, 0x0b);
    await this.r82xxWriteRegMask(0x08, 0x00, 0x3f);
    await this.r82xxWriteRegMask(0x09, 0x00, 0x3f);
  }

  /** Corrected tuner crystal: rtlsdr_get_xtal_freq, (uint32)(xtal * (1 + ppm / 1e6)). */
  private tunerXtal(): number {
    return Math.trunc(DEF_RTL_XTAL_FREQ * (1 + this.ppm / 1e6));
  }

  /** r82xx_set_pll, RTL-SDR Blog variant (VCO current set to maximum, dithering enabled). */
  private async r82xxSetPll(freqHz: number): Promise<void> {
    const vcoMin = 1_770_000;
    const vcoMax = vcoMin * 2;
    const ditherBit = 0x00; // priv->disable_dither is 0 unless rtlsdr_set_dithering(0) is called
    const vcoPowerRef = this.tunerKind === 'r828d' || this.model === 'blog-v4l' ? 1 : 2;
    const freqKhz = Math.floor((freqHz + 500) / 1000);
    const pllRef = this.tunerXtal();
    const pllRefKhz = Math.floor((pllRef + 500) / 1000);

    await this.r82xxWriteRegMask(0x10, 0x00, 0x10); // refdiv2 = 0
    await this.r82xxWriteRegMask(0x1a, 0x00, 0x0c); // pll autotune 128 kHz
    await this.r82xxWriteRegMask(0x12, 0x06 | ditherBit, 0xff); // VCO current max (Blog)

    let mixDiv = 2;
    let divNum = 0;
    while (mixDiv <= 64) {
      if (freqKhz * mixDiv >= vcoMin && freqKhz * mixDiv < vcoMax) {
        let divBuf = mixDiv;
        while (divBuf > 2) {
          divBuf >>= 1;
          divNum++;
        }
        break;
      }
      mixDiv <<= 1;
    }

    const data = await this.r82xxRead(0x00, 5);
    const vcoFineTune = (at(data, 4) & 0x30) >> 4;
    if (vcoFineTune > vcoPowerRef) divNum = (divNum - 1) & 0xff;
    else if (vcoFineTune < vcoPowerRef) divNum = (divNum + 1) & 0xff;
    await this.r82xxWriteRegMask(0x10, (divNum << 5) & 0xff, 0xe0);

    const vcoFreq = freqHz * mixDiv;
    const nint = Math.floor(vcoFreq / (2 * pllRef));
    let vcoFra = Math.floor((vcoFreq - 2 * pllRef * nint) / 1000);
    if (nint > 128 / vcoPowerRef - 1) throw new DspError('InvalidParameter', `R820T: no valid PLL values for ${freqHz} Hz`);
    const ni = Math.floor((nint - 13) / 4);
    const si = nint - 4 * ni - 13;
    await this.r82xxWriteReg(0x14, (ni + (si << 6)) & 0xff);
    await this.r82xxWriteRegMask(0x12, (vcoFra === 0 ? 0x08 : 0x00) | ditherBit, 0x18); // pw_sdm

    let nSdm = 2;
    let sdm = 0;
    while (vcoFra > 1) {
      if (nSdm === 0) break; // the uint16 shift wrapped; unreachable while the break below holds
      const step = Math.floor((2 * pllRefKhz) / nSdm);
      if (vcoFra > step) {
        sdm = (sdm + Math.floor(32768 / Math.floor(nSdm / 2))) & 0xffff;
        vcoFra -= step;
        if (nSdm >= 0x8000) break;
      }
      nSdm = (nSdm << 1) & 0xffff;
    }
    await this.r82xxWriteReg(0x16, sdm >> 8);
    await this.r82xxWriteReg(0x15, sdm & 0xff);

    let status = 0;
    for (let i = 0; i < 2; i++) {
      status = at(await this.r82xxRead(0x00, 3), 2);
      if (status & 0x40) break;
      if (i === 0) await this.r82xxWriteRegMask(0x12, 0x06 | ditherBit, 0xff); // did not lock: VCO current max again
    }
    this.hasLock = (status & 0x40) !== 0;
    if (!this.hasLock) return;
    await this.r82xxWriteRegMask(0x1a, 0x08, 0x08); // pll autotune 8 kHz
  }

  /** r82xx_sysfreq_sel(priv, 0, TUNER_DIGITAL_TV, SYS_DVBT) with use_predetect = 0. */
  private async r82xxSysfreqSel(): Promise<void> {
    const mixerTop = 0x24;
    const lnaTop = 0xe5;
    const lnaVthL = 0x53;
    const mixerVthL = 0x75;
    const airCable1In = 0x00;
    const cable2In = 0x00;
    const lnaDischarge = 14;
    const cpCur = 0x38;
    const divBufCur = 0xa0; // RTL-SDR Blog: PLL drop-out 2.0 V (only bits 0x30 reach the register)
    const filterCur = 0x40;
    await this.r82xxWriteRegMask(0x1d, lnaTop, 0xc7);
    await this.r82xxWriteRegMask(0x1c, mixerTop, 0xf8);
    await this.r82xxWriteReg(0x0d, lnaVthL);
    await this.r82xxWriteReg(0x0e, mixerVthL);
    await this.r82xxWriteRegMask(0x05, airCable1In, 0x60);
    await this.r82xxWriteRegMask(0x06, cable2In, 0x08);
    await this.r82xxWriteRegMask(0x11, cpCur, 0x38);
    await this.r82xxWriteRegMask(0x17, divBufCur, 0x30);
    await this.r82xxWriteRegMask(0x0a, filterCur, 0x60);
    // type != TUNER_ANALOG_TV
    await this.r82xxWriteRegMask(0x1d, 0, 0x38);
    await this.r82xxWriteRegMask(0x1c, 0, 0x04);
    await this.r82xxWriteRegMask(0x06, 0, 0x40);
    await this.r82xxWriteRegMask(0x1a, 0x30, 0x30);
    await this.r82xxWriteRegMask(0x1d, 0x18, 0x38);
    await this.r82xxWriteRegMask(0x1c, mixerTop, 0x04);
    await this.r82xxWriteRegMask(0x1e, lnaDischarge, 0x1f);
    await this.r82xxWriteRegMask(0x1a, 0x20, 0x30);
  }

  /** r82xx_set_tv_standard(priv, 3, TUNER_DIGITAL_TV, 0): IF filter calibration. False when the calibration PLL did not lock. */
  private async r82xxSetTvStandard(): Promise<boolean> {
    const ifKhz = 3570;
    const filtCalLo = 56000;
    const filtGain = 0x30;
    const imgR = 0x00;
    const filtQ = 0x10;
    const hpCor = 0x6b;
    const extEnable = 0x60;
    const loopThrough = 0x80;
    const ltAtt = 0x00;
    const fltExtWidest = 0x00;
    const polyfilCur = 0x60;
    this.regs = R82XX_INIT_ARRAY.slice();
    await this.r82xxWriteRegMask(0x0c, 0x00, 0x0f);
    await this.r82xxWriteRegMask(0x13, VER_NUM, 0x3f);
    await this.r82xxWriteRegMask(0x1d, 0x00, 0x38);
    this.intFreq = ifKhz * 1000;
    for (let i = 0; i < 2; i++) {
      await this.r82xxWriteRegMask(0x0b, hpCor, 0x60);
      await this.r82xxWriteRegMask(0x0f, 0x04, 0x04);
      await this.r82xxWriteRegMask(0x10, 0x00, 0x03);
      await this.r82xxSetPll(filtCalLo * 1000);
      if (!this.hasLock) return false;
      await this.r82xxWriteRegMask(0x0b, 0x10, 0x10);
      await this.r82xxWriteRegMask(0x0b, 0x00, 0x10);
      await this.r82xxWriteRegMask(0x0f, 0x00, 0x04);
      const data = await this.r82xxRead(0x00, 5);
      this.filCalCode = at(data, 4) & 0x0f;
      if (this.filCalCode && this.filCalCode !== 0x0f) break;
    }
    if (this.filCalCode === 0x0f) this.filCalCode = 0;
    await this.r82xxWriteRegMask(0x0a, filtQ | this.filCalCode, 0x1f);
    await this.r82xxWriteRegMask(0x0b, hpCor, 0xef);
    await this.r82xxWriteRegMask(0x07, imgR, 0x80);
    await this.r82xxWriteRegMask(0x06, filtGain, 0x30);
    await this.r82xxWriteRegMask(0x1e, extEnable, 0x60);
    await this.r82xxWriteRegMask(0x05, loopThrough, 0x80);
    await this.r82xxWriteRegMask(0x1f, ltAtt, 0x80);
    await this.r82xxWriteRegMask(0x0f, fltExtWidest, 0x80);
    await this.r82xxWriteRegMask(0x19, polyfilCur, 0x60);
    return true;
  }

  /** r82xx_init */
  private async r82xxInit(): Promise<void> {
    this.band = null;
    await this.r82xxWrite(0x05, R82XX_INIT_ARRAY);
    // librtlsdr skips sysfreq_sel (and returns 0) when the calibration PLL does not lock; the same here.
    if (!(await this.r82xxSetTvStandard())) return;
    await this.r82xxSysfreqSel();
    this.initDone = true;
  }

  /** r82xx_set_vga_gain: fixed 16.3 dB. */
  private r82xxSetVgaGain(): Promise<void> {
    return this.r82xxWriteRegMask(0x0c, 0x08, 0x9f);
  }

  /** r82xx_set_gain. `gainTenths` is used only when manual. */
  private async r82xxSetGain(manual: boolean, gainTenths: number): Promise<void> {
    if (manual) {
      await this.r82xxWriteRegMask(0x05, 0x10, 0x10); // LNA auto off
      await this.r82xxWriteRegMask(0x07, 0, 0x10); // mixer auto off
      await this.r82xxRead(0x00, 4);
      await this.r82xxSetVgaGain();
      let total = 0;
      let lnaIndex = 0;
      let mixIndex = 0;
      for (let i = 0; i < 15; i++) {
        if (total >= gainTenths) break;
        total += at(LNA_GAIN_STEPS, ++lnaIndex);
        if (total >= gainTenths) break;
        total += at(MIXER_GAIN_STEPS, ++mixIndex);
      }
      await this.r82xxWriteRegMask(0x05, lnaIndex, 0x0f);
      await this.r82xxWriteRegMask(0x07, mixIndex, 0x0f);
    } else {
      await this.r82xxWriteRegMask(0x05, 0, 0x10); // LNA auto
      await this.r82xxWriteRegMask(0x07, 0x10, 0x10); // mixer auto
      await this.r82xxWriteRegMask(0x0c, 0x0b, 0x9f); // fixed VGA 26.5 dB
    }
  }

  /** r82xx_set_bandwidth; returns the new IF. */
  private async r82xxSetBandwidth(bwIn: number): Promise<number> {
    let bw = bwIn;
    let reg0a: number;
    let reg0b: number;
    let realBw = 0;
    if (bw > 7_000_000) {
      reg0a = 0x10;
      reg0b = 0x0b;
      this.intFreq = 4_570_000;
    } else if (bw > 6_000_000) {
      reg0a = 0x10;
      reg0b = 0x2a;
      this.intFreq = 4_570_000;
    } else if (bw > at(IF_LOW_PASS_BW_TABLE, 0) + FILT_HP_BW1 + FILT_HP_BW2) {
      reg0a = 0x10;
      reg0b = 0x6b;
      this.intFreq = 3_570_000;
    } else {
      reg0a = 0x00;
      reg0b = 0x80;
      this.intFreq = 2_300_000;
      if (bw > at(IF_LOW_PASS_BW_TABLE, 0) + FILT_HP_BW1) {
        bw -= FILT_HP_BW2;
        this.intFreq += FILT_HP_BW2;
        realBw += FILT_HP_BW2;
      } else reg0b |= 0x20;
      if (bw > at(IF_LOW_PASS_BW_TABLE, 0)) {
        bw -= FILT_HP_BW1;
        this.intFreq += FILT_HP_BW1;
        realBw += FILT_HP_BW1;
      } else reg0b |= 0x40;
      let i = 0;
      for (; i < IF_LOW_PASS_BW_TABLE.length; i++) if (bw > at(IF_LOW_PASS_BW_TABLE, i)) break;
      i--;
      reg0b |= 15 - i;
      realBw += at(IF_LOW_PASS_BW_TABLE, i);
      this.intFreq -= Math.trunc(realBw / 2);
    }
    await this.r82xxWriteRegMask(0x0a, reg0a, 0x10);
    await this.r82xxWriteRegMask(0x0b, reg0b, 0xef);
    return this.intFreq;
  }

  /**
   * r82xx_set_freq: LO = RF + IF (the demod's spectrum inversion undoes the high-side mix). A Blog V4 or V4 Lite
   * receives HF through an upconverter, so the tuner sees it 28.8 MHz higher. As in the reference, exactly 28.8 MHz
   * selects the HF input but is not moved.
   */
  private async r82xxSetFreq(freqHz: number): Promise<void> {
    const lo = freqHz + (this.model && freqHz < UPCONVERT_HZ ? UPCONVERT_HZ : 0) + this.intFreq;
    await this.r82xxSetMux(lo);
    await this.r82xxSetVgaGain();
    await this.r82xxSetPll(lo);
    if (this.model && this.hasLock) await this.selectBand(freqHz);
  }

  /** The Blog V4 and V4 Lite part of r82xx_set_freq: notch filters, tracking filter and antenna input. */
  private async selectBand(freqHz: number): Promise<void> {
    const v4 = this.model === 'blog-v4';
    if (v4) {
      // The broadcast notches are off (0) inside the bands they would take away, on (8) everywhere else
      const inNotch = freqHz <= 2_200_000 || (freqHz >= 85e6 && freqHz <= 112e6) || (freqHz >= 172e6 && freqHz <= 242e6);
      await this.r82xxWriteRegMask(0x17, inNotch ? 0x00 : 0x08, 0x08);
    }
    const band = freqHz <= UPCONVERT_HZ ? 'hf' : v4 && freqHz < 250e6 ? 'vhf' : 'uhf';
    if (band === 'hf') {
      // No tracking filter: r82xx_set_mux has just put it back
      await this.r82xxWriteRegMask(0x1a, 0x40, 0xc3);
      await this.r82xxWriteReg(0x1b, 0x00);
    }
    if (band === this.band) return;
    // Unlike the reference, forgotten until every write worked, so that a failed change is made again
    this.band = null;
    if (v4) await this.r82xxWriteRegMask(0x06, band === 'hf' ? 0x08 : 0x00, 0x08); // cable 2: HF
    await this.setBandSwitch(band !== 'hf');
    await this.r82xxWriteRegMask(0x05, band === (v4 ? 'vhf' : 'hf') ? 0x40 : 0x00, 0x40); // cable 1: VHF, or HF on the Lite
    await this.r82xxWriteRegMask(0x05, band === 'uhf' ? 0x00 : 0x20, 0x20); // air in: UHF
    this.band = band;
  }

  /** rtlsdr_set_bias_tee_gpio(dev, 5, on), which despite its name is the upconverter switch: output first, then its level. */
  private async setBandSwitch(high: boolean): Promise<void> {
    this.gpdKnown = await this.readReg(SYSB, GPD);
    await this.writeReg(SYSB, GPD, this.gpdKnown & ~BAND_SWITCH_BIT, 1);
    this.gpoeKnown = await this.readReg(SYSB, GPOE);
    await this.writeReg(SYSB, GPOE, this.gpoeKnown | BAND_SWITCH_BIT, 1);
    // Read again and not remembered: were the bias tee on by now, the guard refuses this write and the start fails
    this.gpoKnown = await this.readReg(SYSB, GPO);
    await this.writeReg(SYSB, GPO, high ? this.gpoKnown | BAND_SWITCH_BIT : this.gpoKnown & ~BAND_SWITCH_BIT, 1);
  }

  /** r82xx_standby */
  private async r82xxStandby(): Promise<void> {
    if (!this.initDone) return;
    for (const [reg, val] of [
      [0x06, 0xb1],
      [0x05, 0xa0],
      [0x07, 0x3a],
      [0x08, 0x40],
      [0x09, 0xc0],
      [0x0a, 0x36],
      [0x0c, 0x35],
      [0x0f, 0x68],
      [0x11, 0x03],
      [0x17, 0xf4],
      [0x19, 0x0c],
    ] as const)
      await this.r82xxWriteReg(reg, val);
    this.initDone = false;
  }

  // ---- RTL2832U sequences (librtlsdr.c) ------------------------------------------------------------------------------
  /** rtlsdr_set_fir: 8 int8 coefficients then 8 int12 packed two per three bytes, to page 1 registers 0x1c to 0x2f. */
  private async setFir(): Promise<void> {
    const fir = new Uint8Array(20);
    for (let i = 0; i < 8; i++) fir[i] = at(FIR_DEFAULT, i) & 0xff;
    for (let i = 0; i < 8; i += 2) {
      const v0 = at(FIR_DEFAULT, 8 + i);
      const v1 = at(FIR_DEFAULT, 8 + i + 1);
      const o = 8 + (i * 3) / 2;
      fir[o] = (v0 >> 4) & 0xff;
      fir[o + 1] = ((v0 << 4) | ((v1 >> 8) & 0x0f)) & 0xff;
      fir[o + 2] = v1 & 0xff;
    }
    for (let i = 0; i < fir.length; i++) await this.demodWrite(1, 0x1c + i, fir[i] as number, 1);
  }

  /** rtlsdr_init_baseband */
  private async initBaseband(): Promise<void> {
    await this.writeReg(USBB, USB_SYSCTL, 0x09, 1);
    await this.writeReg(USBB, USB_EPA_MAXPKT, 0x0002, 2);
    await this.writeReg(USBB, USB_EPA_CTL, 0x1002, 2);
    await this.writeReg(SYSB, DEMOD_CTL_1, 0x22, 1);
    await this.writeReg(SYSB, DEMOD_CTL, 0xe8, 1);
    await this.demodWrite(1, 0x01, 0x14, 1);
    await this.demodWrite(1, 0x01, 0x10, 1);
    await this.demodWrite(1, 0x15, 0x00, 1);
    await this.demodWrite(1, 0x16, 0x0000, 2);
    for (let i = 0; i < 6; i++) await this.demodWrite(1, 0x16 + i, 0x00, 1);
    await this.setFir();
    await this.demodWrite(0, 0x19, 0x05, 1);
    await this.demodWrite(1, 0x93, 0xf0, 1);
    await this.demodWrite(1, 0x94, 0x0f, 1);
    await this.demodWrite(1, 0x11, 0x00, 1);
    await this.demodWrite(1, 0x04, 0x00, 1);
    await this.demodWrite(0, 0x61, 0x60, 1);
    await this.demodWrite(0, 0x06, 0x80, 1);
    await this.demodWrite(1, 0xb1, 0x1b, 1);
    await this.demodWrite(0, 0x0d, 0x83, 1);
  }

  /** rtlsdr_set_if_freq: -(IF x 2^22 / corrected RTL crystal), 22-bit two's complement over page 1 registers 0x19 to 0x1b. */
  private async setIfFreq(hz: number): Promise<void> {
    const rtlXtal = Math.trunc(DEF_RTL_XTAL_FREQ * (1 + this.ppm / 1e6));
    const ifFreq = Math.trunc(-((hz * TWO_POW_22) / rtlXtal)) | 0;
    await this.demodWrite(1, 0x19, (ifFreq >> 16) & 0x3f, 1);
    await this.demodWrite(1, 0x1a, (ifFreq >> 8) & 0xff, 1);
    await this.demodWrite(1, 0x1b, ifFreq & 0xff, 1);
  }

  /** rtlsdr_set_sample_freq_correction */
  private async setSampleFreqCorrection(): Promise<void> {
    // int16_t offs = ppm * (-1) * TWO_POW(24) / 1000000;  (double, truncated toward zero)
    const offs = Math.trunc((this.ppm * -1 * TWO_POW_24) / 1_000_000);
    await this.demodWrite(1, 0x3f, offs & 0xff, 1);
    await this.demodWrite(1, 0x3e, (offs >> 8) & 0x3f, 1);
  }

  /** rtlsdr_set_center_freq without direct sampling or offset tuning. Leaves the I2C repeater on, as librtlsdr does. */
  private async applyFrequency(): Promise<void> {
    this.hasLock = false;
    await this.i2cRepeater(true);
    await this.r82xxSetFreq(this.freq);
  }

  /** rtlsdr_set_sample_rate (bandwidth = sample rate, as with rtlsdr_set_tuner_bandwidth never called). */
  private async applyRate(): Promise<void> {
    const { ratio, realRateHz } = rtlsdrResamplerRatio(this.rate);
    this.realRate = realRateHz;
    // r820t_set_bw is called with dev->rate, librtlsdr's uint32 truncation of the real rate
    await this.i2cRepeater(true);
    const ifHz = await this.r82xxSetBandwidth(Math.trunc(realRateHz));
    await this.setIfFreq(ifHz);
    await this.applyFrequency();
    await this.i2cRepeater(false);
    await this.demodWrite(1, 0x9f, (ratio >> 16) & 0xffff, 2);
    await this.demodWrite(1, 0xa1, ratio & 0xffff, 2);
    await this.setSampleFreqCorrection();
    await this.demodWrite(1, 0x01, 0x14, 1);
    await this.demodWrite(1, 0x01, 0x10, 1);
  }

  /** rtlsdr_set_tuner_gain_mode / rtlsdr_set_tuner_gain. Manual gain goes straight to r82xx_set_gain(1, gain), the same end state as mode-then-gain. */
  private async applyGain(): Promise<void> {
    await this.i2cRepeater(true);
    if (this.gain === 'auto') await this.r82xxSetGain(false, 0);
    else await this.r82xxSetGain(true, Math.round(this.gain * 10));
  }

  /** Forget everything known about the GPIO registers: stale knowledge must never permit a write. */
  private forgetGpioState(): void {
    this.gpoKnown = null;
    this.gpoeKnown = null;
    this.gpdKnown = null;
  }
  /** Start of a session: nothing is known, nothing is settled, no cached outcome survives. */
  private resetBiasState(): void {
    this.forgetGpioState();
    this.biasObserved = 'unknown';
    this.biasOutcome = 'not-checked';
    this.biasSettled = false;
    this.cachedInfo = null;
  }
  /**
   * Reads GPO, then GPD and GPOE (for the guard and for the output step). Returns what GPO bit 0 shows ('unknown' when
   * GPO cannot be read) and, only when both direction registers could be read, their values.
   */
  private async readGpio(): Promise<{ observed: BiasTeeObserved; pins: { gpd: number; gpoe: number } | null }> {
    this.forgetGpioState();
    try {
      this.gpoKnown = await this.readReg(SYSB, GPO);
    } catch {
      return { observed: 'unknown', pins: null };
    }
    const observed = ((this.gpoKnown as number) & 1) === 0 ? 'off' : 'on';
    try {
      const gpd = await this.readReg(SYSB, GPD);
      const gpoe = await this.readReg(SYSB, GPOE);
      this.gpdKnown = gpd;
      this.gpoeKnown = gpoe;
      return { observed, pins: { gpd, gpoe } };
    } catch {
      return { observed, pins: null };
    }
  }
  /**
   * Observes GPO bit 0 (the bias tee on RTL-SDR Blog sticks) and clears it if it reads high.
   *  - Read fails: nothing is known about the other pins, so NO write is made; with `final` the outcome is 'unverified'
   *    and this throws (the user must unplug the radio). Without `final` it returns so the caller can retry later.
   *  - Reads low: 'not-needed', no write (unless `always`, the forceBiasTeeOff case, which writes the same bits again).
   *  - Reads high: writes `gpo & ~1` (only bit 0 changes), reads back. A failed read-back is 'unverified' and a read-back
   *    with bit 0 high is 'still-on'; both throw. Only after a low read-back is the pin made an output (GPD, GPOE
   *    read-modify-write, when both registers could be read) so that it holds low.
   * Once concluded (any outcome) later calls return immediately, unless `always` re-opens the check.
   */
  private async settleBiasTee(final: boolean, always: boolean): Promise<void> {
    if (always) this.biasSettled = false;
    if (this.biasSettled) return;
    const { observed, pins } = await this.readGpio();
    this.cachedInfo = null;
    if (observed === 'unknown') {
      if (!final) return;
      this.biasSettled = true;
      this.biasOutcome = 'unverified';
      throw new DspError(
        'SourceFailed',
        'the bias tee state could not be read, so it cannot be shown to be off; unplug the radio and plug it in again to clear it, then retry',
      );
    }
    this.biasObserved = observed;
    if (observed === 'off' && !always) {
      this.biasSettled = true;
      this.biasOutcome = 'not-needed';
      return;
    }
    const gpo = this.gpoKnown as number;
    await this.writeReg(SYSB, GPO, gpo & ~1, 1);
    // An acknowledged write is not proof: only a read-back of low counts.
    let after: number;
    try {
      after = await this.readReg(SYSB, GPO);
    } catch {
      this.forgetGpioState();
      this.biasSettled = true;
      this.biasOutcome = 'unverified';
      throw new DspError(
        'SourceFailed',
        'the bias tee off write could not be read back, so it is not verified; unplug the radio and plug it in again to clear it, then retry',
      );
    }
    this.gpoKnown = after;
    this.biasSettled = true;
    if ((after & 1) !== 0) {
      this.biasOutcome = 'still-on';
      throw new DspError('SourceFailed', 'bias tee still reads on after the off write; unplug the radio and plug it in again to clear it');
    }
    this.biasOutcome = observed === 'off' ? 'not-needed' : 'verified';
    this.cachedInfo = null;
    if (pins) {
      await this.writeReg(SYSB, GPD, pins.gpd & ~1, 1);
      await this.writeReg(SYSB, GPOE, pins.gpoe | 1, 1);
    }
  }
  /** rtlsdr_reset_buffer */
  private async resetBuffer(): Promise<void> {
    await this.writeReg(USBB, USB_EPA_CTL, 0x1002, 2);
    await this.writeReg(USBB, USB_EPA_CTL, 0x0000, 2);
  }

  /** rtlsdr_open from the dummy write onwards, for an R820T or the R828D of a Blog V4. */
  private async openAndInit(): Promise<void> {
    await this.writeReg(USBB, USB_SYSCTL, 0x09, 1); // dummy write
    // First attempt to observe the bias tee, before anything that can fail. Whether GPO reads work before baseband init
    // is unknown (no hardware evidence); a failed read here is retried after initBaseband and again on any failure.
    await this.settleBiasTee(false, false);
    await this.initBaseband();
    await this.settleBiasTee(false, false);
    await this.i2cRepeater(true);
    const id = await this.i2cProbe(R820T_I2C_ADDR, R82XX_CHECK_ADDR);
    if (id === R82XX_CHECK_VAL) this.tunerKind = 'r820t';
    else if ((await this.i2cProbe(R828D_I2C_ADDR, R82XX_CHECK_ADDR)) === R82XX_CHECK_VAL) {
      // Others have a 16 MHz crystal and their own input switching
      if (this.model !== 'blog-v4')
        throw new DspError('UnsupportedOperation', 'found an R828D tuner (I2C 0x74); it is supported on the RTL-SDR Blog V4 only');
      this.tunerKind = 'r828d';
    } else {
      this.tunerKind = 'unknown';
      throw new DspError(
        'UnsupportedOperation',
        `no R820T/R820T2 tuner at I2C 0x34 (read ${hex(id)}, expected 0x69); other RTL-SDR tuners are not supported`,
      );
    }
    this.cachedInfo = null;
    await this.demodWrite(1, 0xb1, 0x1a, 1); // disable Zero-IF
    await this.demodWrite(0, 0x08, 0x4d, 1); // In-phase ADC only
    await this.setIfFreq(R82XX_IF_FREQ);
    await this.demodWrite(1, 0x15, 0x01, 1); // spectrum inversion
    await this.r82xxInit();
    await this.i2cRepeater(false);
  }

  private emit(e: StreamEvent): void {
    if (this.running) this.pending.push(e);
  }

  // ---- lifecycle -----------------------------------------------------------------------------------------------------
  async start(sink: IqSink): Promise<void> {
    if (this.disposed) throw new DspError('Disposed', 'source is disposed');
    if (this.running) throw new DspError('UnsupportedOperation', 'source already started');
    const d = this.device;
    this.resetBiasState();
    try {
      if (!d.opened) await d.open();
      if (d.configuration === null || d.configuration === undefined) await d.selectConfiguration(1);
      await d.claimInterface(0);
      // A program that died with reads pending can leave the bulk endpoint halted; librtlsdr never clears it.
      if (d.clearHalt) {
        try {
          await d.clearHalt('in', IN_ENDPOINT);
        } catch {
          /* not halted, or the host refuses: the read loop reports a real fault */
        }
      }
      this.running = true;
      await this.serial(async () => {
        try {
          await this.openAndInit();
          await this.applyRate();
          await this.applyGain();
          await this.settleBiasTee(true, false);
          await this.resetBuffer();
        } catch (e) {
          // A failed start must never leave the bias tee unexamined: try once more, record the outcome, keep the original error.
          try {
            await this.settleBiasTee(true, false);
          } catch {
            /* outcome recorded in biasOutcome */
          }
          throw e;
        }
      });
      this.cachedInfo = null;
      this.cont = freshContinuity();
    } catch (e) {
      this.running = false;
      this.forgetGpioState();
      await this.shutdownQuietly();
      const err = e instanceof DspError ? e : new DspError('SourceFailed', (e as Error).message);
      err.message += ` [bias tee: observed ${this.biasObserved}, off-write ${this.biasOutcome}]`;
      throw err;
    }
    if (this.everStarted) this.pending.push({ kind: 'loss', count: 'unknown', cause: 'unknown' });
    this.everStarted = true;
    this.done = new Promise<void>((r) => (this.resolveDone = r));
    this.loop = this.readLoop(sink).then(
      () => this.resolveDone(),
      (e) => {
        this.running = false;
        sink.fail(e instanceof DspError ? e : new DspError('SourceFailed', (e as Error).message));
        this.resolveDone();
      },
    );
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
      if (r.status === 'stall' && this.device.clearHalt) await this.device.clearHalt('in', IN_ENDPOINT);
      submit();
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
      // cu8: unsigned 8-bit I then Q, zero at 127.5. The WebUSB layer hands over a fresh buffer per transfer, so a view is safe.
      const data = new Uint8Array(r.data.buffer, r.data.byteOffset, count * 2);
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
      await this.writeReg(USBB, USB_EPA_CTL, 0x1002, 2);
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
    this.forgetGpioState();
    if (this.running) {
      this.running = false;
      this.pending = [];
      // Release the interface, which cancels any read still pending so the device is free for another program.
      // USB_EPA_CTL is NOT written here: 0x1002 makes the endpoint answer a pending read with STALL, the host then
      // marks the pipe halted, and every later program reads nothing until the halt is cleared or the radio loses
      // power (observed on a KerberosSDR under Windows; librtlsdr only writes it at open, with no read pending).
      try {
        await this.device.releaseInterface(0);
      } catch {
        /* ignore */
      }
      await Promise.race([this.loop, new Promise<void>((r) => setTimeout(r, STOP_WAIT_MS))]);
    } else await this.loop;
    this.resolveDone();
  }

  /**
   * Stops, then (best effort) puts the tuner in standby and powers the
   * demodulator down (rtlsdr_deinit_baseband), and closes the device.
   */
  async dispose(): Promise<void> {
    await this.stop();
    this.disposed = true;
    if (!this.device.opened) return;
    if (this.everStarted) {
      try {
        await this.device.claimInterface(0);
        await this.serial(async () => {
          await this.i2cRepeater(true);
          await this.r82xxStandby();
          await this.i2cRepeater(false);
          await this.writeReg(SYSB, DEMOD_CTL, 0x20, 1);
        });
      } catch {
        /* device may be gone */
      }
      try {
        await this.device.releaseInterface(0);
      } catch {
        /* ignore */
      }
    }
    await this.device.close();
  }

  // ---- live changes --------------------------------------------------------------------------------------------------
  async retune(centerFrequencyHz: Hz): Promise<void> {
    validateFrequency(centerFrequencyHz, rtlsdrTuningRange(this.device).minHz);
    this.freq = centerFrequencyHz;
    this.cachedInfo = null;
    if (!this.running) return;
    await this.serial(() => this.applyFrequency());
    this.cachedInfo = null;
    this.emit({ kind: 'retune', centerFrequencyHz });
  }

  async setSampleRate(hz: Hz): Promise<void> {
    validateRate(hz);
    this.rate = hz;
    this.realRate = rtlsdrResamplerRatio(hz).realRateHz;
    this.cachedInfo = null;
    if (!this.running) return;
    await this.serial(() => this.applyRate());
    this.cachedInfo = null;
    this.emit({ kind: 'rate-change', sampleRateHz: this.realRate });
  }

  async setGain(g: { tunerGainDb: number | 'auto' }): Promise<void> {
    this.gain = validateGain(g.tunerGainDb);
    this.cachedInfo = null;
    if (!this.running) return;
    await this.serial(() => this.applyGain());
    this.emit({ kind: 'gain-change', hardware: this.info.hardware as HardwareSettings });
  }

  /**
   * Clears GPO bit 0 (the bias tee) now and reads it back; the only GPIO operation this driver has. There is no way to
   * turn it on. Throws `UnsupportedOperation` while stopped (there is no session to act on; start does the same check),
   * and throws `SourceFailed` if the state cannot be verified.
   */
  async forceBiasTeeOff(): Promise<void> {
    if (!this.running)
      throw new DspError('UnsupportedOperation', 'forceBiasTeeOff needs a started source; start() already checks the bias tee');
    await this.serial(() => this.settleBiasTee(true, true));
  }
}
