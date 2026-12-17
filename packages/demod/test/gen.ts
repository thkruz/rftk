/** Seeded signal generator. Matches reference/make_fixtures.py sample for sample (to double rounding). */

export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export type Component =
  | { type: 'fm'; offsetHz: number; devHz: number; toneHz: number; amp: number }
  | { type: 'am'; offsetHz: number; depth: number; toneHz: number; amp: number }
  | { type: 'cx'; freqHz: number; amp: number };

export interface NoiseSpec {
  seed: number;
  snrDb: number;
  refAmp: number;
  bandwidthHz: number;
}

export interface SignalSpec {
  components: Component[];
  noise?: NoiseSpec;
}

/** Interleaved I,Q Float32 of the spec at fs for the given duration. */
export function makeSignal(spec: SignalSpec, fs: number, seconds: number): Float32Array {
  const n = Math.round(fs * seconds);
  const re = new Float64Array(n);
  const im = new Float64Array(n);
  const tau = 2 * Math.PI;
  for (const c of spec.components) {
    for (let k = 0; k < n; k++) {
      const t = k / fs;
      if (c.type === 'fm') {
        const ph = tau * c.offsetHz * t + (c.devHz / c.toneHz) * Math.sin(tau * c.toneHz * t);
        re[k] = re[k]! + c.amp * Math.cos(ph);
        im[k] = im[k]! + c.amp * Math.sin(ph);
      } else if (c.type === 'am') {
        const env = c.amp * (1 + c.depth * Math.cos(tau * c.toneHz * t));
        re[k] = re[k]! + env * Math.cos(tau * c.offsetHz * t);
        im[k] = im[k]! + env * Math.sin(tau * c.offsetHz * t);
      } else {
        re[k] = re[k]! + c.amp * Math.cos(tau * c.freqHz * t);
        im[k] = im[k]! + c.amp * Math.sin(tau * c.freqHz * t);
      }
    }
  }
  if (spec.noise) {
    const nz = spec.noise;
    const power = ((nz.refAmp * nz.refAmp) / 10 ** (nz.snrDb / 10)) * (fs / nz.bandwidthHz);
    const sigma = Math.sqrt(power / 2);
    const rng = mulberry32(nz.seed);
    for (let k = 0; k < n; k++) {
      const u1 = rng();
      const u2 = rng();
      const r = Math.sqrt(-2 * Math.log(1 - u1));
      re[k] = re[k]! + sigma * r * Math.cos(tau * u2);
      im[k] = im[k]! + sigma * r * Math.sin(tau * u2);
    }
  }
  const out = new Float32Array(2 * n);
  for (let k = 0; k < n; k++) {
    out[2 * k] = re[k]!;
    out[2 * k + 1] = im[k]!;
  }
  return out;
}

/** Process in one call (or in the given chunk sizes, cycled) and return all audio. */
export function runAll(rx: { process(iq: Float32Array): Float32Array }, iq: Float32Array, chunks?: number[]): Float32Array {
  if (!chunks) return Float32Array.from(rx.process(iq));
  const parts: Float32Array[] = [];
  let pos = 0;
  let ci = 0;
  while (pos < iq.length) {
    const len = Math.min(chunks[ci++ % chunks.length]! * 2, iq.length - pos);
    parts.push(Float32Array.from(rx.process(iq.subarray(pos, pos + len))));
    pos += len;
  }
  const total = parts.reduce((s, p) => s + p.length, 0);
  const out = new Float32Array(total);
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}
