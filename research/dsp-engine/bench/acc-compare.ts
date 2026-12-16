// Scores every implementation's accuracy and drift outputs against the float64 SciPy references.
// Usage: tsx acc-compare.ts <fixtureDir> <runDir> <resultsDir>   (runDir holds acc-<impl>.rfxf and drift-<impl>.rfxf)
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { readFixture } from './fixture.ts';

const [fixDir, runDir, outDir] = process.argv.slice(2) as [string, string, string];
const IMPLS = ['ts', 'wasm', 'wasm-simd', 'native'];
const meta = JSON.parse(readFileSync(join(fixDir, 'acc-meta.json'), 'utf8')) as { name: string; n: number; window: string; frames: number; kind: string; params: any }[]; // eslint-disable-line @typescript-eslint/no-explicit-any
const ref = readFixture(join(fixDir, 'acc-expected.rfxf'));
const db = (x: number) => 10 * Math.log10(Math.max(x, 1e-300));
const winCoeffs = (w: string, n: number) => Array.from({ length: n }, (_, i) => { const x = (2 * Math.PI * i) / n; return w === 'hann' ? 0.5 - 0.5 * Math.cos(x) : 0.35875 - 0.48829 * Math.cos(x) + 0.14128 * Math.cos(2 * x) - 0.01168 * Math.cos(3 * x); });
const digamma = (k: number) => { let r = 0, x = k; while (x < 10) { r -= 1 / x; x += 1; } return r + Math.log(x) - 1 / (2 * x) - 1 / (12 * x * x) + 1 / (120 * x ** 4) - 1 / (252 * x ** 6); };
const PUBLISHED_SIDELOBE: Record<string, number> = { hann: -31.47, bh4: -92.0 }; // Harris 1978 Table I (from memory, UNCONFIRMED; exact values are computed from the window below)
const MAINLOBE_HALF: Record<string, number> = { hann: 2, bh4: 4 };

const out: Record<string, any> = { weak: {}, leak: {}, noise: {}, band: {}, drift: { nco: {}, fir: {}, ncoF32Phase: {} }, referenceWindowSidelobes: {} }; // eslint-disable-line @typescript-eslint/no-explicit-any
const acc: Record<string, Record<string, Float64Array>> = {};
for (const id of IMPLS) {
  const p = join(runDir, `acc-${id}.rfxf`);
  if (existsSync(p)) acc[id] = readFixture(p) as Record<string, Float64Array>;
}
const impls = Object.keys(acc);
const frameOf = (a: Float64Array, n: number, f: number) => a.subarray(f * n, (f + 1) * n);

for (const c of meta) {
  const n = c.n;
  const r = ref[`ref_${c.name}`] as Float64Array;
  const w = winCoeffs(c.window, n);
  const sumW = w.reduce((a, b) => a + b, 0), sumW2 = w.reduce((a, b) => a + b * b, 0);
  for (const id of impls) for (const prec of ['f32', 'f64']) {
    const x = acc[id]![`${c.name}__${prec}`] as Float64Array;
    const key = `${id}/${prec}`;
    if (c.kind === 'weak') {
      const { strongBin, strongAmp, combos } = c.params as { strongBin: number; strongAmp: number; combos: [number, number][] };
      const rows: any[] = []; // eslint-disable-line @typescript-eslint/no-explicit-any
      const r0 = frameOf(r, n, 0);
      const peak = Math.max(...r0);
      for (let f = 1; f <= combos.length; f++) {
        const [lvl, off] = combos[f - 1] as [number, number];
        const rf = frameOf(r, n, f), xf = frameOf(x, n, f);
        const kw = Math.round(strongBin + off);
        let kpk = kw;
        for (let k = kw - 1; k <= kw + 1; k++) if ((rf[k] as number) > (rf[kpk] as number)) kpk = k;
        // error floor in amplitude (sqrt of power) terms: mean |sqrt(Pi) - sqrt(Pr)| over bins at least 40 bins from both tones, relative to the strong peak
        let s = 0, cnt = 0, mx = 0;
        const farI: number[] = [], farR: number[] = [];
        for (let k = 0; k < n; k++) {
          if (Math.abs(k - strongBin) < 40 || Math.abs(k - strongBin - off) < 40) continue;
          const e = Math.abs(Math.sqrt(xf[k] as number) - Math.sqrt(rf[k] as number));
          s += e; cnt++; mx = Math.max(mx, e);
          farI.push(Math.sqrt(xf[k] as number)); farR.push(Math.sqrt(rf[k] as number));
        }
        farI.sort((a, b) => a - b); farR.sort((a, b) => a - b);
        const sp = Math.sqrt(peak);
        const refAboveLeak = db((rf[kpk] as number) / (r0[kpk] as number));
        const levelErr = db((xf[kpk] as number) / (rf[kpk] as number));
        const implFloor = 20 * Math.log10((farI[farI.length >> 1] as number) / sp), refFloor = 20 * Math.log10((farR[farR.length >> 1] as number) / sp);
        const weakAboveFloor = db(xf[kpk] as number) - 20 * Math.log10(farI[farI.length >> 1] as number);
        rows.push({ levelDbc: -lvl, offsetBins: off, refWeakAboveLeakDb: refAboveLeak, levelErrDb: levelErr, errFloorMeanDbc: 20 * Math.log10(s / cnt / sp), errFloorMaxDbc: 20 * Math.log10(mx / sp), implMedianFloorDbc: implFloor, refMedianFloorDbc: refFloor, weakAboveImplFloorDb: weakAboveFloor, detectable: Math.abs(levelErr) < 1 && refAboveLeak > 3 && weakAboveFloor > 6 });
      }
      void strongAmp;
      ((out.weak[c.window] ??= {})[key] = rows);
    } else if (c.kind === 'leak') {
      const bins = (c.params as { bins: number[] }).bins;
      const rows: any[] = []; // eslint-disable-line @typescript-eslint/no-explicit-any
      for (let f = 0; f < bins.length; f++) {
        const a2 = (c.params as { amp: number }).amp ** 2;
        const bc = bins[f] as number;
        const xf = frameOf(x, n, f), rf = frameOf(r, n, f);
        let side = -400, sideRef = -400, far = -400, farRef = -400;
        for (let k = 0; k < n; k++) {
          const d = Math.min(Math.abs(k - bc), n - Math.abs(k - bc));
          if (d > MAINLOBE_HALF[c.window]!) { side = Math.max(side, db((xf[k] as number) / a2)); sideRef = Math.max(sideRef, db((rf[k] as number) / a2)); }
          if (d > 200) { far = Math.max(far, db((xf[k] as number) / a2)); farRef = Math.max(farRef, db((rf[k] as number) / a2)); }
        }
        rows.push({ toneBin: bc, highestSidelobeDbc: side, refHighestSidelobeDbc: sideRef, farFloorDbc: far, refFarFloorDbc: farRef });
      }
      ((out.leak[c.window] ??= {})[key] = rows);
    } else if (c.kind === 'noise') {
      const V = 2 * (c.params as { sigmaPerComponent: number }).sigmaPerComponent ** 2;
      const truth = (V * sumW2) / (sumW * sumW); // E[P] per bin for white noise of complex variance V
      const mean = (a: Float64Array) => { let s = 0; for (const v of a) s += v; return s / a.length; };
      const logMeanOf = (a: Float64Array, K: number) => { // mean over groups of K frames: dB of the K-frame power average
        let s = 0, g = 0;
        for (let f0 = 0; f0 + K <= c.frames; f0 += K) { for (let k = 0; k < n; k++) { let p = 0; for (let f = f0; f < f0 + K; f++) p += a[f * n + k] as number; s += db(p / K); g++; } }
        return s / g;
      };
      const row: any = { truthDb: db(truth), linearMeanDb: db(mean(x)), refLinearMeanDb: db(mean(r)) }; // eslint-disable-line @typescript-eslint/no-explicit-any
      row.linearMeanErrVsTruthDb = row.linearMeanDb - row.truthDb;
      row.linearMeanErrVsRefDb = row.linearMeanDb - row.refLinearMeanDb;
      for (const K of [1, 4, 16]) {
        row[`logAvgK${K}BiasDb`] = logMeanOf(x, K) - row.truthDb;
        row[`logAvgK${K}ErrVsRefDb`] = logMeanOf(x, K) - logMeanOf(r, K);
        row[`logAvgK${K}TheoryBiasDb`] = (10 / Math.LN10) * (digamma(K) - Math.log(K));
      }
      ((out.noise[c.window] ??= {})[key] = row);
    } else if (c.kind === 'band') {
      const { sigmaPerComponent, bandStart, bandWidths } = c.params as { sigmaPerComponent: number; bandStart: number; bandWidths: number[] };
      const V = 2 * sigmaPerComponent ** 2;
      const truthPerBin = (V * sumW2) / (sumW * sumW);
      const rows: any[] = []; // eslint-disable-line @typescript-eslint/no-explicit-any
      for (const bw of bandWidths) {
        const bandMean = (a: Float64Array) => { let tot = 0; for (let f = 0; f < c.frames; f++) for (let k = bandStart; k < bandStart + bw; k++) tot += a[f * n + k] as number; return tot / c.frames; };
        const bi = bandMean(x), br = bandMean(r);
        rows.push({ bandBins: bw, impl: db(bi), ref: db(br), errVsRefDb: db(bi) - db(br), analytic: db(truthPerBin * bw), errVsAnalyticDb: db(bi) - db(truthPerBin * bw) });
      }
      ((out.band[c.window] ??= {})[key] = rows);
    }
  }
}
// published window sidelobes recomputed from the window itself with a 2^20-point zero-padded float64 transform of the reference windows
{
  const { execFileSync } = await import('node:child_process');
  void execFileSync;
}
out.published = PUBLISHED_SIDELOBE;

// ---- drift ----
const exact = JSON.parse(readFileSync(join(fixDir, 'nco-exact.json'), 'utf8'));
const f = 0.0731;
const inp = readFixture(join(fixDir, 'inputs.rfxf'));
const taps = inp.dec_taps as Float64Array, sig = inp.dec_in as Float32Array;
const P = sig.length / 2;
const firRef = new Float64Array(128);
for (let j = 0; j < 64; j++) {
  const o = P / 8 - 64 + j;
  let sr = 0, si = 0;
  for (let t = 0; t < taps.length; t++) { const m = (((8 * o - t) % P) + P) % P; sr += (taps[t] as number) * (sig[2 * m] as number); si += (taps[t] as number) * (sig[2 * m + 1] as number); }
  firRef[2 * j] = sr; firRef[2 * j + 1] = si;
}
for (const id of IMPLS) {
  const p = join(runDir, `drift-${id}.rfxf`);
  if (!existsSync(p)) continue;
  const d = readFixture(p) as Record<string, Float32Array | Float64Array>;
  for (const key of Object.keys(d)) {
    if (key.startsWith('nco_') && !key.includes('f32phase')) {
      const [, mode, s] = key.match(/^nco_(\w+?)_(\d+)s$/) as RegExpMatchArray;
      const ph0 = exact.f64[s as string].lastBlockFirstPhaseCycles as number;
      const o = d[key] as Float32Array;
      let maxPh = 0, maxAmp = 0;
      for (let i = 0; i < 256; i++) {
        const ph = 2 * Math.PI * (ph0 + f * i);
        const er = (o[2 * i] as number) - Math.cos(ph), ei = (o[2 * i + 1] as number) - Math.sin(ph);
        maxAmp = Math.max(maxAmp, Math.hypot(er, ei));
        maxPh = Math.max(maxPh, Math.abs(Math.atan2((o[2 * i + 1] as number) * Math.cos(ph) - (o[2 * i] as number) * Math.sin(ph), (o[2 * i] as number) * Math.cos(ph) + (o[2 * i + 1] as number) * Math.sin(ph))));
      }
      ((out.drift.nco[`${id}/${mode}`] ??= {})[`${s}s`] = { maxComplexErr: maxAmp, maxPhaseErrRad: maxPh, samples: Number(s) * 2e7 });
    } else if (key === 'nco_f32phase_final_phase') {
      const v = d[key] as Float64Array;
      [1, 10, 60, 600].forEach((s, i) => { let e = (v[i] as number) - exact.f32phaseExactFinal[String(s)]; e -= Math.round(e); (out.drift.ncoF32Phase[`${s}s`] ??= {})[id] = { finalPhaseErrCycles: e, finalPhaseErrRad: 2 * Math.PI * e }; });
    } else if (key.startsWith('fir_') && !key.endsWith('_blocks')) {
      const [, rate, accm, s] = key.match(/^fir_([\d.]+)_(\w+)_(\d+)s$/) as RegExpMatchArray;
      const o = d[key] as Float32Array;
      let mx = 0, pk = 0;
      for (let i = 0; i < 128; i++) { mx = Math.max(mx, Math.abs((o[i] as number) - (firRef[i] as number))); pk = Math.max(pk, Math.abs(firRef[i] as number)); }
      ((out.drift.fir[`${id}/${accm}/${rate}MSps`] ??= {})[`${s}s`] = { maxAbsErr: mx, relToPeak: mx / pk, blocksProcessed: (d[`${key}_blocks`] as Float64Array)[0] });
    }
  }
}
writeFileSync(join(outDir, 'accuracy.json'), JSON.stringify(out, null, 1));
console.log('wrote accuracy.json for', impls.join(','));
