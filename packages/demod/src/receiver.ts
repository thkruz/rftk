import { CarrierAgc, DcBlocker, Deemphasis, FmDiscriminator, HighpassBiquad, Mixer, PeakAgc } from './blocks.js';
import { ComplexDecimatingFir, type ComplexTaps, DecimatingFir, designComplexBandpass, designLowpass } from './fir.js';

export type DemodMode = 'wfm' | 'nfm' | 'am' | 'usb' | 'lsb' | 'cw';

/** Default channel bandwidth per mode, Hz. wfm 200000, nfm 12500, am 10000 (two-sided RF bandwidth); usb/lsb 2700, cw 500 (audio passband width). */
export const DEFAULT_BANDWIDTH_HZ: Record<DemodMode, number> = {
  wfm: 200000,
  nfm: 12500,
  am: 10000,
  usb: 2700,
  lsb: 2700,
  cw: 500,
};

export interface ChannelReceiverConfig {
  /** Complex baseband input rate, e.g. 500000. */
  inputRateHz: number;
  /** Output rate; inputRateHz / audioRateHz must be an integer >= 1. */
  audioRateHz: number;
  mode: DemodMode;
  /** Overrides DEFAULT_BANDWIDTH_HZ[mode]. */
  bandwidthHz?: number;
  /** The wanted signal sits at +offsetHz in the input; default 0. */
  offsetHz?: number;
  /** wfm only, default 75e-6; 0 disables. */
  deemphasisS?: number;
  /** cw only, default 700. */
  cwPitchHz?: number;
}

/**
 * Duration of the crossfade at a mode or bandwidth change, seconds. The outgoing chain keeps running for this long while
 * the incoming chain, already primed with the recent channel input, takes over. 10 ms is long enough that a step between
 * two unrelated waveforms is spread over many samples (a 1 kHz audio cycle is 1 ms) and short enough that it is not heard as
 * a transition; it is also longer than the group delay of any default channel filter.
 */
export const MODE_CROSSFADE_S = 0.01;

/** Deviation that maps to +-1.0 at the discriminator output. */
export const FM_FULL_SCALE_DEVIATION_HZ = { wfm: 75000, nfm: 5000 } as const;

/** Lower edge of the SSB audio passband, Hz. */
export const SSB_AUDIO_LOW_HZ = 300;
/** Distance below SSB_AUDIO_LOW_HZ at which the opposite sideband must already be in the stopband, Hz. */
export const SSB_REJECT_GUARD_HZ = 800;

const STAGE_A_ATTEN_DB = 60;
const STAGE_B_ATTEN_DB = 70;
const AUDIO_ATTEN_DB = 60;
const PRIME_EXTRA_S = 0.01;
/** Input samples per priming call; priming works in chunks so that its scratch buffers stay small. */
const PRIME_CHUNK = 4096;
/**
 * Seconds of mixer output kept for priming. A new chain wants 4 x its filter delay plus 10 ms. Measured at 500 kHz input:
 * 45 ms for nfm at 1.5 kHz, 58 ms for am at 1.5 kHz, 45 ms for cw at 250 Hz, 12 to 21 ms for wfm and usb/lsb. 50 ms therefore
 * covers wfm, usb, lsb, nfm >= 1.5 kHz, am >= 2 kHz and cw >= 250 Hz (the supported range). Narrower settings are primed with the
 * 50 ms that exist: the new chain then starts with a short filter transient inside the fade (nfm 500 Hz wants 92 ms).
 */
export const PRIME_HISTORY_S = 0.05;
const NFM_HIGHPASS_HZ = 300;
const NFM_AUDIO_HZ = 3000;
const NFM_AUDIO_TRANSITION_HZ = 600;
const WFM_AUDIO_PASS_HZ = 15000;
const WFM_AUDIO_STOP_HZ = 19000;
const MIN_WFM_DISCRIMINATOR_RATE_HZ = 200000;

function grow(buf: Float64Array, n: number): Float64Array {
  return buf.length >= n ? buf : new Float64Array(Math.max(n, 2 * buf.length));
}

interface ChannelPlan {
  /** Channel filter, complex taps (SSB) or real taps. */
  taps: ComplexTaps | Float64Array;
  /** Largest |frequency| of the channel passband (-6 dB point), Hz; sets the stage A alias margin. */
  maxEdgeHz: number;
}

/** Largest |frequency| of the channel passband (-6 dB point) relative to the carrier. */
function channelMaxEdge(mode: DemodMode, bw: number): number {
  if (mode === 'usb' || mode === 'lsb') return SSB_AUDIO_LOW_HZ + bw + SSB_REJECT_GUARD_HZ / 2;
  return bw / 2;
}

function planChannel(mode: DemodMode, bw: number, rateHz: number): ChannelPlan {
  switch (mode) {
    case 'wfm':
    case 'nfm':
    case 'am':
      return { taps: designLowpass(bw / 2, 0.25 * bw, rateHz, STAGE_B_ATTEN_DB), maxEdgeHz: bw / 2 };
    case 'cw':
      return { taps: designLowpass(bw / 2, bw, rateHz, STAGE_B_ATTEN_DB), maxEdgeHz: bw / 2 };
    case 'usb':
    case 'lsb': {
      const sign = mode === 'usb' ? 1 : -1;
      const lo = SSB_AUDIO_LOW_HZ - SSB_REJECT_GUARD_HZ / 2; // -6 dB point just below the audio passband
      const hi = SSB_AUDIO_LOW_HZ + bw + SSB_REJECT_GUARD_HZ / 2;
      const taps = designComplexBandpass(sign * ((lo + hi) / 2), (hi - lo) / 2, SSB_REJECT_GUARD_HZ, rateHz, STAGE_B_ATTEN_DB);
      return { taps, maxEdgeHz: Math.max(Math.abs(lo), hi) };
    }
  }
}

/** Largest divisor d of r with inputRate / d >= minRate (at least 1). */
function chooseDecimation(r: number, inputRateHz: number, minRateHz: number): number {
  let best = 1;
  for (let d = 1; d <= r; d++) if (r % d === 0 && inputRateHz / d >= minRateHz) best = d;
  return best;
}

interface Chain {
  mode: DemodMode;
  bandwidthHz: number;
  rateAHz: number;
  da: number;
  d2: number;
  stageA: ComplexDecimatingFir | null;
  stageB: ComplexDecimatingFir;
  discriminator: FmDiscriminator | null;
  deemphasis: Deemphasis | null;
  carrierAgc: CarrierAgc | null;
  rateDcBlock: DcBlocker | null;
  cwOsc: Mixer | null;
  audioFir: DecimatingFir | null;
  highpass: HighpassBiquad | null;
  audioDc: DcBlocker | null;
  agc: PeakAgc | null;
  latencyS: number;
}

/**
 * Streaming channel receiver: fine mixer, channel filter and decimation, demodulator, audio filter and decimation.
 * Experimental, not verified.
 */
export class ChannelReceiver {
  private readonly inputRateHz: number;
  private readonly audioRateHz: number;
  private readonly ratio: number;
  private readonly deemphasisS: number;
  private readonly cwPitchHz: number;
  private modeV: DemodMode;
  private bandwidthV: number;
  private offsetV: number;
  private readonly mixer: Mixer;
  private chain: Chain;
  private pendingRebuild = false;
  /** Chain built for the pending settings (not yet primed); the latency getters and applyPending share it. */
  private built: Chain | null = null;
  /** Input samples consumed since construction or reset(); keeps decimation phases and the fade on one timeline. */
  private totalIn = 0;
  /** Recent mixer output (interleaved, single precision), a ring, used to prime a new chain so that it has no filter start-up transient. */
  private readonly ring: Float32Array;
  private readonly ringCap: number;
  private ringHead = 0;
  private ringFill = 0;
  private fadeOut: Chain | null = null;
  private fadePos = 0;
  private readonly fadeLen: number;
  private fadeEqualPower = false;
  /** Latency difference between the chains of a same-mode fade, audio samples; 0 when no delay alignment is used. */
  private fadeDiff = 0;
  /** Which chain has the lower latency (and is delayed during the fade). */
  private fadeLowIsNew = false;
  private fadeHist: Float64Array = new Float64Array(0);
  private bufAlign: Float64Array = new Float64Array(1024);
  private outRef: Float64Array = new Float64Array(0);
  private bufOld: Float64Array = new Float64Array(1024);
  private readonly bufHist: Float64Array = new Float64Array(2 * PRIME_CHUNK);
  private powerDbfs = Number.NEGATIVE_INFINITY;

  private bufMix: Float64Array = new Float64Array(2048);
  private bufA: Float64Array = new Float64Array(2048);
  private bufB: Float64Array = new Float64Array(2048);
  private bufD: Float64Array = new Float64Array(1024);
  private bufO: Float64Array = new Float64Array(1024);
  private outF32 = new Float32Array(1024);

  constructor(cfg: ChannelReceiverConfig) {
    const { inputRateHz, audioRateHz } = cfg;
    if (!(inputRateHz > 0) || !(audioRateHz > 0) || !Number.isFinite(inputRateHz) || !Number.isFinite(audioRateHz)) {
      throw new RangeError('rates must be positive and finite');
    }
    const r = inputRateHz / audioRateHz;
    if (r < 1 || Math.abs(r - Math.round(r)) > 1e-9) {
      throw new RangeError(`inputRateHz / audioRateHz must be an integer >= 1, got ${r}`);
    }
    this.inputRateHz = inputRateHz;
    this.audioRateHz = audioRateHz;
    this.ratio = Math.round(r);
    this.modeV = cfg.mode;
    this.bandwidthV = cfg.bandwidthHz ?? DEFAULT_BANDWIDTH_HZ[cfg.mode];
    this.offsetV = cfg.offsetHz ?? 0;
    this.deemphasisS = cfg.deemphasisS ?? 75e-6;
    this.cwPitchHz = cfg.cwPitchHz ?? 700;
    this.mixer = new Mixer(inputRateHz, this.offsetV);
    this.fadeLen = Math.max(1, Math.round(MODE_CROSSFADE_S * audioRateHz));
    this.ringCap = Math.max(PRIME_CHUNK, Math.ceil(PRIME_HISTORY_S * inputRateHz));
    this.ring = new Float32Array(2 * this.ringCap);
    this.chain = this.build();
  }

  get mode(): DemodMode {
    return this.modeV;
  }
  get bandwidthHz(): number {
    return this.bandwidthV;
  }
  get offsetHz(): number {
    return this.offsetV;
  }
  /** Delay from an input sample to the audio it produces, seconds (FIR group delays summed; the 300 Hz NFM high-pass is not counted). */
  get latencyS(): number {
    return this.settled().latencyS;
  }
  /** Rate at which the channel filter and the FM discriminator run, Hz: inputRateHz divided by the coarse decimation. */
  get channelRateHz(): number {
    return this.settled().rateAHz;
  }

  /** The chain for the current settings: the live one, or an unprimed one built from the pending settings (no side effects on the audio). */
  private settled(): Chain {
    if (!this.pendingRebuild) return this.chain;
    this.built ??= this.build();
    return this.built;
  }

  private markPending(): void {
    this.built = null;
    this.pendingRebuild = this.modeV !== this.chain.mode || this.bandwidthV !== this.chain.bandwidthHz;
  }
  /** Mean power of the filtered channel over the last process call, dBFS; -Infinity before any input. */
  get channelPowerDbfs(): number {
    return this.powerDbfs;
  }

  setMode(mode: DemodMode, bandwidthHz?: number): void {
    if (bandwidthHz !== undefined && !(bandwidthHz > 0)) throw new RangeError('bandwidthHz must be positive');
    this.modeV = mode;
    this.bandwidthV = bandwidthHz ?? DEFAULT_BANDWIDTH_HZ[mode];
    this.markPending();
  }

  setBandwidthHz(hz: number): void {
    if (!(hz > 0)) throw new RangeError('bandwidthHz must be positive');
    this.bandwidthV = hz;
    this.markPending();
  }

  /** Phase-continuous: only the per-sample rotation changes, the mixer phase is kept. */
  setOffsetHz(hz: number): void {
    this.offsetV = hz;
    this.mixer.setOffsetHz(hz);
  }

  /** Clears filter, demodulator and AGC state (not the mixer phase) after a stream break. */
  reset(): void {
    this.totalIn = 0;
    this.ringHead = 0;
    this.ringFill = 0;
    this.fadeOut = null;
    this.fadePos = 0;
    this.built = null;
    this.chain = this.build();
    this.pendingRebuild = false;
    this.powerDbfs = Number.NEGATIVE_INFINITY;
  }

  process(iq: Float32Array): Float32Array {
    this.applyPending();
    const n = iq.length >> 1;
    if (n === 0) return this.outF32.subarray(0, 0);

    this.bufMix = grow(this.bufMix, 2 * n);
    this.mixer.process(iq, n, this.bufMix);

    // The outgoing chain of a crossfade runs first (its result is copied aside), then the current chain.
    let nOld = 0;
    if (this.fadeOut) {
      nOld = this.runChain(this.fadeOut, this.bufMix, n, false);
      this.bufOld = grow(this.bufOld, nOld);
      this.bufOld.set(this.outRef.subarray(0, nOld));
    }
    const nOut = this.runChain(this.chain, this.bufMix, n, true);
    const out = this.outRef;
    if (this.fadeOut) {
      // Both chains are aligned to the same input timeline, so their output counts are equal.
      const m = Math.min(nOut, nOld);
      if (this.fadeDiff > 0) this.alignLow(this.fadeLowIsNew ? out : this.bufOld, m);
      for (let k = 0; k < m; k++) {
        const w = Math.min(1, (this.fadePos + k + 0.5) / this.fadeLen);
        // Equal power (sin/cos) for different modes, whose audio is unrelated. Same mode: the audio is the same signal, the
        // lower-latency chain is delayed to line it up (alignLow), and the linear law then keeps the level constant.
        const gNew = this.fadeEqualPower ? Math.sin(0.5 * Math.PI * w) : w;
        const gOld = this.fadeEqualPower ? Math.cos(0.5 * Math.PI * w) : 1 - w;
        out[k] = gNew * out[k]! + gOld * this.bufOld[k]!;
      }
      this.fadePos += nOut;
      if (this.fadePos >= this.fadeLen) this.fadeOut = null;
    }
    this.pushRing(this.bufMix, n);
    this.totalIn += n;

    if (this.outF32.length < nOut) this.outF32 = new Float32Array(Math.max(nOut, 2 * this.outF32.length));
    for (let k = 0; k < nOut; k++) this.outF32[k] = out[k]!;
    return this.outF32.subarray(0, nOut);
  }

  /**
   * Replaces the first m samples of the lower-latency chain's block by a delayed copy, so that during the fade both chains
   * carry the same audio at the same time. The delay is the full latency difference in the middle of the fade and is
   * ramped to zero (new chain lower) or from zero (old chain lower) over the half of the fade in which the delayed chain
   * has the small weight, so no jump in time is heard at either end. Linear interpolation between samples.
   */
  private alignLow(low: Float64Array, m: number): void {
    if (m === 0) return;
    // Old chain lower: it has no history before the fade, so its first sample stands in for it.
    if (this.fadePos === 0 && !this.fadeLowIsNew) this.fadeHist.fill(low[0]!);
    const hl = this.fadeHist.length;
    this.bufAlign = grow(this.bufAlign, hl + m);
    const t = this.bufAlign;
    t.set(this.fadeHist, 0);
    t.set(low.subarray(0, m), hl);
    for (let k = 0; k < m; k++) {
      const w = Math.min(1, (this.fadePos + k + 0.5) / this.fadeLen);
      const ramp = this.fadeLowIsNew ? 1 - Math.min(1, Math.max(0, 2 * w - 1)) : Math.min(1, 2 * w);
      const pos = hl + k - this.fadeDiff * ramp;
      const i0 = Math.floor(pos);
      const f = pos - i0;
      low[k] = f === 0 ? t[i0]! : (1 - f) * t[i0]! + f * t[i0 + 1]!;
    }
    this.fadeHist.set(t.subarray(m, m + hl));
  }

  /** Stores the last ringCap mixer output samples. */
  private pushRing(mix: Float64Array, n: number): void {
    const cap = this.ringCap;
    let from = 0;
    let cnt = n;
    if (cnt > cap) {
      from = cnt - cap;
      cnt = cap;
    }
    for (let k = 0; k < cnt; k++) {
      const i = 2 * this.ringHead;
      this.ring[i] = mix[2 * (from + k)]!;
      this.ring[i + 1] = mix[2 * (from + k) + 1]!;
      this.ringHead = this.ringHead + 1 === cap ? 0 : this.ringHead + 1;
    }
    this.ringFill = Math.min(cap, this.ringFill + cnt);
  }

  /**
   * Runs one chain over n mixed samples. The audio is left in this.bufO (float64); returns its length. Does not touch
   * the ring or the sample counter.
   */
  private runChain(c: Chain, mix: Float64Array, n: number, measure: boolean): number {
    let src: Float64Array = mix;
    let nSrc = n;
    if (c.stageA) {
      this.bufA = grow(this.bufA, 2 * (Math.ceil(n / c.da) + 1));
      nSrc = c.stageA.process(src, nSrc, this.bufA);
      src = this.bufA;
    }
    this.bufB = grow(this.bufB, 2 * (nSrc + 1));
    const nB = c.stageB.process(src, nSrc, this.bufB);
    const ch = this.bufB;

    if (measure && nB > 0) {
      let p = 0;
      for (let k = 0; k < 2 * nB; k++) p += ch[k]! * ch[k]!;
      this.powerDbfs = 10 * Math.log10(p / nB);
    }

    this.bufD = grow(this.bufD, nB + 1);
    const d = this.bufD;
    switch (c.mode) {
      case 'wfm':
        c.discriminator!.process(ch, nB, d);
        c.deemphasis?.process(d, nB);
        break;
      case 'nfm':
        c.discriminator!.process(ch, nB, d);
        break;
      case 'am':
        for (let k = 0; k < nB; k++) d[k] = Math.hypot(ch[2 * k]!, ch[2 * k + 1]!);
        c.carrierAgc!.process(d, nB);
        break;
      case 'usb':
      case 'lsb':
        for (let k = 0; k < nB; k++) d[k] = ch[2 * k]!;
        break;
      case 'cw': {
        // Rotate by +pitch, so the carrier (at 0) is heard at the pitch, and take the real part.
        this.bufO = grow(this.bufO, 2 * nB);
        c.cwOsc!.process(ch, nB, this.bufO);
        for (let k = 0; k < nB; k++) d[k] = this.bufO[2 * k]!;
        break;
      }
    }

    let nOut = nB;
    let out: Float64Array = d;
    if (c.audioFir) {
      this.bufO = grow(this.bufO, Math.ceil(nB / c.d2) + 1);
      nOut = c.audioFir.process(d, nB, this.bufO);
      out = this.bufO;
    }
    c.highpass?.process(out, nOut);
    c.audioDc?.process(out, nOut);
    c.agc?.process(out, nOut);
    this.outRef = out;
    return nOut;
  }

  /**
   * Starts a fade to the pending settings. While a fade is running the change is held (at most MODE_CROSSFADE_S), so the
   * outgoing chain is never dropped while it still carries weight; changes made meanwhile coalesce into the latest.
   */
  private applyPending(): void {
    if (!this.pendingRebuild || this.fadeOut) return;
    const old = this.chain;
    const next = this.built ?? this.build();
    this.built = null;
    const diff = Math.abs(old.latencyS - next.latencyS) * this.audioRateHz;
    const align = old.mode === next.mode && diff > 0.1;
    const histLen = align ? Math.ceil(diff) + 3 : 0;
    const lowIsNew = next.latencyS < old.latencyS;
    const tail = this.prime(next, align && lowIsNew ? histLen : 0);
    // Same AGC type: the AGC is slow (0.5 s) and the primed history is shorter, so take the running state from the old chain.
    if (old.agc && next.agc) next.agc.setState(old.agc.state);
    if (old.carrierAgc && next.carrierAgc) next.carrierAgc.setState(old.carrierAgc.state);
    this.fadeOut = old;
    this.fadePos = 0;
    this.fadeEqualPower = old.mode !== next.mode;
    this.fadeDiff = align ? diff : 0;
    this.fadeLowIsNew = lowIsNew;
    this.fadeHist = tail ?? new Float64Array(histLen);
    this.chain = next;
    this.pendingRebuild = false;
  }

  /**
   * Brings a freshly built chain to the state it would have had if it had run on the recent input: aligns its
   * decimation phases to the global input count and feeds it the stored history (output discarded), so the new chain
   * has neither a start-up transient nor a different number of output samples than the old one.
   */
  private prime(c: Chain, tailLen: number): Float64Array | null {
    const ratio = this.ratio;
    // History length: the start-up garbage of the channel filters (twice their delay) is still inside the audio filter
    // for twice its delay, so 4 x the total delay would be the minimum with no IIR; add 10 ms for the de-emphasis, the
    // 300 Hz NFM high-pass and the AGC and DC blockers to settle. A whole number of groups, at most what is stored.
    const want = Math.ceil(((4 * c.latencyS + PRIME_EXTRA_S) * this.inputRateHz) / ratio) * ratio + ratio;
    const have = Math.min(this.ringFill, this.totalIn);
    const h = Math.min(want, Math.floor(have / ratio) * ratio);
    const p = this.totalIn - h; // stream position at which the history starts; congruent to totalIn modulo ratio
    c.stageA?.setStreamPosition(p);
    c.audioFir?.setStreamPosition(Math.floor(p / c.da));
    const tail = tailLen > 0 ? new Float64Array(tailLen) : null;
    const cap = this.ringCap;
    let i = (this.ringHead - h + cap) % cap;
    let left = h;
    // Chunks of PRIME_CHUNK input samples, read from the ring segment by segment; the output is discarded except for the
    // last tailLen audio samples (the delay line of a fade in which this chain is the lower-latency one).
    while (left > 0) {
      const take = Math.min(PRIME_CHUNK, left, cap - i);
      for (let k = 0; k < 2 * take; k++) this.bufHist[k] = this.ring[2 * i + k]!;
      const nOut = this.runChain(c, this.bufHist, take, false);
      if (tail && nOut > 0) {
        const keep = Math.min(nOut, tailLen);
        tail.copyWithin(0, keep);
        tail.set(this.outRef.subarray(nOut - keep, nOut), tailLen - keep);
      }
      i = i + take === cap ? 0 : i + take;
      left -= take;
    }
    return tail;
  }

  private build(): Chain {
    const mode = this.modeV;
    const bw = this.bandwidthV;
    const fs = this.inputRateHz;
    const r = this.ratio;
    const minRate = mode === 'wfm' ? MIN_WFM_DISCRIMINATOR_RATE_HZ : 4 * channelMaxEdge(mode, bw);
    const da = chooseDecimation(r, fs, minRate);
    const rateA = fs / da;
    const plan = planChannel(mode, bw, rateA);
    let stageA: ComplexDecimatingFir | null = null;
    let latency = 0;
    if (da > 1) {
      // Pass up to the channel edge, stop where the channel edge would alias back in: centre rateA / 2.
      const transition = Math.max(rateA - 2 * plan.maxEdgeHz, 0.05 * rateA);
      const h = designLowpass(rateA / 2, transition, fs, STAGE_A_ATTEN_DB);
      stageA = new ComplexDecimatingFir(h, da);
      latency += stageA.delaySamples / fs;
    }
    const stageB = new ComplexDecimatingFir(plan.taps, 1);
    latency += stageB.delaySamples / rateA;

    const d2 = r / da;
    const audio = this.audioRateHz;
    const chain: Chain = {
      mode,
      bandwidthHz: bw,
      rateAHz: rateA,
      da,
      d2,
      stageA,
      stageB,
      discriminator: null,
      deemphasis: null,
      carrierAgc: null,
      rateDcBlock: null,
      cwOsc: null,
      audioFir: null,
      highpass: null,
      audioDc: null,
      agc: null,
      latencyS: 0,
    };

    let audioTaps: Float64Array | null = null;
    switch (mode) {
      case 'wfm': {
        chain.discriminator = new FmDiscriminator(rateA, FM_FULL_SCALE_DEVIATION_HZ.wfm);
        if (this.deemphasisS > 0) chain.deemphasis = new Deemphasis(rateA, this.deemphasisS);
        const pass = Math.min(WFM_AUDIO_PASS_HZ, 0.4 * audio);
        const stop = Math.min(WFM_AUDIO_STOP_HZ, audio - pass);
        audioTaps = designLowpass((pass + stop) / 2, stop - pass, rateA, AUDIO_ATTEN_DB);
        break;
      }
      case 'nfm': {
        chain.discriminator = new FmDiscriminator(rateA, FM_FULL_SCALE_DEVIATION_HZ.nfm);
        // -6 dB at 3 kHz with a 600 Hz transition: FM noise rises with frequency, so the top edge is kept sharp.
        audioTaps = designLowpass(
          Math.min(NFM_AUDIO_HZ, 0.4 * audio),
          Math.min(NFM_AUDIO_TRANSITION_HZ, 0.2 * audio),
          rateA,
          AUDIO_ATTEN_DB,
        );
        chain.highpass = new HighpassBiquad(audio, NFM_HIGHPASS_HZ);
        break;
      }
      case 'am': {
        chain.carrierAgc = new CarrierAgc(rateA);
        const pass = Math.min(bw / 2, 0.4 * audio);
        const stop = Math.min(1.4 * pass, audio - pass);
        audioTaps = designLowpass((pass + stop) / 2, stop - pass, rateA, AUDIO_ATTEN_DB);
        chain.audioDc = new DcBlocker(audio, 20);
        break;
      }
      case 'usb':
      case 'lsb':
      case 'cw': {
        if (mode === 'cw') chain.cwOsc = new Mixer(rateA, -this.cwPitchHz);
        chain.agc = new PeakAgc(audio);
        if (d2 > 1) {
          const top = mode === 'cw' ? this.cwPitchHz + bw : SSB_AUDIO_LOW_HZ + bw;
          const pass = Math.min(top, 0.4 * audio);
          audioTaps = designLowpass(audio / 2, audio - 2 * pass, rateA, AUDIO_ATTEN_DB);
        }
        break;
      }
    }
    if (audioTaps) {
      chain.audioFir = new DecimatingFir(audioTaps, d2);
      latency += chain.audioFir.delaySamples / rateA;
    } else if (d2 > 1) {
      throw new RangeError('internal: audio decimation without a filter');
    }
    chain.latencyS = latency;
    return chain;
  }
}
