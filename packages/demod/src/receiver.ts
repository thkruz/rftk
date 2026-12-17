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

/** Deviation that maps to +-1.0 at the discriminator output. */
export const FM_FULL_SCALE_DEVIATION_HZ = { wfm: 75000, nfm: 5000 } as const;

/** Lower edge of the SSB audio passband, Hz. */
export const SSB_AUDIO_LOW_HZ = 300;
/** Distance below SSB_AUDIO_LOW_HZ at which the opposite sideband must already be in the stopband, Hz. */
export const SSB_REJECT_GUARD_HZ = 800;

const STAGE_A_ATTEN_DB = 60;
const STAGE_B_ATTEN_DB = 70;
const AUDIO_ATTEN_DB = 60;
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
    this.applyPending();
    return this.chain.latencyS;
  }
  /** Mean power of the filtered channel over the last process call, dBFS; -Infinity before any input. */
  get channelPowerDbfs(): number {
    return this.powerDbfs;
  }

  setMode(mode: DemodMode, bandwidthHz?: number): void {
    if (bandwidthHz !== undefined && !(bandwidthHz > 0)) throw new RangeError('bandwidthHz must be positive');
    this.modeV = mode;
    this.bandwidthV = bandwidthHz ?? DEFAULT_BANDWIDTH_HZ[mode];
    this.pendingRebuild = true;
  }

  setBandwidthHz(hz: number): void {
    if (!(hz > 0)) throw new RangeError('bandwidthHz must be positive');
    this.bandwidthV = hz;
    this.pendingRebuild = true;
  }

  /** Phase-continuous: only the per-sample rotation changes, the mixer phase is kept. */
  setOffsetHz(hz: number): void {
    this.offsetV = hz;
    this.mixer.setOffsetHz(hz);
  }

  /** Clears filter, demodulator and AGC state (not the mixer phase) after a stream break. */
  reset(): void {
    this.chain = this.build();
    this.pendingRebuild = false;
    this.powerDbfs = Number.NEGATIVE_INFINITY;
  }

  process(iq: Float32Array): Float32Array {
    this.applyPending();
    const c = this.chain;
    const n = iq.length >> 1;
    if (n === 0) return this.outF32.subarray(0, 0);

    this.bufMix = grow(this.bufMix, 2 * n);
    this.mixer.process(iq, n, this.bufMix);

    let src: Float64Array = this.bufMix;
    let nSrc = n;
    if (c.stageA) {
      this.bufA = grow(this.bufA, 2 * (Math.ceil(n / c.da) + 1));
      nSrc = c.stageA.process(src, nSrc, this.bufA);
      src = this.bufA;
    }
    this.bufB = grow(this.bufB, 2 * (nSrc + 1));
    const nB = c.stageB.process(src, nSrc, this.bufB);
    const ch = this.bufB;

    if (nB > 0) {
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

    if (this.outF32.length < nOut) this.outF32 = new Float32Array(Math.max(nOut, 2 * this.outF32.length));
    for (let k = 0; k < nOut; k++) this.outF32[k] = out[k]!;
    return this.outF32.subarray(0, nOut);
  }

  private applyPending(): void {
    if (!this.pendingRebuild) return;
    this.chain = this.build();
    this.pendingRebuild = false;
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
