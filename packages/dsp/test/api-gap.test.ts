import { describe, expect, it } from 'vitest';
import {
  buildGraph,
  CONFORMANCE_DIR,
  compareSpectra,
  type ExpectedGap,
  flatSpectra,
  loadExpect,
  loadRawCs16,
} from '../../../examples/dsp/demo-lib.js';
import { compileReceiver, MemorySource, type ReceiverOutput, type RunResult } from '../src/index.js';
import { FixtureSource } from '../src/sources/fixture.js';

const e = loadExpect();
const graph = buildGraph(e);
const BASE = BigInt(e.recording.startSample);
const raw = loadRawCs16(e.recording.file);
const info = { format: 'cs16' as const, sampleRateHz: e.graph.sampleRateHz, centerFrequencyHz: null };

type Scenario = { name: 'known' | 'unknown' | 'inferred'; announce: 'known' | 'unknown' | 'none'; want: ExpectedGap };
const scenarios: Scenario[] = [
  { name: 'known', announce: 'known', want: e.gaps.known },
  { name: 'unknown', announce: 'unknown', want: e.gaps.unknown },
  { name: 'inferred', announce: 'none', want: e.gaps.inferred },
];

function checkAgainst(want: ExpectedGap, outputs: ReceiverOutput[], result: RunResult, cause: string, lost: bigint | null): void {
  // 1. the spectra that remain are exactly the independent expectation, with their sample ranges
  expect(compareSpectra(outputs, flatSpectra(want.segments), e)).toEqual([]);
  // 2. fewer spectra than the same recording without a gap: the one that spanned the gap is gone
  expect(outputs.length).toBe(want.spectraEmitted);
  expect(outputs.length).toBeLessThan(e.clean.spectraEmitted);
  // 3. no output's sample range contains the discontinuity point
  const seg1 = BigInt(want.segments[1]!.startSample);
  for (const o of outputs) {
    const straddles = o.frame.firstSample < seg1 && o.frame.lastSample >= seg1;
    expect(straddles).toBe(false);
    expect(o.validity.spansDiscontinuity).toBe(false);
  }
  // 4. the flag: exactly one discontinuity, correct cause, loss reported only when it was reported
  expect(result.discontinuities.length).toBe(1);
  const d = result.discontinuities[0]!;
  expect(d.cause).toBe(cause);
  expect(d.lostSamples).toBe(lost);
  expect(d.atStreamSample).toBe(seg1);
  expect(d.segment).toBe(1);
  // 5. first valid output after the gap is reported, and it is the first spectrum of the second segment
  expect(d.firstValidOutputSample?.toString()).toBe(want.segments[1]!.spectra[0]!.firstSample);
  const firsts = outputs.filter((o) => o.validity.afterDiscontinuity !== null);
  expect(firsts.length).toBe(1);
  expect(firsts[0]!.validity.afterDiscontinuity?.cause).toBe(cause);
  expect(firsts[0]!.frame.firstSample).toBe(d.firstValidOutputSample);
  expect(firsts[0]!.validity.firstInSegment).toBe(true);
  expect(outputs.map((o) => o.validity.segment)).toEqual(want.segments.flatMap((s, i) => s.spectra.map(() => i)));
  // 6. counters match the independent bookkeeping
  const c = result.counters;
  expect(c.samplesIn).toBe(BigInt(want.samplesIn));
  expect(c.samplesOut).toBe(BigInt(want.samplesOut));
  expect(c.samplesDiscarded).toBe(BigInt(want.samplesDiscardedAtGap));
  expect(c.framesDiscarded).toBe(BigInt(want.framesDiscardedAtGap));
  expect(d.samplesDiscarded).toBe(BigInt(want.samplesDiscardedAtGap));
  expect(c.tailSamples).toBe(BigInt(want.tailSamples));
  expect(c.tailFrames).toBe(BigInt(want.tailFrames));
  expect(c.discontinuities).toBe(1n);
}

describe('gap behaviour through the API', () => {
  it('the recording without a gap has a spectrum that spans the point where the gap will be injected', () => {
    const spanning = flatSpectra(e.clean.segments).filter(
      (s) => BigInt(s.firstSample) <= BASE + BigInt(e.gaps.known.at) && BigInt(s.lastSample) >= BASE + BigInt(e.gaps.known.at),
    );
    expect(spanning.length).toBe(1);
  });
  for (const s of scenarios) {
    it(`${s.name} loss in a memory source: flagged, spanning spectrum discarded, first valid output reported`, async () => {
      const src = new MemorySource(raw, info, {
        startSample: BASE,
        frameSamples: 1000,
        gaps: [{ atSample: s.want.at, dropSamples: s.want.drop, announce: s.announce }],
      });
      const { outputs, result } = await compileReceiver(graph, info).run(src);
      const cause = s.name === 'known' ? 'known-loss' : s.name === 'unknown' ? 'unknown-loss' : 'inferred-gap';
      checkAgainst(s.want, outputs, result, cause, s.name === 'known' ? BigInt(s.want.drop) : null);
      const m = result.manifest.counters;
      expect(m.lostSamplesKnown).toBe(s.name === 'known' ? BigInt(s.want.drop) : 0n);
      expect(m.unknownLossEvents).toBe(s.name === 'known' ? 0n : 1n);
      expect(result.counters.lostSamplesKnown).toBe(m.lostSamplesKnown);
      expect(result.counters.unknownLossEvents).toBe(m.unknownLossEvents);
    });
  }
  it('the jump is reported as a fact, not as a loss count, when nobody announced it', async () => {
    const e2 = e.gaps.inferred;
    const src = new MemorySource(raw, info, {
      startSample: BASE,
      frameSamples: 1000,
      gaps: [{ atSample: e2.at, dropSamples: e2.drop, announce: 'none' }],
    });
    const { result } = await compileReceiver(graph, info).run(src);
    expect(result.discontinuities[0]!.jumpSamples).toBe(BigInt(e2.drop));
    expect(result.discontinuities[0]!.lostSamples).toBeNull();
  });
  it('an announced loss of unknown size never gets a size', async () => {
    const e2 = e.gaps.unknown;
    const src = new MemorySource(raw, info, {
      startSample: BASE,
      frameSamples: 1000,
      gaps: [{ atSample: e2.at, dropSamples: e2.drop, announce: 'unknown' }],
    });
    const { result } = await compileReceiver(graph, info).run(src);
    expect(result.discontinuities[0]!.lostSamples).toBeNull();
    expect(result.counters.lostSamplesKnown).toBe(0n);
    expect(result.discontinuities[0]!.jumpSamples).toBe(0n);
  });
  it('a recorded gap in a file (sidecar) behaves like a known loss', async () => {
    const f = await FixtureSource.open(`${CONFORMANCE_DIR}${e.gapRecording.file}`);
    expect(f.inputSha256).toBe(e.gapRecording.sha256);
    const { outputs, result } = await compileReceiver(graph, f.info).run(f);
    checkAgainst(e.gaps.known, outputs, result, 'known-loss', BigInt(e.gaps.known.drop));
    expect(result.provenance.inputSha256).toBe(e.gapRecording.sha256);
  });
  it('frame size does not change what is discarded', async () => {
    for (const n of [1, 7, 333, 5000, 30000]) {
      const src = new MemorySource(raw, info, {
        startSample: BASE,
        frameSamples: n,
        gaps: [{ atSample: e.gaps.known.at, dropSamples: e.gaps.known.drop, announce: 'known' }],
      });
      const { outputs, result } = await compileReceiver(graph, info).run(src);
      expect(compareSpectra(outputs, flatSpectra(e.gaps.known.segments), e), `frame size ${n}`).toEqual([]);
      expect(result.counters.samplesDiscarded).toBe(BigInt(e.gaps.known.samplesDiscardedAtGap));
    }
  }, 120000);
});
