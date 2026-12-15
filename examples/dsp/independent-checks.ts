/**
 * Property checks that do not depend on any stored expectation or on another backend: each expected value is computed here from
 * the input with plain float64 arithmetic (Parseval, the taps themselves, a direct DFT of the taps, the sign convention of a
 * complex exponential). They run through the production Pipeline on one backend at a time.
 */
import type { GraphSpec, IqFormat, WindowName } from '@rftk/dsp-types';
import { Pipeline } from '../../packages/dsp/src/index.js';

type Backend = 'ts' | 'wasm' | 'wasm-simd' | 'native';
export interface Check {
  name: string;
  pass: boolean;
  detail: string;
}

const FS = 48000;
const graph = (taps: number[], decimation: number, size: number, window: WindowName, mixHz = 0): GraphSpec => ({
  schema: 'rftk-dsp-graph/1',
  blocks: [
    { id: 'cv', kind: 'convert' },
    { id: 'mix', kind: 'nco-mix', freqHz: mixHz, phaseRad: 0 },
    { id: 'lp', kind: 'fir', taps, decimation, precision: 'high' },
    { id: 'sp', kind: 'spectrum', size, window, averaging: { mode: 'linear', frames: 1 }, detector: 'power-average' },
  ],
  edges: [
    { from: 'cv.out', to: 'mix.in' },
    { from: 'mix.out', to: 'lp.in' },
    { from: 'lp.out', to: 'sp.in' },
  ],
  outputs: ['sp'],
});
const info = (format: IqFormat) => ({ format, sampleRateHz: FS, centerFrequencyHz: null });

function tone(n: number, cycles: number, amp: number, sign: 1 | -1): Float32Array {
  const x = new Float32Array(2 * n);
  for (let i = 0; i < n; i++) {
    const ph = (2 * Math.PI * ((cycles * i) % n)) / n;
    x[2 * i] = amp * Math.cos(ph);
    x[2 * i + 1] = sign * amp * Math.sin(ph);
  }
  return x;
}
const lin = (db: Float32Array) => Array.from(db, (v) => 10 ** (v / 10));
const run = (backend: Backend, spec: GraphSpec, data: Float32Array, captured = false) => {
  const p = new Pipeline(spec, info('cf32'), { backend, captureDecimated: captured });
  try {
    const out = p.push({ data, count: data.length / 2, startSample: 0n });
    return { out, dec: captured ? Float32Array.from(p.decimated) : new Float32Array(0) };
  } finally {
    p.dispose();
  }
};

export function independentChecks(backend: Backend): Check[] {
  const checks: Check[] = [];
  const add = (name: string, pass: boolean, detail: string) => checks.push({ name, pass, detail });
  const N = 4096;

  // 1. Energy conservation under the declared normalisation (rect window, no decimation, unit FIR): the bins sum to the mean |x|^2.
  {
    const x = new Float32Array(2 * N);
    let seed = 12345;
    for (let i = 0; i < x.length; i++) {
      seed = (seed * 1103515245 + 12345) & 0x7fffffff;
      x[i] = (seed / 0x7fffffff - 0.5) * 0.6;
    }
    let mean = 0;
    for (let i = 0; i < N; i++) mean += x[2 * i]! ** 2 + x[2 * i + 1]! ** 2;
    mean /= N;
    const sum = lin(run(backend, graph([1], 1, N, 'rect'), x).out[0]!.dbfs).reduce((a, b) => a + b, 0);
    const rel = Math.abs(sum - mean) / mean;
    add(
      'energy conservation: sum of rect-window bin powers equals the mean |x|^2 (Parseval)',
      rel < 1e-5,
      `sum ${sum}, mean ${mean}, relative error ${rel.toExponential(2)}`,
    );
  }

  // 2. Impulse response: a unit impulse through an FIR with decimation 1 returns the taps.
  {
    const taps = [0.05, 0.1, 0.2, 0.3, 0.2, 0.1, 0.05];
    const x = new Float32Array(2 * N);
    x[0] = 1;
    const r = run(backend, graph(taps, 1, N, 'rect'), x, true);
    let worst = 0;
    for (let k = 0; k < taps.length; k++) {
      worst = Math.max(worst, Math.abs(r.dec[2 * k]! - taps[k]!), Math.abs(r.dec[2 * k + 1]!));
    }
    for (let k = taps.length; k < taps.length + 8; k++) worst = Math.max(worst, Math.abs(r.dec[2 * k]!), Math.abs(r.dec[2 * k + 1]!));
    add('impulse response equals the taps and is zero after them', worst < 1e-6, `worst deviation ${worst.toExponential(2)}`);
  }

  // 3. Passband and stopband power against the direct DFT of the taps (independent of any FIR implementation).
  {
    const taps = Array.from({ length: 31 }, (_, k) => {
      const m = k - 15;
      const h = m === 0 ? 0.5 : Math.sin(Math.PI * 0.5 * m) / (Math.PI * m);
      return h * (0.54 + 0.46 * Math.cos((Math.PI * m) / 16));
    });
    const gain = (cycles: number) => {
      const w = (2 * Math.PI * cycles) / 1024;
      let re = 0;
      let im = 0;
      taps.forEach((h, k) => {
        re += h * Math.cos(w * k);
        im -= h * Math.sin(w * k);
      });
      return Math.hypot(re, im);
    };
    for (const [label, cyc] of [
      ['passband', 40],
      ['stopband', 350],
    ] as const) {
      // A tone with exactly `cyc` cycles per 1024 samples; the line is measured on 1024 steady-state outputs (after the
      // 30-sample startup transient) by a direct DFT at that bin, so no spectrum window or leakage is involved.
      const n = 1024;
      const total = n + 64;
      const x = new Float32Array(2 * total);
      for (let i = 0; i < total; i++) {
        const ph = (2 * Math.PI * ((cyc * i) % n)) / n;
        x[2 * i] = 0.5 * Math.cos(ph);
        x[2 * i + 1] = 0.5 * Math.sin(ph);
      }
      const { dec } = run(backend, graph(taps, 1, 64, 'rect'), x, true);
      let re = 0;
      let im = 0;
      for (let i = 64; i < total; i++) {
        const ph = (-2 * Math.PI * ((cyc * i) % n)) / n;
        const yr = dec[2 * i]!;
        const yi = dec[2 * i + 1]!;
        re += yr * Math.cos(ph) - yi * Math.sin(ph);
        im += yr * Math.sin(ph) + yi * Math.cos(ph);
      }
      const amp = Math.hypot(re, im) / n;
      const want = 0.5 * gain(cyc);
      const dB = 20 * Math.log10(amp / want);
      add(
        `${label} power: tone on bin ${cyc} is scaled by |H| from the direct DFT of the taps`,
        Math.abs(dB) < (label === 'passband' ? 0.01 : 1),
        `measured ${(20 * Math.log10(amp)).toFixed(3)} dBFS, expected ${(20 * Math.log10(want)).toFixed(3)} dBFS (difference ${dB.toFixed(4)} dB)`,
      );
    }
  }

  // 4. IQ orientation: exp(+j w n) shows at +f, exp(-j w n) at -f. Swapping I and Q would swap them.
  for (const sign of [1, -1] as const) {
    const cyc = 100;
    const r = run(backend, graph([1], 1, N, 'rect'), tone(N, cyc, 0.5, sign)).out[0]!;
    const p = lin(r.dbfs);
    const bin = sign === 1 ? cyc : N - cyc;
    let arg = 0;
    for (let k = 0; k < N; k++) if (p[k]! > p[arg]!) arg = k;
    add(
      `IQ orientation: ${sign === 1 ? 'positive' : 'negative'} frequency tone lands on bin ${bin}`,
      arg === bin && Math.abs(10 * Math.log10(p[bin]!) - 10 * Math.log10(0.25)) < 0.01,
      `peak at ${arg}, level ${(10 * Math.log10(p[arg]!)).toFixed(3)} dBFS (want ${(10 * Math.log10(0.25)).toFixed(3)})`,
    );
  }

  // 5. The TS backend rejects non-power-of-two FFT sizes explicitly (other backends take any size).
  if (backend === 'ts') {
    for (const size of [1000, 3, 4095, 6144]) {
      let code = '';
      try {
        new Pipeline(graph([1], 1, size, 'rect'), info('cf32'), { backend: 'ts' }).dispose();
        code = 'accepted';
      } catch (e) {
        code = (e as { code?: string }).code ?? 'error';
      }
      add(`ts rejects FFT size ${size} with UnsupportedOperation`, code === 'UnsupportedOperation', `got ${code}`);
    }
  }
  return checks;
}
