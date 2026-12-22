import type { EndReport, IqFormat, StreamEvent } from '@rftk/dsp-types';
import type { WasmPipelineConfig, WasmSpectrum } from './runtime.js';
import type { WireCounters, WireSegment } from './wire.js';

/**
 * TypeScript port of crates/rftk-dsp/src/conformance.rs: the same checks with the same (case, plan, name) triples, driven by
 * the same fixture, but every kernel call goes through the WASM module. Expected values come only from the fixture.
 */
export interface ConformancePipeline {
  process(wire: Uint8Array, startSample: bigint): unknown;
  /** Frame plus the stream events before it; the discontinuity matrix needs this on every backend. */
  push(wire: Uint8Array, startSample: bigint, events?: readonly StreamEvent[]): unknown;
  setCenterFrequencyHz(hz: number | null): void;
  segments(): WireSegment[];
  counters(): WireCounters;
  endReport(): EndReport | null;
  drain(): WasmSpectrum[];
  decimated(): Float32Array;
  readonly ncoPhaseCycles: number;
  dispose(): void;
}
/** What the runner needs from a backend; the WASM backend and the native addon adapter both satisfy it. */
export interface ConformanceBackend {
  readonly variant: string;
  readonly simd: boolean;
  readonly buildInfo: string;
  readonly sha256: string;
  readonly capabilities: { readonly abi: number };
  readonly targetLabel?: string;
  convert(format: IqFormat, wire: Uint8Array): Float32Array;
  createPipeline(cfg: WasmPipelineConfig): ConformancePipeline;
}
export interface Check {
  case: string;
  plan: string;
  name: string;
  pass: boolean;
  detail: string;
}
export interface ConformanceResult {
  backend: string;
  abi: number;
  fft: string;
  target: string;
  buildInfo: string;
  wasmSha256: string;
  total: number;
  passed: number;
  failed: number;
  checks: Check[];
}

export const checkId = (c: Pick<Check, 'case' | 'plan' | 'name'>): string => `${c.case}|${c.plan}|${c.name}`;

const hex = (s: string): Uint8Array => {
  const out = new Uint8Array(s.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = Number.parseInt(s.slice(2 * i, 2 * i + 2), 16);
  return out;
};
const f64s = (b: Uint8Array): Float64Array => new Float64Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength));
const BPS: Record<string, number> = { cf32: 8, cs16: 4, cs8: 2, cu8: 2 };

// biome-ignore lint/suspicious/noExplicitAny: the fixture is an external untyped JSON document read by property path
type Json = any; // the fixture is an external untyped document

interface Run {
  decimated: Float32Array;
  dbfs: Float32Array;
  frames: number;
  framesAveraged: number;
  first: bigint;
  last: bigint;
  phase: number;
}

function runPlan(be: ConformanceBackend, c: Json, fx: Json, bytes: Uint8Array, start: bigint, plan: number[]): Run {
  const P = fx.params;
  const p = be.createPipeline({
    format: c.format as IqFormat,
    sampleRateHz: P.sampleRateHz,
    mixHz: c.mixHz,
    taps: P.taps,
    decimation: P.decimation,
    fftSize: P.fftSize,
    window: c.window,
    averages: P.averages,
    captureDecimated: true,
    maxFrameBytes: Math.max(bytes.length, 16),
  });
  try {
    const bps = BPS[c.format as string]!;
    let off = 0;
    let s = start;
    for (const n of plan) {
      p.process(bytes.subarray(off, off + n * bps), s);
      off += n * bps;
      s += BigInt(n);
    }
    const phase = p.ncoPhaseCycles;
    const decimated = p.decimated();
    const outs = p.drain();
    const o = outs[0];
    if (!o) return { decimated, dbfs: new Float32Array(0), frames: 0, framesAveraged: 0, first: 0n, last: 0n, phase };
    return {
      decimated,
      dbfs: o.dbfs,
      frames: outs.length,
      framesAveraged: o.framesAveraged,
      first: o.firstSample,
      last: o.lastSample,
      phase,
    };
  } finally {
    p.dispose();
  }
}

export function runConformance(be: ConformanceBackend, fx: Json): ConformanceResult {
  const checks: Check[] = [];
  const add = (c: string, plan: string, name: string, pass: boolean, detail: string) => checks.push({ case: c, plan, name, pass, detail });
  const tol = fx.tolerances;

  for (const [section, name] of [
    ['formats', 'rails/zero/clipping decode exactly'],
    ['allCodes', 'sweep decodes exactly'],
  ] as const) {
    for (const [fmt, t] of Object.entries<Json>(fx[section])) {
      const got = be.convert(fmt as IqFormat, hex(t.codesHex));
      const exp: number[] = t.decodedF64;
      let bad = 0;
      for (let i = 0; i < exp.length; i++) if (got[i] !== Math.fround(exp[i]!)) bad++;
      if (got.length !== exp.length) bad += 1;
      add(section, fmt, name, bad === 0, `${bad} of ${exp.length} differ`);
    }
  }

  const plans: [string, number[]][] = ['single', 'irregular', 'small'].map((k) => [k, fx.chunkPlans[k] as number[]]);
  for (const c of fx.cases as Json[]) {
    const id: string = c.id;
    const bytes = hex(c.inputHex);
    const start = BigInt(c.startSample);
    const e = c.expect;
    const expDec = f64s(hex(e.decimatedF64Hex));
    const expDb: number[] = e.dbfs;
    let first: Run | null = null;
    for (const [pname, plan] of plans) {
      const r = runPlan(be, c, fx, bytes, start, plan);
      add(id, pname, 'one spectrum frame', r.frames === 1, String(r.frames));
      add(id, pname, 'decimated count', r.decimated.length === expDec.length, `${r.decimated.length / 2} vs ${expDec.length / 2}`);
      let maxd = 0;
      for (let i = 0; i < Math.min(r.decimated.length, expDec.length); i++) maxd = Math.max(maxd, Math.abs(r.decimated[i]! - expDec[i]!));
      add(
        id,
        pname,
        'decimated IQ vs numpy (sign, phase, decimation phase)',
        maxd <= tol.decimatedAbs,
        `max abs diff ${maxd.toExponential(3)}`,
      );
      add(id, pname, 'framesAveraged', r.framesAveraged === e.framesAveraged, String(r.framesAveraged));
      add(
        id,
        pname,
        'first/last input sample (bigint range)',
        r.first === BigInt(e.firstSample) && r.last === BigInt(e.lastSample),
        `${r.first}..${r.last} vs ${e.firstSample}..${e.lastSample}`,
      );
      let pk = 0;
      r.dbfs.forEach((v, i) => {
        if (v > r.dbfs[pk]!) pk = i;
      });
      add(id, pname, 'peak bin', pk === e.peakBin, `${pk} vs ${e.peakBin}`);
      add(id, pname, 'peak level', Math.abs(r.dbfs[pk]! - e.peakDbfs) <= tol.dbfsAbs, `${r.dbfs[pk]} vs ${e.peakDbfs}`);
      let worst = 0;
      let viol = 0;
      const n = Math.min(r.dbfs.length, expDb.length);
      for (let i = 0; i < n; i++) {
        const a = r.dbfs[i]!;
        const b = expDb[i]!;
        if (b > tol.dbfsCompareAbove) {
          worst = Math.max(worst, Math.abs(a - b));
          if (Math.abs(a - b) > tol.dbfsAbs) viol++;
        } else if (a > tol.dbfsBelowCeiling) viol++;
      }
      if (r.dbfs.length !== expDb.length) viol++;
      add(
        id,
        pname,
        'spectrum vs numpy (all bins, floor ceiling)',
        viol === 0,
        `${viol} violations, worst compared diff ${worst.toFixed(4)} dB`,
      );
      add(id, pname, 'nco phase', Math.abs(r.phase - e.finalNcoPhaseCycles) <= tol.ncoPhaseAbs, `${r.phase} vs ${e.finalNcoPhaseCycles}`);
      if (e.analytic) {
        add(id, pname, 'analytic bin', pk === e.analytic.bin, `${pk} vs ${e.analytic.bin}`);
        if (e.analytic.dbfs !== undefined)
          add(
            id,
            pname,
            'analytic level',
            Math.abs(r.dbfs[pk]! - e.analytic.dbfs) <= tol.analyticAbsDb,
            `${r.dbfs[pk]} vs ${e.analytic.dbfs}`,
          );
      }
      if (!first) first = r;
      else {
        const sameIq = first.decimated.length === r.decimated.length && first.decimated.every((v, i) => Object.is(v, r.decimated[i]));
        const sameDb = first.dbfs.length === r.dbfs.length && first.dbfs.every((v, i) => Object.is(v, r.dbfs[i]));
        add(id, pname, 'chunk invariance: decimated IQ bit-identical to single block', sameIq, '');
        add(id, pname, 'chunk invariance: spectrum bit-identical', sameDb && first.first === r.first && first.last === r.last, '');
        add(id, pname, 'chunk invariance: NCO phase bit-identical', Object.is(first.phase, r.phase), `${first.phase} vs ${r.phase}`);
      }
    }
  }
  const failed = checks.filter((c) => !c.pass).length;
  return {
    backend: be.variant,
    abi: be.capabilities.abi,
    fft: 'rustfft 6.4.1 (provisional)',
    target: be.targetLabel ?? `wasm32 simd128=${be.simd ? 1 : 0}`,
    buildInfo: be.buildInfo,
    wasmSha256: be.sha256,
    total: checks.length,
    passed: checks.length - failed,
    failed,
    checks,
  };
}

export interface Comparison {
  passed: number;
  failed: number;
  missing: number;
  extra: number;
  total: number;
  missingIds: string[];
}
/** Counts against the native reference result: `total` is the reference's check count, `missing` are reference IDs this run lacks. */
export function compareToReference(
  result: { checks: Pick<Check, 'case' | 'plan' | 'name' | 'pass'>[] },
  reference: { checks: Pick<Check, 'case' | 'plan' | 'name'>[] },
): Comparison {
  const have = new Map(result.checks.map((c) => [checkId(c), c.pass]));
  const refIds = reference.checks.map(checkId);
  const missingIds = refIds.filter((i) => !have.has(i));
  const refSet = new Set(refIds);
  let passed = 0;
  let failed = 0;
  for (const i of refIds) if (have.has(i)) have.get(i) ? passed++ : failed++;
  return {
    passed,
    failed,
    missing: missingIds.length,
    extra: [...have.keys()].filter((i) => !refSet.has(i)).length,
    total: refIds.length,
    missingIds,
  };
}
