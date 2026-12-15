// Implementation adapters: the TypeScript kernels and the Rust WASM module (raw exports) behind one interface, so the same
// scenarios, kernels, accuracy cases and drift runs execute on every backend. Works in Node and in a browser worker.
import { designLowpass } from './fixture.ts';
import { Fft, FirStream, iqI8ToF32, iqU8ToF32, Nco, PowerSpectrum } from './kernels.ts';

export interface Scenario { signed: boolean; full: boolean; chans: number }
export const SCENARIOS: Record<string, Scenario> = {
  chain_u8: { signed: false, full: false, chans: 1 },
  chain_i8: { signed: true, full: false, chans: 1 },
  full: { signed: false, full: true, chans: 0 },
  wf_chan: { signed: false, full: true, chans: 1 },
  ch4: { signed: false, full: false, chans: 4 },
  ch8: { signed: false, full: false, chans: 8 },
};
export const blockFor = (r: number) => (r <= 2.4 ? 131072 : r <= 8 ? 524288 : 1048576);
export const decimFor = (r: number) => (r <= 2.4 ? 8 : r <= 8 ? 32 : 64);
export const SPEC_N = 4096;
export const KERNELS = ['iq_u8', 'iq_i8', 'nco_recurrence', 'nco_exact', 'fir63', 'decim_m8', 'fft4096_f32', 'fft4096_f64', 'spectrum4096'] as const;

export interface Consumer { process(slot: Uint8Array): number }
export interface Fixtures { u8: Uint8Array; i8: Int8Array; f32: Float32Array }
export interface Impl {
  id: string;
  pipeline(sc: Scenario, rate: number, block: number): Consumer;
  /** Kernel runner on the stream fixture; null when not implemented. */
  kernel(name: string, n: number, fx: Fixtures): (() => void) | null;
  /** Per-frame single-frame linear power spectra (N = 4096 or meta N), f32 or f64 path. */
  spectra(x: Float32Array, n: number, window: number, f64path: boolean): Float64Array;
  /** NCO long run: 1e6-sample blocks of (1,0); returns last 256 complex outputs at each checkpoint count of blocks. */
  ncoDrift(mode: 'recurrence' | 'exact', checkpointBlocks: number[]): Float32Array[];
  /** FIR long run on a periodic input; returns last 64 outputs at each checkpoint block count and the actual counts. */
  firDrift(taps: Float64Array, sig: Float32Array, acc64: boolean, checkpointBlocks: number[]): Float32Array[];
}

const hann = (n: number) => Float64Array.from({ length: n }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / n));
const bh4 = (n: number) =>
  Float64Array.from({ length: n }, (_, i) => {
    const x = (2 * Math.PI * i) / n;
    return 0.35875 - 0.48829 * Math.cos(x) + 0.14128 * Math.cos(2 * x) - 0.01168 * Math.cos(3 * x);
  });
/** Windowed power spectrum with window choice and an f64 path (accuracy study). f32 path = kernels.ts arithmetic. */
class SpectrumW {
  private fft: Fft;
  private win: Float32Array | Float64Array;
  private work: Float32Array | Float64Array;
  private sumW: number;
  constructor(readonly n: number, window: number, readonly f64: boolean) {
    const w = window === 1 ? bh4(n) : hann(n);
    this.sumW = w.reduce((a, b) => a + b, 0);
    this.fft = new Fft(n, !f64);
    this.win = f64 ? w : Float32Array.from(w);
    this.work = f64 ? new Float64Array(2 * n) : new Float32Array(2 * n);
  }
  frame(x: Float32Array, off: number, out: Float64Array, o: number): void {
    const { n, win, work } = this;
    for (let i = 0; i < n; i++) {
      work[2 * i] = (x[off + 2 * i] as number) * (win[i] as number);
      work[2 * i + 1] = (x[off + 2 * i + 1] as number) * (win[i] as number);
    }
    this.fft.forward(work);
    const k = 1 / (this.sumW * this.sumW);
    for (let i = 0; i < n; i++) out[o + i] = ((work[2 * i] as number) ** 2 + (work[2 * i + 1] as number) ** 2) * k;
  }
}

const chanFreq = (c: number) => 0.0731 + 0.0113 * c;

export const tsImpl: Impl = {
  id: 'ts',
  pipeline(sc, rate, block) {
    const decim = decimFor(rate);
    const taps = designLowpass(16 * decim, 0.45 / decim);
    const f32 = new Float32Array(2 * block);
    const i8views = new WeakMap<Uint8Array, Int8Array>();
    const full = sc.full ? { ps: new PowerSpectrum(SPEC_N), db: new Float64Array(SPEC_N) } : null;
    const ch = Array.from({ length: sc.chans }, (_, c) => ({
      nco: new Nco(chanFreq(c)),
      fir: new FirStream(taps, decim),
      ps: new PowerSpectrum(SPEC_N),
      mixed: new Float32Array(2 * block),
      dec: new Float32Array((2 * block) / decim + 8),
      db: new Float64Array(SPEC_N),
    }));
    return {
      process(slot) {
        if (sc.signed) {
          let v = i8views.get(slot);
          if (!v) i8views.set(slot, (v = new Int8Array(slot.buffer, slot.byteOffset, 2 * block)));
          iqI8ToF32(v, f32, 2 * block);
        }
        else iqU8ToF32(slot, f32, 2 * block);
        if (full) {
          full.ps.accumulate(f32, block);
          full.ps.finishDb(full.db);
        }
        let frames = 0;
        for (const c of ch) {
          c.nco.mixRecurrence(f32, block, c.mixed);
          const nd = c.fir.process(c.mixed, block, c.dec);
          if (nd >= SPEC_N) {
            c.ps.accumulate(c.dec, nd);
            c.ps.finishDb(c.db);
            frames++;
          }
        }
        return frames;
      },
    };
  },
  kernel(name, n, fx) {
    const sig = fx.f32;
    const out = new Float32Array(2 * n);
    switch (name) {
      case 'iq_u8': return () => iqU8ToF32(fx.u8, out, 2 * n);
      case 'iq_i8': return () => iqI8ToF32(fx.i8, out, 2 * n);
      case 'nco_recurrence': { const k = new Nco(0.0731); return () => k.mixRecurrence(sig, n, out); }
      case 'nco_exact': { const k = new Nco(0.0731); return () => k.mixExact(sig, n, out); }
      case 'fir63': { const f = new FirStream(designLowpass(63, 0.2)); return () => void f.process(sig, n, out); }
      case 'decim_m8': { const f = new FirStream(designLowpass(128, 0.5 / 8), 8); return () => void f.process(sig, n, out); }
      case 'fft4096_f32': {
        const fft = new Fft(4096, true);
        const w = new Float32Array(8192);
        return () => { for (let b = 0; b + 4096 <= n; b += 4096) { w.set(sig.subarray(2 * b, 2 * (b + 4096))); fft.forward(w); } };
      }
      case 'fft4096_f64': {
        const fft = new Fft(4096, false);
        const w = new Float64Array(8192);
        return () => { for (let b = 0; b + 4096 <= n; b += 4096) { for (let i = 0; i < 8192; i++) w[i] = sig[2 * b + i] as number; fft.forward(w); } };
      }
      case 'spectrum4096': { const ps = new PowerSpectrum(4096); const db = new Float64Array(4096); return () => { ps.accumulate(sig, n); ps.finishDb(db); }; }
    }
    return null;
  },
  spectra(x, n, window, f64path) {
    const frames = x.length / (2 * n);
    const s = new SpectrumW(n, window, f64path);
    const out = new Float64Array(frames * n);
    for (let f = 0; f < frames; f++) s.frame(x, f * 2 * n, out, f * n);
    return out;
  },
  ncoDrift(mode, cps) {
    const blk = 1_000_000;
    const src = new Float32Array(2 * blk);
    for (let i = 0; i < blk; i++) src[2 * i] = 1;
    const dst = new Float32Array(2 * blk);
    const nco = new Nco(0.0731);
    const res: Float32Array[] = [];
    let done = 0;
    for (const t of cps) {
      while (done < t) { if (mode === 'exact') nco.mixExact(src, blk, dst); else nco.mixRecurrence(src, blk, dst); done++; }
      res.push(dst.slice(2 * (blk - 256)));
    }
    return res;
  },
  firDrift(taps, sig, acc64, cps) {
    void acc64; // the TS kernel always accumulates in float64
    const p = sig.length / 2;
    const fir = new FirStream(taps, 8);
    const out = new Float32Array((2 * p) / 8 + 8);
    const res: Float32Array[] = [];
    let done = 0;
    for (const t of cps) {
      let no = 0;
      while (done < t) { no = fir.process(sig, p, out); done++; }
      res.push(out.slice(2 * (no - 64), 2 * no));
    }
    return res;
  },
};

// ---- Rust WASM, raw exports ----
export interface RawExports {
  memory: WebAssembly.Memory;
  [k: string]: any; // eslint-disable-line @typescript-eslint/no-explicit-any
}
export async function instantiateRaw(bytes: BufferSource): Promise<RawExports> {
  const { instance } = await WebAssembly.instantiate(bytes, {});
  return instance.exports as RawExports;
}
export function makeWasmImpl(id: string, ex: RawExports): Impl & { ex: RawExports } {
  const put = (a: ArrayBufferView) => {
    const p = ex.rf_alloc(a.byteLength) as number;
    new Uint8Array(ex.memory.buffer, p, a.byteLength).set(new Uint8Array(a.buffer, a.byteOffset, a.byteLength));
    return p;
  };
  return {
    id,
    ex,
    pipeline(sc, rate, block) {
      const h = ex.rf_pipe_new(sc.signed ? 1 : 0, block, sc.chans, decimFor(rate), sc.full ? 1 : 0, 0) as number;
      const inPtr = ex.rf_alloc(2 * block) as number;
      let view8 = new Uint8Array(ex.memory.buffer, inPtr, 2 * block);
      return {
        process(slot) {
          if (view8.buffer !== ex.memory.buffer) view8 = new Uint8Array(ex.memory.buffer, inPtr, 2 * block);
          view8.set(slot);
          return ex.rf_pipe_process(h, inPtr, 2 * block) as number;
        },
      };
    },
    kernel(name, n, fx) {
      const sigP = put(fx.f32.subarray(0, 2 * n));
      const outP = ex.rf_alloc(8 * n) as number;
      switch (name) {
        case 'iq_u8': { const s = put(fx.u8.subarray(0, 2 * n)); return () => ex.rf_iq_u8(s, outP, 2 * n); }
        case 'iq_i8': { const s = put(fx.i8.subarray(0, 2 * n)); return () => ex.rf_iq_i8(s, outP, 2 * n); }
        case 'nco_recurrence': { const h = ex.rf_nco_new(0.0731); return () => ex.rf_nco_mix(h, sigP, n, outP); }
        case 'nco_exact': { const h = ex.rf_nco_new(0.0731); return () => ex.rf_nco_mix_exact(h, sigP, n, outP); }
        case 'fir63': { const t = put(designLowpass(63, 0.2)); const h = ex.rf_fir_new(t, 63, 1, 1); return () => ex.rf_fir_process(h, sigP, n, outP, n); }
        case 'fir63_f32acc': { const t = put(designLowpass(63, 0.2)); const h = ex.rf_fir_new(t, 63, 1, 0); return () => ex.rf_fir_process(h, sigP, n, outP, n); }
        case 'decim_m8': { const t = put(designLowpass(128, 0.5 / 8)); const h = ex.rf_fir_new(t, 128, 8, 1); return () => ex.rf_fir_process(h, sigP, n, outP, n); }
        case 'decim_m8_f32acc': { const t = put(designLowpass(128, 0.5 / 8)); const h = ex.rf_fir_new(t, 128, 8, 0); return () => ex.rf_fir_process(h, sigP, n, outP, n); }
        case 'fft4096_f32': { const h = ex.rf_fft32_new(4096); const w = ex.rf_alloc(8192 * 4) as number; return () => { for (let b = 0; b + 4096 <= n; b += 4096) { new Float32Array(ex.memory.buffer, w, 8192).set(new Float32Array(ex.memory.buffer, sigP + 8 * b, 8192)); ex.rf_fft32(h, w, 4096); } }; }
        case 'fft4096_f64': { const h = ex.rf_fft64_new(4096); const w = ex.rf_alloc(8192 * 8) as number; return () => { for (let b = 0; b + 4096 <= n; b += 4096) { const d = new Float64Array(ex.memory.buffer, w, 8192); const s = new Float32Array(ex.memory.buffer, sigP + 8 * b, 8192); for (let i = 0; i < 8192; i++) d[i] = s[i] as number; ex.rf_fft64(h, w, 4096); } }; }
        case 'spectrum4096': { const h = ex.rf_spec_new(4096, 0, 0); const db = ex.rf_alloc(4096 * 8) as number; return () => { ex.rf_spec_acc(h, sigP, n); ex.rf_spec_db(h, db, 4096); }; }
        case 'spectrum4096_f64': { const h = ex.rf_spec_new(4096, 0, 1); const db = ex.rf_alloc(4096 * 8) as number; return () => { ex.rf_spec_acc(h, sigP, n); ex.rf_spec_db(h, db, 4096); }; }
      }
      return null;
    },
    spectra(x, n, window, f64path) {
      const frames = x.length / (2 * n);
      const h = ex.rf_spec_new(n, window, f64path ? 1 : 0) as number;
      const inP = ex.rf_alloc(8 * n) as number;
      const outP = ex.rf_alloc(8 * n) as number;
      const out = new Float64Array(frames * n);
      for (let f = 0; f < frames; f++) {
        new Float32Array(ex.memory.buffer, inP, 2 * n).set(x.subarray(f * 2 * n, (f + 1) * 2 * n));
        ex.rf_spec_acc(h, inP, n);
        ex.rf_spec_lin(h, outP, n);
        out.set(new Float64Array(ex.memory.buffer, outP, n), f * n);
      }
      return out;
    },
    ncoDrift(mode, cps) {
      const blk = 1_000_000;
      const srcP = ex.rf_alloc(8 * blk) as number;
      const dstP = ex.rf_alloc(8 * blk) as number;
      const s = new Float32Array(ex.memory.buffer, srcP, 2 * blk);
      for (let i = 0; i < blk; i++) s[2 * i] = 1;
      const h = ex.rf_nco_new(0.0731) as number;
      const res: Float32Array[] = [];
      let done = 0;
      for (const t of cps) {
        while (done < t) { if (mode === 'exact') ex.rf_nco_mix_exact(h, srcP, blk, dstP); else ex.rf_nco_mix(h, srcP, blk, dstP); done++; }
        res.push(new Float32Array(ex.memory.buffer, dstP + 8 * (blk - 256), 512).slice());
      }
      return res;
    },
    firDrift(taps, sig, acc64, cps) {
      const p = sig.length / 2;
      const sigP = put(sig);
      const tP = put(taps);
      const outCap = p / 8 + 8;
      const outP = ex.rf_alloc(8 * outCap) as number;
      const h = ex.rf_fir_new(tP, taps.length, 8, acc64 ? 1 : 0) as number;
      const res: Float32Array[] = [];
      let done = 0;
      for (const t of cps) {
        let no = 0;
        while (done < t) { no = ex.rf_fir_process(h, sigP, p, outP, outCap) as number; done++; }
        res.push(new Float32Array(ex.memory.buffer, outP + 8 * (no - 64), 128).slice());
      }
      return res;
    },
  };
}
