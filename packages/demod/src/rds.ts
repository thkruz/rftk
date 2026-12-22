/**
 * RDS / RBDS receive-side decoder (Experimental). Independent of the signal-synth encoder (constants repeated here).
 *
 * Input: FM discriminator composite, real samples at `sampleRateHz` >= 120 kHz (twice 60 kHz, so that the 57 kHz
 * subcarrier and its 2.4 kHz sidebands sit below Nyquist). Chain: fixed 57 kHz complex mix -> Kaiser FIR low-pass
 * with decimation to 19 kHz-class rate -> cubic resampling to exactly 16 samples per bit (19 kHz) -> Costas loop
 * (BPSK, phase ambiguity removed by differential decoding) -> bit timing from a 16-phase energy search with
 * slew-limited tracking -> half-bit integrate-and-dump (biphase) -> differential decode -> syndrome-based block
 * synchronisation -> group assembly. Error detection only; blocks with a wrong syndrome are never used.
 * Streaming: all state is kept per sample, so the result does not depend on how input is cut into calls.
 */

const POLY_LOW = 0x1b9;
const OFF = { A: 0x0fc, B: 0x198, C: 0x168, Cp: 0x350, D: 0x1b4 } as const;
const BIT_RATE = 1187.5;
const SPB = 16; // resampled samples per bit
const FS_BB = BIT_RATE * SPB; // 19000 Hz
const TIMING_HYSTERESIS = 1.05;

function polyMod(value: number, nbits: number): number {
  let r = 0;
  for (let i = nbits - 1; i >= 0; i--) {
    const fb = (r >> 9) & 1;
    r = ((r << 1) | ((value >>> i) & 1)) & 0x3ff;
    if (fb) r ^= POLY_LOW;
  }
  return r;
}

/** Remainder of a received 26-bit block modulo the generator; equals the offset word for a valid block. */
export function rdsBlockRemainder(block26: number): number {
  return polyMod(block26 & 0x3ffffff, 26);
}

/** Which offset word a 26-bit block carries: 'A' | 'B' | 'C' | 'Cp' | 'D', or null when none matches (block rejected). */
export function rdsBlockType(block26: number): 'A' | 'B' | 'C' | 'Cp' | 'D' | null {
  const r = rdsBlockRemainder(block26);
  for (const k of ['A', 'B', 'C', 'Cp', 'D'] as const) if (OFF[k] === r) return k;
  return null;
}

export interface RdsDecodedGroup {
  /** Blocks A, B, C (or C'), D information words. */
  words: [number, number, number, number];
  /** Group type number 0..15 and version, from block B. */
  type: number;
  version: 'A' | 'B';
  /** Index of the first bit of the group in the decoder's bit stream. */
  bitIndex: number;
}

export interface RdsState {
  synced: boolean;
  /** Seconds of input from the start until the first fully valid group, or null. */
  firstGroupTimeS: number | null;
  pi: number | null;
  /** Programme service name once all four segments are received, else null. */
  programmeService: string | null;
  programmeType: number | null;
  trafficProgramme: boolean | null;
  /** Radio text received contiguously from segment 0 (trailing spaces trimmed), else null. */
  radioText: string | null;
  radioTextComplete: boolean;
  blocksOk: number;
  blocksBad: number;
  /** blocksBad / (blocksOk + blocksBad) counted while synchronised; 0 before any. */
  blockErrorRate: number;
  groups: number;
  groupsDropped: number;
  syncLosses: number;
  /** Costas loop frequency estimate in Hz (offset of the received subcarrier from 57 kHz). */
  carrierOffsetHz: number;
}

export interface RdsDecoderConfig {
  sampleRateHz: number;
  /** Called for each group with four valid blocks. */
  onGroup?: ((g: RdsDecodedGroup) => void) | undefined;
  /** Costas loop noise bandwidth in Hz; default 30. */
  loopBandwidthHz?: number;
}

function kaiser(n: number, beta: number): Float64Array {
  const i0 = (x: number): number => {
    let s = 1;
    let t = 1;
    for (let k = 1; k < 40; k++) {
      t *= (x / (2 * k)) ** 2;
      s += t;
    }
    return s;
  };
  const w = new Float64Array(n);
  const d = i0(beta);
  for (let i = 0; i < n; i++) {
    const r = (2 * i) / (n - 1) - 1;
    w[i] = i0(beta * Math.sqrt(Math.max(0, 1 - r * r))) / d;
  }
  return w;
}

const NEXT: Record<string, string[]> = { A: ['B'], B: ['C', 'Cp'], C: ['D'], Cp: ['D'], D: ['A'] };
const SEQ: Array<Array<'A' | 'B' | 'C' | 'Cp' | 'D'>> = [['A'], ['B'], ['C', 'Cp'], ['D']];

export class RdsDecoder {
  private readonly cfg_: RdsDecoderConfig;
  private readonly fs_: number;
  private readonly onGroup_: ((g: RdsDecodedGroup) => void) | undefined;
  // front end
  private readonly dec_: number;
  private readonly taps_: Float64Array;
  private readonly ringI_: Float64Array;
  private readonly ringQ_: Float64Array;
  private ringPos_ = 0;
  private decCount_ = 0;
  private mixRe_ = 1;
  private mixIm_ = 0;
  private readonly mixStepRe_: number;
  private readonly mixStepIm_: number;
  private mixN_ = 0;
  // resampler
  private readonly rStep_: number;
  private rPos_ = 0; // position in decimated-sample units of the next output
  private readonly hI_ = new Float64Array(4);
  private readonly hQ_ = new Float64Array(4);
  private hCount_ = 0; // decimated samples seen
  // costas
  private ph_ = 0;
  private fr_ = 0;
  private readonly kp_: number;
  private readonly ki_: number;
  private pw_ = 0;
  // timing
  private readonly win_ = new Float64Array(SPB);
  private wPos_ = 0;
  private readonly en_ = new Float64Array(SPB);
  private nBb_ = 0;
  private best_ = 0;
  private nextEmit_ = -1;
  private prevBit_ = 0;
  private haveBit_ = false;
  // block layer
  private bitCount_ = 0;
  private reg_ = 0;
  private synced_ = false;
  private nextBlockAt_ = 0;
  private pos_ = 0;
  private cand_: Array<{ at: number; type: string; info: number }> = [];
  private grp_: number[] = [0, 0, 0, 0];
  private grpOk_ = true;
  private grpStart_ = 0;
  private grpVersionB_ = false;
  private recent_: number[] = [];
  private sinceSync_ = 0;
  private badSinceSync_ = 0;
  // fields
  private st_: RdsState = {
    synced: false,
    firstGroupTimeS: null,
    pi: null,
    programmeService: null,
    programmeType: null,
    trafficProgramme: null,
    radioText: null,
    radioTextComplete: false,
    blocksOk: 0,
    blocksBad: 0,
    blockErrorRate: 0,
    groups: 0,
    groupsDropped: 0,
    syncLosses: 0,
    carrierOffsetHz: 0,
  };
  private psBuf_: number[] = new Array(8).fill(0x20);
  private psSeen_ = 0;
  private rtBuf_: number[] = new Array(64).fill(0x20);
  private rtSeen_: boolean[] = new Array(16).fill(false);
  private rtEnd_ = -1;
  private rtFlag_ = -1;
  private samples_ = 0;

  constructor(cfg: RdsDecoderConfig) {
    this.cfg_ = { ...cfg };
    const fs = cfg.sampleRateHz;
    if (!(fs >= 120000)) throw new RangeError('sampleRateHz must be at least 120000');
    this.fs_ = fs;
    this.onGroup_ = cfg.onGroup;
    this.dec_ = Math.max(1, Math.floor(fs / FS_BB));
    const rate = fs / this.dec_;
    // Low-pass: pass 2.5 kHz, stop 3.8 kHz (stereo L-R lower sideband edge sits 4 kHz below the subcarrier), ~60 dB.
    const df = (2 * Math.PI * 1300) / fs;
    let n = Math.ceil((60 - 8) / (2.285 * df));
    if (n % 2 === 0) n++;
    const fc = 3150 / fs;
    const w = kaiser(n, 5.65);
    this.taps_ = new Float64Array(n);
    let sum = 0;
    for (let i = 0; i < n; i++) {
      const m = i - (n - 1) / 2;
      const h = m === 0 ? 2 * fc : Math.sin(2 * Math.PI * fc * m) / (Math.PI * m);
      this.taps_[i] = h * (w[i] as number);
      sum += this.taps_[i] as number;
    }
    for (let i = 0; i < n; i++) this.taps_[i] = (this.taps_[i] as number) / sum;
    this.ringI_ = new Float64Array(n);
    this.ringQ_ = new Float64Array(n);
    const a = (-2 * Math.PI * 57000) / fs;
    this.mixStepRe_ = Math.cos(a);
    this.mixStepIm_ = Math.sin(a);
    this.rStep_ = rate / FS_BB;
    const bw = cfg.loopBandwidthHz ?? 30;
    const zeta = Math.SQRT1_2;
    // Noise bandwidth B_L = (wn / 2)(zeta + 1 / (4 zeta)), so wn = 2 B_L / (zeta + 1 / (4 zeta)).
    const wn = (2 * bw) / (zeta + 1 / (4 * zeta));
    const T = 1 / FS_BB;
    this.kp_ = 2 * zeta * wn * T;
    this.ki_ = (wn * T) ** 2;
  }

  /** Feed composite samples; returns the groups completed during this call. */
  process(x: ArrayLike<number>): RdsDecodedGroup[] {
    const out: RdsDecodedGroup[] = [];
    const n = this.taps_.length;
    for (let s = 0; s < x.length; s++) {
      const v = x[s] as number;
      this.samples_++;
      const re = this.mixRe_;
      const im = this.mixIm_;
      // advance mixer phasor
      const nr = re * this.mixStepRe_ - im * this.mixStepIm_;
      const ni = re * this.mixStepIm_ + im * this.mixStepRe_;
      this.mixRe_ = nr;
      this.mixIm_ = ni;
      if (++this.mixN_ >= 4096) {
        this.mixN_ = 0;
        const m = Math.hypot(this.mixRe_, this.mixIm_);
        this.mixRe_ /= m;
        this.mixIm_ /= m;
      }
      this.ringI_[this.ringPos_] = v * re;
      this.ringQ_[this.ringPos_] = v * im;
      this.ringPos_ = this.ringPos_ + 1 === n ? 0 : this.ringPos_ + 1;
      if (++this.decCount_ >= this.dec_) {
        this.decCount_ = 0;
        let ai = 0;
        let aq = 0;
        let p = this.ringPos_;
        for (let k = 0; k < n; k++) {
          const t = this.taps_[k] as number;
          ai += t * (this.ringI_[p] as number);
          aq += t * (this.ringQ_[p] as number);
          p = p + 1 === n ? 0 : p + 1;
        }
        this.pushDecimated_(ai, aq, out);
      }
    }
    return out;
  }

  private pushDecimated_(i: number, q: number, out: RdsDecodedGroup[]): void {
    for (let k = 0; k < 3; k++) {
      this.hI_[k] = this.hI_[k + 1] as number;
      this.hQ_[k] = this.hQ_[k + 1] as number;
    }
    this.hI_[3] = i;
    this.hQ_[3] = q;
    this.hCount_++;
    if (this.hCount_ < 4) return;
    // History holds samples with indices c-3..c where c = hCount_-1; interpolate between h[1] and h[2].
    // rPos_ is the fractional position within [h1, h2) for the next output; outputs while rPos_ < 1.
    while (this.rPos_ < 1) {
      const u = this.rPos_;
      const yi = cubic(this.hI_, u);
      const yq = cubic(this.hQ_, u);
      this.rPos_ += this.rStep_;
      this.pushBaseband_(yi, yq, out);
    }
    this.rPos_ -= 1;
  }

  private pushBaseband_(zi: number, zq: number, out: RdsDecodedGroup[]): void {
    // Costas
    const c = Math.cos(this.ph_);
    const sn = Math.sin(this.ph_);
    const I = zi * c + zq * sn;
    const Q = zq * c - zi * sn;
    const p = I * I + Q * Q;
    this.pw_ += (this.nBb_ < 200 ? 0.02 : 0.001) * (p - this.pw_);
    let e = (I * Q) / (this.pw_ + 1e-30);
    if (e > 1) e = 1;
    else if (e < -1) e = -1;
    this.fr_ += this.ki_ * e;
    this.ph_ += this.fr_ + this.kp_ * e;
    if (this.ph_ > Math.PI) this.ph_ -= 2 * Math.PI;
    else if (this.ph_ < -Math.PI) this.ph_ += 2 * Math.PI;
    this.st_.carrierOffsetHz = (this.fr_ * FS_BB) / (2 * Math.PI);
    // timing: window of last 16 samples
    this.win_[this.wPos_] = I;
    this.wPos_ = (this.wPos_ + 1) % SPB;
    const n = this.nBb_++;
    if (n < SPB - 1) return;
    let d = 0;
    for (let k = 0; k < SPB; k++) {
      const v = this.win_[(this.wPos_ + k) % SPB] as number;
      d += k < SPB / 2 ? v : -v;
    }
    const ph = n % SPB;
    const prev = this.en_[ph] as number;
    this.en_[ph] = prev + (d * d - prev) / 16;
    // Best phase is the argmax of the energy table; a change needs a small margin over the current one (hysteresis).
    let arg = 0;
    for (let k = 1; k < SPB; k++) if ((this.en_[k] as number) > (this.en_[arg] as number)) arg = k;
    if ((this.en_[arg] as number) > TIMING_HYSTERESIS * (this.en_[this.best_] as number)) this.best_ = arg;
    if (this.nextEmit_ < 0) {
      if (n >= SPB * 12) this.nextEmit_ = n + ((this.best_ - ph + SPB) % SPB);
      else return;
    }
    if (n === this.nextEmit_) {
      let delta = (this.best_ - ph + SPB) % SPB;
      if (delta > SPB / 2) delta -= SPB;
      this.nextEmit_ = n + SPB + (delta > 0 ? 1 : delta < 0 ? -1 : 0);
      const y = d >= 0 ? 1 : 0;
      if (this.haveBit_) this.pushBit_(y ^ this.prevBit_, out);
      this.prevBit_ = y;
      this.haveBit_ = true;
    }
  }

  /**
   * Bit-level entry (also used internally): feed one differentially decoded bit. Exposed for tests of block
   * synchronisation and error rejection without the radio front end.
   */
  pushBit(bit: number, out: RdsDecodedGroup[] = []): RdsDecodedGroup[] {
    this.pushBit_(bit & 1, out);
    return out;
  }

  private pushBit_(bit: number, out: RdsDecodedGroup[]): void {
    this.reg_ = ((this.reg_ << 1) | bit) & 0x3ffffff;
    const idx = this.bitCount_++; // index of this bit
    if (idx < 25) return;
    const type = rdsBlockType(this.reg_);
    if (!this.synced_) {
      if (type === null) return;
      this.cand_.push({ at: idx, type, info: (this.reg_ >>> 10) & 0xffff });
      while (this.cand_.length > 0 && (this.cand_[0] as { at: number }).at < idx - 26) this.cand_.shift();
      const prev = this.cand_.find((c) => c !== null && c.at === idx - 26);
      if (prev && (NEXT[prev.type] as string[]).includes(type)) {
        this.synced_ = true;
        this.st_.synced = true;
        this.sinceSync_ = 0;
        this.badSinceSync_ = 0;
        this.recent_ = [];
        this.cand_ = [];
        this.nextBlockAt_ = idx + 26;
        this.grp_ = [0, 0, 0, 0];
        this.grpOk_ = false; // when the first block seen is not an A block the group is mid way and is dropped
        // The block that started the candidate pair is stored too, so a clean stream loses no group.
        this.pos_ = blockPos(prev.type);
        this.acceptBlock_(prev.type, prev.at, out, true, prev.info);
        this.pos_ = (this.pos_ + 1) % 4;
        this.acceptBlock_(type, idx, out, true, (this.reg_ >>> 10) & 0xffff);
        this.pos_ = (this.pos_ + 1) % 4;
      }
      return;
    }
    if (idx !== this.nextBlockAt_) return;
    this.nextBlockAt_ = idx + 26;
    const expect = SEQ[this.pos_] as string[];
    const ok = type !== null && expect.includes(type);
    if (ok) this.acceptBlock_(type as string, idx, out, false, (this.reg_ >>> 10) & 0xffff);
    else {
      this.st_.blocksBad++;
      this.badSinceSync_++;
      this.sinceSync_++;
      this.recent_.push(1);
      this.grpOk_ = false;
      if (this.pos_ === 3) this.finishGroup_(out);
    }
    if (this.recent_.length > 40) this.recent_.shift();
    const badRecent = this.recent_.reduce((a, b) => a + b, 0);
    if ((this.sinceSync_ <= 6 && this.badSinceSync_ >= 3) || badRecent > 20) {
      this.synced_ = false;
      this.st_.synced = false;
      this.st_.syncLosses++;
      this.cand_ = [];
      return;
    }
    this.pos_ = (this.pos_ + 1) % 4;
    this.st_.blockErrorRate = this.st_.blocksBad / (this.st_.blocksOk + this.st_.blocksBad);
  }

  private acceptBlock_(type: string, idx: number, out: RdsDecodedGroup[], first: boolean, info: number): void {
    this.st_.blocksOk++;
    this.recent_.push(0);
    if (!first) this.sinceSync_++;
    this.grp_[this.pos_] = info;
    if (this.pos_ === 0) {
      this.grpOk_ = true;
      this.grpStart_ = idx - 25;
    }
    if (this.pos_ === 2) this.grpVersionB_ = type === 'Cp';
    if (this.pos_ === 3) this.finishGroup_(out);
    this.st_.blockErrorRate = this.st_.blocksBad / (this.st_.blocksOk + this.st_.blocksBad);
  }

  private finishGroup_(out: RdsDecodedGroup[]): void {
    if (!this.grpOk_) {
      this.st_.groupsDropped++;
      return;
    }
    const w = this.grp_;
    const g: RdsDecodedGroup = {
      words: [w[0] as number, w[1] as number, w[2] as number, w[3] as number],
      type: ((w[1] as number) >> 12) & 15,
      version: this.grpVersionB_ ? 'B' : 'A',
      bitIndex: this.grpStart_,
    };
    this.grpOk_ = false;
    this.st_.groups++;
    if (this.st_.firstGroupTimeS === null) this.st_.firstGroupTimeS = this.samples_ / this.fs_;
    this.assemble_(g);
    out.push(g);
    this.onGroup_?.(g);
  }

  private assemble_(g: RdsDecodedGroup): void {
    const [a, b, c, d] = g.words;
    if (this.st_.pi !== a) {
      this.st_.pi = a;
      this.psSeen_ = 0;
      this.psBuf_.fill(0x20);
      this.st_.programmeService = null;
      this.rtSeen_.fill(false);
      this.rtEnd_ = -1;
      this.st_.radioText = null;
      this.st_.radioTextComplete = false;
    }
    this.st_.trafficProgramme = ((b >> 10) & 1) === 1;
    this.st_.programmeType = (b >> 5) & 31;
    if (g.type === 0 && g.version === 'A') {
      const seg = b & 3;
      this.psBuf_[2 * seg] = d >> 8;
      this.psBuf_[2 * seg + 1] = d & 255;
      this.psSeen_ |= 1 << seg;
      if (this.psSeen_ === 15) this.st_.programmeService = String.fromCharCode(...this.psBuf_);
    } else if (g.type === 2 && g.version === 'A') {
      const flag = (b >> 4) & 1;
      if (flag !== this.rtFlag_) {
        this.rtFlag_ = flag;
        this.rtSeen_.fill(false);
        this.rtBuf_.fill(0x20);
        this.rtEnd_ = -1;
      }
      const seg = b & 15;
      const ch = [c >> 8, c & 255, d >> 8, d & 255];
      for (let k = 0; k < 4; k++) {
        this.rtBuf_[4 * seg + k] = ch[k] as number;
        if (ch[k] === 0x0d && this.rtEnd_ < 0) this.rtEnd_ = 4 * seg + k;
      }
      this.rtSeen_[seg] = true;
      let contiguous = 0;
      while (contiguous < 16 && this.rtSeen_[contiguous]) contiguous++;
      let len = contiguous * 4;
      let complete = contiguous === 16;
      if (this.rtEnd_ >= 0 && this.rtEnd_ < len) {
        len = this.rtEnd_;
        complete = true;
      }
      this.st_.radioTextComplete = complete;
      this.st_.radioText = len > 0 ? String.fromCharCode(...this.rtBuf_.slice(0, len)).replace(/ +$/u, '') : null;
    }
  }

  get state(): RdsState {
    return { ...this.st_ };
  }

  /** Reset every internal state to the freshly constructed values. */
  reset(): void {
    Object.assign(this, new RdsDecoder(this.cfg_));
  }
}

function blockPos(type: string): number {
  return type === 'A' ? 0 : type === 'B' ? 1 : type === 'D' ? 3 : 2;
}

function cubic(h: Float64Array, u: number): number {
  // Catmull-Rom between h[1] and h[2], u in [0,1)
  const p0 = h[0] as number;
  const p1 = h[1] as number;
  const p2 = h[2] as number;
  const p3 = h[3] as number;
  return p1 + 0.5 * u * (p2 - p0 + u * (2 * p0 - 5 * p1 + 4 * p2 - p3 + u * (3 * (p1 - p2) + p3 - p0)));
}
