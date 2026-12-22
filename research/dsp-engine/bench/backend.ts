// Backend registry. The harness runs every registered backend that reports itself available on identical inputs.
// Part 2 adds wasm-rust, wasm-rust-simd and native-rust here; today only the TypeScript backend is real.
import { designLowpass, makeSignal, quantizeI8, quantizeU8 } from './fixture.ts';
import { Fft, FirStream, iqI8ToF32, iqU8ToF32, Nco, PowerSpectrum } from './kernels.ts';

export type KernelId =
  | 'iq_u8'
  | 'iq_i8'
  | 'nco_recurrence'
  | 'nco_exact'
  | 'fir63'
  | 'decim_m8'
  | 'fft4096_f32'
  | 'fft4096_f64'
  | 'spectrum4096';
export const KERNELS: KernelId[] = ['iq_u8', 'iq_i8', 'nco_recurrence', 'nco_exact', 'fir63', 'decim_m8', 'fft4096_f32', 'fft4096_f64', 'spectrum4096'];

export interface Runner {
  /** Processes one block of `blockComplex` complex samples (or the byte equivalent). Must not allocate. */
  run(): void;
}
export interface Backend {
  id: string;
  label: string;
  available(): boolean;
  /** Returns null when the backend does not implement the kernel. */
  make(kernel: KernelId, blockComplex: number): Runner | null;
}

const sigCache = new Map<number, Float32Array>();
export function blockSignal(nComplex: number): Float32Array {
  let s = sigCache.get(nComplex);
  if (!s) {
    s = makeSignal(nComplex, 20261214);
    sigCache.set(nComplex, s);
  }
  return s;
}

export const tsBackend: Backend = {
  id: 'ts',
  label: 'Optimized TypeScript (Float32Array/Float64Array, V8)',
  available: () => true,
  make(kernel, n) {
    const sig = blockSignal(n);
    const out = new Float32Array(2 * n);
    switch (kernel) {
      case 'iq_u8': {
        const src = quantizeU8(sig);
        return { run: () => iqU8ToF32(src, out) };
      }
      case 'iq_i8': {
        const src = quantizeI8(sig);
        return { run: () => iqI8ToF32(src, out) };
      }
      case 'nco_recurrence': {
        const nco = new Nco(0.0731);
        return { run: () => nco.mixRecurrence(sig, n, out) };
      }
      case 'nco_exact': {
        const nco = new Nco(0.0731);
        return { run: () => nco.mixExact(sig, n, out) };
      }
      case 'fir63': {
        const f = new FirStream(designLowpass(63, 0.2));
        return { run: () => void f.process(sig, n, out) };
      }
      case 'decim_m8': {
        const f = new FirStream(designLowpass(128, 0.5 / 8), 8);
        return { run: () => void f.process(sig, n, out) };
      }
      case 'fft4096_f32': {
        const fft = new Fft(4096, true);
        const w = new Float32Array(2 * 4096);
        return {
          run: () => {
            for (let b = 0; b + 4096 <= n; b += 4096) {
              w.set(sig.subarray(2 * b, 2 * (b + 4096)));
              fft.forward(w);
            }
          },
        };
      }
      case 'fft4096_f64': {
        const fft = new Fft(4096, false);
        const w = new Float64Array(2 * 4096);
        return {
          run: () => {
            for (let b = 0; b + 4096 <= n; b += 4096) {
              for (let i = 0; i < 2 * 4096; i++) w[i] = sig[2 * b + i] as number;
              fft.forward(w);
            }
          },
        };
      }
      case 'spectrum4096': {
        const ps = new PowerSpectrum(4096);
        const db = new Float64Array(4096);
        return {
          run: () => {
            ps.accumulate(sig, n);
            ps.finishDb(db);
          },
        };
      }
    }
  },
};

/** Placeholders so the report columns exist before part 2. Each returns null until the Rust build is wired in. */
const stub = (id: string, label: string): Backend => ({ id, label, available: () => false, make: () => null });
export const BACKENDS: Backend[] = [
  tsBackend,
  stub('wasm-rust', 'Rust to WASM (scalar), wasm-bindgen or raw exports'), // TODO part 2
  stub('wasm-rust-simd', 'Rust to WASM with simd128'), // TODO part 2
  stub('native-rust', 'Native Rust (napi-rs addon or standalone binary on the same fixtures)'), // TODO part 2
];
