import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { DspError, type IqFrame } from '@rftk/dsp-types';
import { afterAll, describe, expect, it } from 'vitest';
import {
  buildGraph,
  CONFORMANCE_DIR,
  compareSpectra,
  flatSpectra,
  loadExpect,
  loadRawCs16,
  tonesOf,
} from '../../../examples/dsp/demo-lib.js';
import { compileReceiver, MemorySource, syntheticToneSource } from '../src/index.js';
import { FixtureSource, writeFixture } from '../src/sources/fixture.js';

const e = loadExpect();
const graph = buildGraph(e);
const BASE = BigInt(e.recording.startSample);
const SCRATCH = 'D:/code/tmp/rftk-audit/ovn-api/test-fixtures';
let tmp = '';
const mk = async () => {
  await mkdir(SCRATCH, { recursive: true });
  tmp = await mkdtemp(join(SCRATCH, 'run-'));
  return tmp;
};
afterAll(async () => {
  if (tmp) await rm(tmp, { recursive: true, force: true });
});
const failCode = async (fn: () => Promise<unknown>): Promise<string> => {
  try {
    await fn();
  } catch (err) {
    if (err instanceof DspError) return err.code;
    throw err;
  }
  return 'no error';
};
const synthetic = () =>
  syntheticToneSource({
    format: 'cs16',
    sampleRateHz: e.graph.sampleRateHz,
    samples: e.recording.samples,
    tones: tonesOf(e),
    startSample: BASE,
    frameSamples: 1000,
  });

describe('sources', () => {
  it('the fixture reader reads the recorded file, checks its hash and reports what the sidecar says (centre unknown stays null)', async () => {
    const f = await FixtureSource.open(`${CONFORMANCE_DIR}${e.recording.file}`);
    expect(f.samples).toBe(e.recording.samples);
    expect(f.inputSha256).toBe(e.recording.sha256);
    expect(f.info).toMatchObject({ format: 'cs16', sampleRateHz: e.graph.sampleRateHz, centerFrequencyHz: null });
    const first = (await f.frames()[Symbol.asyncIterator]().next()).value as IqFrame;
    expect(first.startSample).toBe(BASE);
    expect(typeof first.startSample).toBe('bigint');
    expect(first.count).toBe(1000);
  });
  it('the same graph, text for text, runs a file source and a synthetic source', async () => {
    const file = await FixtureSource.open(`${CONFORMANCE_DIR}${e.recording.file}`);
    const syn = synthetic();
    const rxFile = compileReceiver(graph, file.info);
    const rxSyn = compileReceiver(graph, syn.info);
    expect(rxFile.graphJson).toBe(rxSyn.graphJson);
    expect(rxFile.graphSha256).toBe(rxSyn.graphSha256);
    const a = await rxFile.run(file);
    const b = await rxSyn.run(syn);
    expect(compareSpectra(a.outputs, flatSpectra(e.clean.segments), e)).toEqual([]);
    expect(compareSpectra(b.outputs, flatSpectra(e.clean.segments), e)).toEqual([]);
    expect(a.result.provenance.graphSha256).toBe(b.result.provenance.graphSha256);
    expect(a.result.provenance.source.identity.adapter).toBe('fixture');
    expect(b.result.provenance.source.identity.adapter).toBe('synthetic');
    expect(a.result.provenance.inputSha256).toBe(e.recording.sha256);
    expect(b.result.provenance.inputSha256).toBe(syn.inputSha256);
  });
  it('the synthetic recording is within one LSB of the recorded one (the two generators agree)', () => {
    const rec = loadRawCs16(e.recording.file);
    const syn = synthetic();
    const got: number[] = [];
    // read back through the public frame interface
    return (async () => {
      for await (const f of syn.frames()) for (const v of f.data as Int16Array) got.push(v);
      expect(got.length).toBe(rec.length);
      let worst = 0;
      for (let i = 0; i < rec.length; i++) worst = Math.max(worst, Math.abs((got[i] as number) - (rec[i] as number)));
      expect(worst).toBeLessThanOrEqual(e.tolerances.syntheticLsb);
    })();
  });
  it('a memory source restarts from the beginning on every frames() call, with a stable hash', async () => {
    const m = new MemorySource(
      Int8Array.from([1, 2, 3, 4, 5, 6]),
      { format: 'cs8', sampleRateHz: 1000, centerFrequencyHz: null },
      { frameSamples: 2 },
    );
    const run = async () => {
      const out: number[] = [];
      for await (const f of m.frames()) out.push(f.count, Number(f.startSample));
      return out;
    };
    expect(await run()).toEqual([2, 0, 1, 2]);
    expect(await run()).toEqual([2, 0, 1, 2]);
    expect(m.inputSha256).toMatch(/^[0-9a-f]{64}$/);
  });
  it('rejects bad gap specs, a corrupt file, a wrong hash and a missing sidecar', async () => {
    const d = await mk();
    const info = { format: 'cs8' as const, sampleRateHz: 1000, centerFrequencyHz: null };
    expect(() => new MemorySource(new Int8Array(20), info, { gaps: [{ atSample: 8, dropSamples: 5, announce: 'known' }] })).toThrow(
      /outside/,
    );
    expect(() => new MemorySource(new Int8Array(20), info, { gaps: [{ atSample: 0, dropSamples: 0, announce: 'known' }] })).toThrow(
      DspError,
    );
    const side = { format: 'cs16', sampleRateHz: 48000, centerFrequencyHz: null };
    await writeFile(join(d, 'odd.bin'), new Uint8Array(7));
    await writeFile(join(d, 'odd.json'), JSON.stringify({ schema: 'rftk-dsp-fixture/1', ...side }));
    expect(await failCode(() => FixtureSource.open(join(d, 'odd.bin')))).toBe('SourceFailed');
    await writeFile(join(d, 'h.bin'), new Uint8Array(8));
    await writeFile(join(d, 'h.json'), JSON.stringify({ schema: 'rftk-dsp-fixture/1', ...side, sha256: '0'.repeat(64) }));
    expect(await failCode(() => FixtureSource.open(join(d, 'h.bin')))).toBe('SourceFailed');
    expect(await failCode(() => FixtureSource.open(join(d, 'nothing.bin')))).toBe('SourceFailed');
    await writeFile(join(d, 's.bin'), new Uint8Array(8));
    await writeFile(join(d, 's.json'), JSON.stringify({ schema: 'other', ...side }));
    expect(await failCode(() => FixtureSource.open(join(d, 's.bin')))).toBe('SourceFailed');
    await writeFile(join(d, 'f.bin'), new Uint8Array(8));
    await writeFile(join(d, 'f.json'), JSON.stringify({ schema: 'rftk-dsp-fixture/1', ...side, format: 'cs12' }));
    expect(await failCode(() => FixtureSource.open(join(d, 'f.bin')))).toBe('UnsupportedFormat');
  });
  it('writeFixture then FixtureSource round-trips the bytes, the hash and the stream start', async () => {
    const d = await mk();
    const data = Int16Array.from({ length: 200 }, (_, i) => ((i * 37) % 2000) - 1000);
    const side = await writeFixture(join(d, 'rt.cs16'), data, {
      format: 'cs16',
      sampleRateHz: 8000,
      centerFrequencyHz: 433.92e6,
      startSample: '4294967296',
      label: 'rt',
    });
    const f = await FixtureSource.open(join(d, 'rt.cs16'));
    expect(f.inputSha256).toBe(side.sha256);
    expect(f.info.centerFrequencyHz).toBe(433.92e6);
    const got: number[] = [];
    let start = -1n;
    for await (const fr of f.frames()) {
      if (start < 0n) start = fr.startSample;
      got.push(...(fr.data as Int16Array));
    }
    expect(start).toBe(4294967296n);
    expect(got).toEqual(Array.from(data));
    expect(JSON.parse(await readFile(join(d, 'rt.json'), 'utf8')).schema).toBe('rftk-dsp-fixture/1');
  });
});
