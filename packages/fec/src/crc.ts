/** The Rocksoft / CRC RevEng parameter model. Every value is unsigned; `polynomial` omits its x^width term. */
export interface CrcParameters {
  /** 1..32. */
  readonly width: number;
  /** Highest power in the most significant bit, whatever `reflectIn` says. */
  readonly polynomial: number;
  /** Register before the first bit, not reflected. */
  readonly init: number;
  /** Bytes enter with their least significant bit first. */
  readonly reflectIn: boolean;
  /** The register is reversed before `xorOut`. */
  readonly reflectOut: boolean;
  readonly xorOut: number;
}

const crc = (width: number, polynomial: number, init: number, reflect: boolean, xorOut: number): CrcParameters =>
  Object.freeze({ width, polynomial, init, reflectIn: reflect, reflectOut: reflect, xorOut });

/** Named algorithms, as listed in the CRC RevEng catalogue. */
export const CRC_CATALOGUE = Object.freeze({
  'CRC-8/SMBUS': crc(8, 0x07, 0, false, 0),
  'CRC-8/NRSC-5': crc(8, 0x31, 0xff, false, 0),
  'CRC-8/MAXIM-DOW': crc(8, 0x31, 0, true, 0),
  'CRC-14/DARC': crc(14, 0x0805, 0, true, 0),
  'CRC-15/CAN': crc(15, 0x4599, 0, false, 0),
  'CRC-16/ARC': crc(16, 0x8005, 0, true, 0),
  'CRC-16/EN-13757': crc(16, 0x3d65, 0, false, 0xffff),
  'CRC-16/GENIBUS': crc(16, 0x1021, 0xffff, false, 0xffff),
  'CRC-16/IBM-3740': crc(16, 0x1021, 0xffff, false, 0),
  'CRC-16/IBM-SDLC': crc(16, 0x1021, 0xffff, true, 0xffff),
  'CRC-16/KERMIT': crc(16, 0x1021, 0, true, 0),
  'CRC-16/MODBUS': crc(16, 0x8005, 0xffff, true, 0),
  'CRC-16/SPI-FUJITSU': crc(16, 0x1021, 0x1d0f, false, 0),
  'CRC-16/XMODEM': crc(16, 0x1021, 0, false, 0),
  'CRC-24/BLE': crc(24, 0x00065b, 0x555555, true, 0),
  'CRC-24/OPENPGP': crc(24, 0x864cfb, 0xb704ce, false, 0),
  'CRC-24/OS-9': crc(24, 0x800063, 0xffffff, false, 0xffffff),
  'CRC-32/BZIP2': crc(32, 0x04c11db7, 0xffffffff, false, 0xffffffff),
  'CRC-32/ISCSI': crc(32, 0x1edc6f41, 0xffffffff, true, 0xffffffff),
  'CRC-32/ISO-HDLC': crc(32, 0x04c11db7, 0xffffffff, true, 0xffffffff),
  'CRC-32/MPEG-2': crc(32, 0x04c11db7, 0xffffffff, false, 0),
});
export type CrcName = keyof typeof CRC_CATALOGUE;

function reverse(value: number, width: number): number {
  let out = 0;
  for (let i = 0; i < width; i++) if ((value >>> i) & 1) out |= 1 << (width - 1 - i);
  return out >>> 0;
}

/** One CRC algorithm. Immutable after construction, so one instance can serve any number of callers. */
export class Crc {
  readonly parameters: CrcParameters;
  /** Effect of each byte on the register, which is held left-aligned in 32 bits so one loop serves every width. */
  private readonly table = new Uint32Array(256);
  private readonly shift: number;

  constructor(algorithm: CrcName | CrcParameters) {
    const p = typeof algorithm === 'string' ? CRC_CATALOGUE[algorithm] : algorithm;
    if (!p) throw new RangeError(`unknown CRC algorithm ${String(algorithm)}`);
    const { width } = p;
    if (!Number.isInteger(width) || width < 1 || width > 32) throw new RangeError(`width must be an integer in 1..32, got ${width}`);
    for (const key of ['polynomial', 'init', 'xorOut'] as const) {
      const v = p[key];
      if (!Number.isInteger(v) || v < 0 || v >= 2 ** width) {
        throw new RangeError(`${key} must be an unsigned integer of at most ${width} bits, got ${v}`);
      }
    }
    if (p.polynomial % 2 === 0) throw new RangeError('polynomial must have its x^0 term');
    this.parameters = Object.freeze({ ...p });
    this.shift = 32 - width;
    const poly = p.polynomial << this.shift;
    for (let i = 0; i < 256; i++) {
      let r = (p.reflectIn ? reverse(i, 8) : i) << 24;
      for (let k = 0; k < 8; k++) r = r < 0 ? (r << 1) ^ poly : r << 1;
      this.table[i] = r;
    }
  }

  /** CRC of whole bytes. */
  compute(bytes: Uint8Array): number {
    const { table } = this;
    const { reflectIn, init } = this.parameters;
    let r = init << this.shift;
    if (reflectIn) {
      // The table is indexed by the byte as given, so the register's top byte is reversed to match
      for (const b of bytes) r = (r << 8) ^ (table[(REVERSED[r >>> 24] as number) ^ b] as number);
    } else for (const b of bytes) r = (r << 8) ^ (table[(r >>> 24) ^ b] as number);
    return this.output(r);
  }

  /**
   * CRC of a message of any length in bits, one per element, in the order they are sent. `reflectIn` does not apply:
   * it describes how bytes are turned into bits, and here the caller has done that.
   */
  computeBits(bits: ArrayLike<number>): number {
    const poly = this.parameters.polynomial << this.shift;
    let r = this.parameters.init << this.shift;
    for (let i = 0; i < bits.length; i++) {
      const bit = bits[i] as number;
      if (bit !== 0 && bit !== 1) throw new RangeError(`bit ${i} is ${bit}, not 0 or 1`);
      r = r >>> 31 !== bit ? (r << 1) ^ poly : r << 1;
    }
    return this.output(r);
  }

  private output(register: number): number {
    const { width, reflectOut, xorOut } = this.parameters;
    const r = register >>> this.shift;
    return ((reflectOut ? reverse(r, width) : r) ^ xorOut) >>> 0;
  }
}
const REVERSED = Uint8Array.from({ length: 256 }, (_, i) => reverse(i, 8));
