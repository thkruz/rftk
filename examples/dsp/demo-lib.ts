/**
 * Shared by `pnpm demo:dsp`, examples/dsp/swap-sources.ts and the API tests. Expectations come from
 * conformance/dsp/demo-expect.json, written by conformance/dsp/generate.py from closed-form tones in float64 (numpy, scipy for the
 * FIR design only). Nothing here reads rftk output to decide what is expected.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { GraphSpec } from '@rftk/dsp-types';
import type { ReceiverOutput } from '../../packages/dsp/src/index.js';

export const CONFORMANCE_DIR = fileURLToPath(new URL('../../conformance/dsp/', import.meta.url));

export interface ExpectedSpectrum {
  peakBin: number;
  peakFreqHz: number;
  peakDbfs: number;
  rejectBin: number;
  rejectDbfs: number;
  firstSample: string;
  lastSample: string;
  dbfs: number[];
}
export interface ExpectedSegment {
  startSample: string;
  inputSamples: number;
  decimatedSamples: number;
  spectra: ExpectedSpectrum[];
  unusedDecimatedSamples: number;
  unusedFrames: number;
}
export interface ExpectedGap {
  announce: 'known' | 'unknown' | 'none';
  at: number;
  drop: number;
  segments: ExpectedSegment[];
  spectraEmitted: number;
  samplesIn: number;
  samplesOut: number;
  samplesDiscardedAtGap: number;
  framesDiscardedAtGap: number;
  tailSamples: number;
  tailFrames: number;
}
export interface DemoExpect {
  graph: {
    mixHz: number;
    taps: number[];
    decimation: number;
    fftSize: number;
    averages: number;
    window: 'hann';
    format: 'cs16';
    sampleRateHz: number;
  };
  tones: { toneHz: number; toneAmp: number; tonePhaseRad: number; decoyHz: number; decoyAmp: number; decoyPhaseRad: number };
  recording: { file: string; samples: number; startSample: string; sha256: string };
  gapRecording: { file: string; samples: number; startSample: string; sha256: string };
  tolerances: { dbfsAbs: number; dbfsCompareAbove: number; peakDbfsAbs: number; syntheticLsb: number };
  clean: { segments: ExpectedSegment[]; spectraEmitted: number; samplesIn: number; samplesOut: number; tailSamples: number };
  gaps: { known: ExpectedGap; unknown: ExpectedGap; inferred: ExpectedGap };
}

export function loadExpect(): DemoExpect {
  return JSON.parse(readFileSync(`${CONFORMANCE_DIR}demo-expect.json`, 'utf8')) as DemoExpect;
}

/** The one graph every source runs. Built from the expectation file's design parameters; sources never touch it. */
export function buildGraph(e: DemoExpect): GraphSpec {
  return {
    schema: 'rftk-dsp-graph/1',
    blocks: [
      { id: 'cv', kind: 'convert' },
      { id: 'tune', kind: 'nco-mix', freqHz: e.graph.mixHz },
      { id: 'chan', kind: 'fir', taps: e.graph.taps, decimation: e.graph.decimation },
      {
        id: 'sp',
        kind: 'spectrum',
        size: e.graph.fftSize,
        window: e.graph.window,
        averaging: { mode: 'linear', frames: e.graph.averages },
        detector: 'power-average',
      },
    ],
    edges: [
      { from: 'cv.out', to: 'tune.in' },
      { from: 'tune.out', to: 'chan.in' },
      { from: 'chan.out', to: 'sp.in' },
    ],
    outputs: ['sp'],
  };
}

export function loadRawCs16(file: string): Int16Array {
  const b = readFileSync(`${CONFORMANCE_DIR}${file}`);
  return new Int16Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength));
}

export function tonesOf(e: DemoExpect): Array<{ freqHz: number; amp: number; phaseRad: number }> {
  return [
    { freqHz: e.tones.toneHz, amp: e.tones.toneAmp, phaseRad: e.tones.tonePhaseRad },
    { freqHz: e.tones.decoyHz, amp: e.tones.decoyAmp, phaseRad: e.tones.decoyPhaseRad },
  ];
}

export function flatSpectra(segments: ExpectedSegment[]): ExpectedSpectrum[] {
  return segments.flatMap((s) => s.spectra);
}

/** Compares outputs with expected spectra; returns one line per mismatch (empty = all match). */
export function compareSpectra(outputs: readonly ReceiverOutput[], expected: ExpectedSpectrum[], e: DemoExpect): string[] {
  const bad: string[] = [];
  const t = e.tolerances;
  if (outputs.length !== expected.length) bad.push(`output count ${outputs.length}, expected ${expected.length}`);
  const binHz = e.graph.sampleRateHz / e.graph.decimation / e.graph.fftSize;
  for (let i = 0; i < Math.min(outputs.length, expected.length); i++) {
    const o = outputs[i] as ReceiverOutput;
    const x = expected[i] as ExpectedSpectrum;
    const v = o.values;
    let pk = 0;
    for (let k = 1; k < v.length; k++) if ((v[k] as number) > (v[pk] as number)) pk = k;
    const freq = (pk < v.length / 2 ? pk : pk - v.length) * binHz;
    if (pk !== x.peakBin) bad.push(`#${i} peak bin ${pk}, expected ${x.peakBin}`);
    if (freq !== x.peakFreqHz) bad.push(`#${i} peak ${freq} Hz, expected ${x.peakFreqHz} Hz`);
    if (Math.abs((v[x.peakBin] as number) - x.peakDbfs) > t.peakDbfsAbs)
      bad.push(`#${i} peak ${(v[x.peakBin] as number).toFixed(4)} dBFS, expected ${x.peakDbfs.toFixed(4)}`);
    if (Math.abs((v[x.rejectBin] as number) - x.rejectDbfs) > t.dbfsAbs)
      bad.push(`#${i} rejected-tone bin ${x.rejectBin} ${(v[x.rejectBin] as number).toFixed(3)} dBFS, expected ${x.rejectDbfs.toFixed(3)}`);
    if (o.frame.firstSample.toString() !== x.firstSample || o.frame.lastSample.toString() !== x.lastSample)
      bad.push(`#${i} sample range ${o.frame.firstSample}..${o.frame.lastSample}, expected ${x.firstSample}..${x.lastSample}`);
    let worst = 0;
    for (let k = 0; k < v.length; k++) {
      const want = x.dbfs[k] as number;
      if (want > t.dbfsCompareAbove) worst = Math.max(worst, Math.abs((v[k] as number) - want));
    }
    if (worst > t.dbfsAbs) bad.push(`#${i} worst bin error ${worst.toFixed(4)} dB exceeds ${t.dbfsAbs}`);
  }
  return bad;
}
