// JS/WASM boundary overhead. Measures what can be measured without a Rust build: copy cost into and out of
// WebAssembly.Memory, view creation, view detachment on grow, and TS kernels over wasm-memory-backed views.
// Part 2 adds the call-overhead case through the real exports (see WasmBoundaryHooks).
import { performance } from 'node:perf_hooks';
import { iqU8ToF32, Nco } from './kernels.ts';
import { blockSignal } from './backend.ts';
import { pct } from './measure.ts';

/** Hooks the Rust/WASM build must implement for part 2. All offsets are byte offsets into `memory`. */
export interface WasmBoundaryHooks {
  memory: WebAssembly.Memory;
  /** Allocates n bytes inside wasm memory (aligned to 16) and returns the offset. */
  alloc(bytes: number): number;
  free(ptr: number, bytes: number): void;
  /** Empty call, for pure call overhead. */
  noop(): void;
  /** Same kernels as the TS backend, operating in place on wasm memory. */
  iqU8ToF32(srcPtr: number, dstPtr: number, nBytes: number): void;
  ncoMix(srcPtr: number, dstPtr: number, nComplex: number, freqCyclesPerSample: number, statePtr: number): void;
}
export const wasmHooks: WasmBoundaryHooks | null = null; // TODO part 2: instantiate the Rust module here

export interface BoundaryResult {
  blockComplex: number;
  bytesPerBlockF32: number;
  copyInMs: number; // Float32Array.set(src) into wasm memory
  copyOutMs: number; // dst.set(wasm view)
  copyRoundTripMs: number;
  copyGBps: number;
  viewCreateUs: number; // new Float32Array(memory.buffer, off, len)
  growDetachesOldView: boolean;
  ncoOnJsBufferMsps: number;
  ncoOnWasmMemoryViewMsps: number;
  u8ToF32OnWasmViewMsps: number;
  callOverheadNs: number | null;
  wasmKernelNote: string;
}

function timeIt(fn: () => void, reps: number): number {
  for (let i = 0; i < 3; i++) fn();
  const t: number[] = [];
  for (let i = 0; i < reps; i++) {
    const a = performance.now();
    fn();
    t.push(performance.now() - a);
  }
  const s = Float64Array.from(t).sort();
  return pct(s, 0.5);
}

export function boundaryTest(blockComplex: number): BoundaryResult {
  const nf = 2 * blockComplex;
  const bytes = nf * 4;
  const pages = Math.ceil((bytes * 3 + 65536) / 65536);
  const mem = new WebAssembly.Memory({ initial: pages, maximum: pages + 16 });
  const src = blockSignal(blockComplex);
  const inView = new Float32Array(mem.buffer, 0, nf);
  const outView = new Float32Array(mem.buffer, bytes, nf);
  const dst = new Float32Array(nf);
  const copyIn = timeIt(() => inView.set(src), 30);
  const copyOut = timeIt(() => dst.set(outView), 30);
  const create = (() => {
    const reps = 100000;
    let sink = 0;
    const a = performance.now();
    for (let i = 0; i < reps; i++) sink += new Float32Array(mem.buffer, 0, nf).length;
    const dt = performance.now() - a;
    if (sink < 0) console.log(sink);
    return (dt / reps) * 1000;
  })();
  const probe = new WebAssembly.Memory({ initial: 1, maximum: 4 });
  const pv = new Uint8Array(probe.buffer);
  probe.grow(1);
  const detaches = pv.length === 0;

  const nco = new Nco(0.0731);
  const jsOut = new Float32Array(nf);
  const tJs = timeIt(() => nco.mixRecurrence(src, blockComplex, jsOut), 20);
  inView.set(src);
  const tWasm = timeIt(() => nco.mixRecurrence(inView, blockComplex, outView), 20);
  const u8 = new Uint8Array(mem.buffer, 2 * bytes, nf);
  for (let i = 0; i < nf; i++) u8[i] = i & 255;
  const tU8 = timeIt(() => iqU8ToF32(u8, outView), 20);

  let callNs: number | null = null;
  if (wasmHooks) {
    const reps = 5_000_000;
    const a = performance.now();
    for (let i = 0; i < reps; i++) wasmHooks.noop();
    callNs = ((performance.now() - a) / reps) * 1e6;
  }
  return {
    blockComplex,
    bytesPerBlockF32: bytes,
    copyInMs: copyIn,
    copyOutMs: copyOut,
    copyRoundTripMs: copyIn + copyOut,
    copyGBps: (2 * bytes) / ((copyIn + copyOut) / 1000) / 1e9,
    viewCreateUs: create,
    growDetachesOldView: detaches,
    ncoOnJsBufferMsps: blockComplex / (tJs / 1000) / 1e6,
    ncoOnWasmMemoryViewMsps: blockComplex / (tWasm / 1000) / 1e6,
    u8ToF32OnWasmViewMsps: blockComplex / (tU8 / 1000) / 1e6,
    callOverheadNs: callNs,
    wasmKernelNote: 'TBD part 2: run each kernel through (a) copy-in/copy-out, (b) in-place on shared memory views, (c) SharedArrayBuffer memory with a worker; compare with the TS rows.',
  };
}
