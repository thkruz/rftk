/**
 * RDS / RBDS data subcarrier synthesis (simulation only, no transmit path).
 *
 * Produces the 57 kHz data subcarrier of a simulated FM broadcast station as a real float signal, to be summed into
 * an FM multiplex (mono composite or stereo composite) before FM modulation. Parameters are written from the public
 * RDS specification (IEC 62106 / NRSC-4). The generator polynomial and the five offset words were checked by hand and
 * against the commonly tabulated syndromes (see the tests). Still unchecked, and listed in the README: biphase polarity,
 * injection level, quadrature relation to the pilot, the transmit/receive split of the pulse shaping. No real
 * broadcast has been decoded yet.
 *
 * Chain: groups of four 16-bit words -> 26-bit blocks (16 information bits, 10-bit checkword XOR offset word) ->
 * differential encoding -> biphase symbols shaped by a cosine-spectrum filter -> double-sideband amplitude
 * modulation of the subcarrier.
 */

/** Generator polynomial x^10 + x^8 + x^7 + x^5 + x^4 + x^3 + 1, low ten bits (the x^10 term is implicit). */
export const RDS_POLY_LOW = 0x1b9;
/** Offset words added to the checkword of block A, B, C, C' (version B groups) and D. Checked against the tabulated syndromes (tests). */
export const RDS_OFFSET = { A: 0x0fc, B: 0x198, C: 0x168, Cp: 0x350, D: 0x1b4 } as const;
/** Bits per second: 57000 / 48. */
export const RDS_BIT_RATE_HZ = 1187.5;
export const RDS_SUBCARRIER_HZ = 57000;
export const RDS_GROUP_BITS = 104;

/** Four 16-bit words: blocks A, B, C (or C' when `versionB`), D. */
export interface RdsGroup {
  words: [number, number, number, number];
  /** Use offset word C' instead of C for block 3 (version B groups). */
  versionB?: boolean;
}

export interface RdsStation {
  /** Programme identification, 16 bits. */
  pi: number;
  /** Station name, up to 8 printable ASCII characters (padded with spaces). */
  programmeService: string;
  /** Programme type, 0..31. */
  programmeType: number;
  trafficProgramme?: boolean;
  /**
   * Decoder identification bit d0 (stereo programme), sent in the segment 3 group 0A (the other three DI bits are 0).
   * Default false (mono). Set it for a station that is generated as a stereo multiplex.
   */
  stereo?: boolean;
  /** Up to 64 printable ASCII characters. Group 2A is only sent when this is given. */
  radioText?: string;
}

export interface RdsOptions {
  /** Scale of the shaped biphase waveform (unit pulse peak); default 0.02. See README for the resulting peak and RMS. */
  injection?: number;
  /** Subcarrier frequency in Hz; default 57000. The bit clock is subcarrier / 48 (locked, as in the standard). */
  subcarrierHz?: number;
  /** Subcarrier phase in radians (cosine reference at absolute sample 0); default 0. The pilot relation is unchecked. */
  carrierPhaseRad?: number;
  /** The bit of the repeating group sequence that starts at absolute sample 0 (default 0). */
  startBit?: number;
  /**
   * Absolute sample index of output sample 0 (default 0). The output is a function of the absolute sample index: the
   * subcarrier phase, the bit position and the pulse tails of earlier bits (back to bit `startBit`, nothing before
   * the start of the transmission) all follow it, so rendering `[0, N)` in one call equals rendering `[0, k)` and
   * `[k, N)` with `startSample: k` and joining them (to float rounding, under 1e-6).
   */
  startSample?: number;
}

/** Remainder of `value` (`nbits` bits, msb first) times x^`extraZeros` modulo the generator polynomial. */
export function rdsPolyMod(value: number, nbits: number, extraZeros = 0): number {
  let r = 0;
  for (let i = nbits - 1; i >= -extraZeros; i--) {
    const bit = i >= 0 ? Math.floor(value / 2 ** i) & 1 : 0;
    const fb = (r >> 9) & 1;
    r = ((r << 1) | bit) & 0x3ff;
    if (fb) r ^= RDS_POLY_LOW;
  }
  return r;
}

/** Checkword of a 16-bit information word (before the offset word is added). */
export function rdsCheckword(info: number): number {
  return rdsPolyMod(info & 0xffff, 16, 10);
}

/** The 26-bit block (information bits first) for `info` with offset word `offset`. */
export function rdsBlock(info: number, offset: number): number {
  const i = info & 0xffff;
  return ((i << 10) | (rdsCheckword(i) ^ offset)) >>> 0;
}

/** The 104 bits of a group, most significant bit of block A first. */
export function rdsGroupBits(g: RdsGroup): number[] {
  const offs = [RDS_OFFSET.A, RDS_OFFSET.B, g.versionB ? RDS_OFFSET.Cp : RDS_OFFSET.C, RDS_OFFSET.D];
  const bits: number[] = [];
  for (let k = 0; k < 4; k++) {
    const blk = rdsBlock(g.words[k] as number, offs[k] as number);
    for (let i = 25; i >= 0; i--) bits.push((blk >>> i) & 1);
  }
  return bits;
}

/** Differential encoding: out[k] = in[k] xor out[k-1], with out[-1] = 0. */
export function rdsDifferentialEncode(bits: readonly number[]): number[] {
  const out: number[] = [];
  let prev = 0;
  for (const b of bits) {
    prev ^= b;
    out.push(prev);
  }
  return out;
}

function chars(text: string, n: number, what: string): number[] {
  const out: number[] = [];
  for (let i = 0; i < n; i++) {
    const c = i < text.length ? text.charCodeAt(i) : 0x20;
    if (c < 0x20 || c > 0x7e) throw new RangeError(`${what}: only printable ASCII is supported`);
    out.push(c);
  }
  return out;
}

/** One cycle of the group sequence for a station: 0A segments 0..3 interleaved with 2A segments (when radio text is set). */
export function rdsGroups(st: RdsStation): RdsGroup[] {
  if (!Number.isInteger(st.pi) || st.pi < 0 || st.pi > 0xffff) throw new RangeError('pi must be a 16-bit integer');
  if (!Number.isInteger(st.programmeType) || st.programmeType < 0 || st.programmeType > 31) {
    throw new RangeError('programmeType must be 0..31');
  }
  if (st.programmeService.length > 8) throw new RangeError('programmeService is at most 8 characters');
  const ps = chars(st.programmeService, 8, 'programmeService');
  const tp = st.trafficProgramme ? 1 : 0;
  const pty = st.programmeType;
  const g0: RdsGroup[] = [];
  for (let s = 0; s < 4; s++) {
    const di = s === 3 && st.stereo ? 1 : 0; // b2 carries d3, d2, d1, d0 in segments 0 to 3 (d0 = stereo)
    const b = (0 << 12) | (tp << 10) | (pty << 5) | (1 << 3) | (di << 2) | s; // group 0, version A, M/S = music
    g0.push({ words: [st.pi, b, 0xe0cd, ((ps[2 * s] as number) << 8) | (ps[2 * s + 1] as number)] });
  }
  if (st.radioText === undefined) return g0;
  if (st.radioText.length > 64) throw new RangeError('radioText is at most 64 characters');
  const rt = chars(st.radioText, st.radioText.length, 'radioText');
  if (rt.length < 64) rt.push(0x0d);
  while (rt.length % 4 !== 0) rt.push(0x20);
  const nseg = rt.length / 4;
  const g2: RdsGroup[] = [];
  for (let s = 0; s < nseg; s++) {
    const b = (2 << 12) | (tp << 10) | (pty << 5) | (s & 15); // group 2, version A, text A/B flag 0
    const c = ((rt[4 * s] as number) << 8) | (rt[4 * s + 1] as number);
    const d = ((rt[4 * s + 2] as number) << 8) | (rt[4 * s + 3] as number);
    g2.push({ words: [st.pi, b, c, d] });
  }
  // Interleave 4 groups of 0A with `nseg` groups of 2A, so each radio text segment is sent once per cycle.
  const out: RdsGroup[] = [];
  const total = Math.max(4, nseg) * 2;
  for (let i = 0; i < total; i++) {
    if (i % 2 === 0) out.push(g0[(i / 2) % 4] as RdsGroup);
    else out.push(g2[((i - 1) / 2) % nseg] as RdsGroup);
  }
  return out;
}

/**
 * Half-bit impulse response of the cosine-spectrum shaping filter, normalised to q(0) = 1. Spectrum
 * cos(pi f Td / 4) for |f| <= 2 / Td (Td = bit period), zero outside. `t` in seconds, `bitRate` in Hz.
 */
export function rdsHalfBitPulse(t: number, bitRate: number): number {
  const B = 2 * bitRate;
  const a = Math.PI / (2 * B);
  const b = Math.abs(2 * Math.PI * t);
  // q = cos(B b) 2a / (a^2 - b^2) with u = b - a: cos(B b) = -sin(B u) (since B a = pi / 2) and a^2 - b^2 = -u (2a + u), so
  // q = 2a sin(B u) / (u (2a + u)) = 2a B sinc(B u) / (2a + u): finite at the removable singularity b = a, no cancellation.
  const u = b - a;
  const x = B * u;
  const sinc = Math.abs(x) < 1e-8 ? 1 - (x * x) / 6 : Math.sin(x) / x;
  const q = (2 * a * B * sinc) / (2 * a + u);
  const q0 = (2 * a) / (a * a);
  return q / q0;
}

/** Pulse span in bit periods on each side of a symbol centre. */
export const RDS_PULSE_SPAN_BITS = 5;

/**
 * Shaped biphase baseband of the differentially encoded `bits`, one bit period each, sampled at `fs` starting at bit
 * boundary `0` (seconds `t0` after the first boundary, may be negative). Unit pulse peak. A one is the pair (+, -),
 * a zero (-, +) (to be checked against the standard).
 */
export function rdsSymbolBaseband(bits: readonly number[], fs: number, nSamples: number, bitRate = RDS_BIT_RATE_HZ, t0 = 0): Float64Array {
  const out = new Float64Array(nSamples);
  const Td = 1 / bitRate;
  // A sample that lands exactly on the truncation edge (it happens at whole bit multiples) must be in or out the same way
  // however the clip is cut, so the edge is widened by a margin far above float rounding.
  const span = RDS_PULSE_SPAN_BITS * Td + 1e-6 * Td;
  for (let k = 0; k < bits.length; k++) {
    const sgn = bits[k] ? 1 : -1;
    const c1 = k * Td + Td / 4;
    const c2 = k * Td + (3 * Td) / 4;
    const lo = Math.max(0, Math.ceil((c1 - span - t0) * fs));
    const hi = Math.min(nSamples - 1, Math.floor((c2 + span - t0) * fs));
    for (let n = lo; n <= hi; n++) {
      const t = n / fs + t0;
      let v = 0;
      if (Math.abs(t - c1) <= span) v += rdsHalfBitPulse(t - c1, bitRate);
      if (Math.abs(t - c2) <= span) v -= rdsHalfBitPulse(t - c2, bitRate);
      out[n] = (out[n] as number) + sgn * v;
    }
  }
  return out;
}

/** The infinite repeating bit stream of the group list, from absolute bit `start`, `count` bits, differentially encoded across the whole stream. */
export function rdsBitStream(groups: readonly RdsGroup[], start: number, count: number): number[] {
  if (groups.length === 0) throw new RangeError('at least one group is required');
  const cycleBits = groups.length * RDS_GROUP_BITS;
  // Differential state at bit `start`: parity of all information bits before it. Compute over whole cycles by parity.
  const cycle: number[] = [];
  for (const g of groups) cycle.push(...rdsGroupBits(g));
  let parityCycle = 0;
  for (const b of cycle) parityCycle ^= b;
  const wholeCycles = Math.floor(start / cycleBits);
  let prev = (wholeCycles & 1) * parityCycle;
  for (let i = 0; i < start - wholeCycles * cycleBits; i++) prev ^= cycle[i] as number;
  const out: number[] = [];
  for (let k = 0; k < count; k++) {
    prev ^= cycle[(start + k) % cycleBits] as number;
    out.push(prev);
  }
  return out;
}

/**
 * The 57 kHz RDS subcarrier signal for `durationS` seconds at `outputRateHz` (>= 2 * 60 kHz recommended; must exceed
 * 2 * subcarrier + bandwidth). Deterministic. Sum the result into the composite before FM modulation.
 */
export function rdsBaseband(
  source: RdsStation | readonly RdsGroup[],
  outputRateHz: number,
  durationS: number,
  opts: RdsOptions = {},
): Float32Array {
  const injection = opts.injection ?? 0.02;
  const fsc = opts.subcarrierHz ?? RDS_SUBCARRIER_HZ;
  const phase = opts.carrierPhaseRad ?? 0;
  const startBit = opts.startBit ?? 0;
  const startSample = opts.startSample ?? 0;
  if (!(outputRateHz > 2 * (fsc + 2400))) throw new RangeError('outputRateHz too low for the subcarrier');
  if (!(durationS >= 0)) throw new RangeError('durationS must be >= 0');
  if (!Number.isInteger(startBit) || startBit < 0) throw new RangeError('startBit must be a non-negative integer');
  if (!Number.isSafeInteger(startSample) || startSample < 0) throw new RangeError('startSample must be a non-negative safe integer');
  const groups = Array.isArray(source) ? (source as readonly RdsGroup[]) : rdsGroups(source as RdsStation);
  const n = Math.floor(durationS * outputRateHz);
  const bitRate = fsc / 48;
  // Bits relative to `startBit`: the first one whose pulse can still reach sample 0 of this piece (none before bit 0),
  // up to the last one that can reach the end.
  const firstBit = Math.max(0, Math.floor((startSample / outputRateHz) * bitRate) - RDS_PULSE_SPAN_BITS - 1);
  const lastBit = Math.floor(((startSample + n) / outputRateHz) * bitRate) + RDS_PULSE_SPAN_BITS + 1;
  const bits = rdsBitStream(groups, startBit + firstBit, lastBit - firstBit + 1);
  const base = rdsSymbolBaseband(bits, outputRateHz, n, bitRate, startSample / outputRateHz - firstBit / bitRate);
  const out = new Float32Array(n);
  const w = (2 * Math.PI * fsc) / outputRateHz;
  const exact = Number.isInteger(fsc) && Number.isInteger(outputRateHz);
  for (let i = 0; i < n; i++) {
    const k = startSample + i;
    // Integer residue of fsc * k mod fs when both are integers (exact for any k); the float product otherwise.
    const arg = exact ? (2 * Math.PI * (((k % outputRateHz) * fsc) % outputRateHz)) / outputRateHz : w * k;
    out[i] = injection * (base[i] as number) * Math.cos(arg + phase);
  }
  return out;
}
