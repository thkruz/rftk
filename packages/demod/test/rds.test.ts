import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { rdsBaseband } from '../../signal-synth/src/rds.js';
import { type RdsDecodedGroup, RdsDecoder } from '../src/rds.js';

const FS = 192000;
const STATION = {
  pi: 0x54a8,
  programmeService: 'RFTK FM1',
  programmeType: 10,
  radioText: 'Simulated radio text for the decoder test',
};

function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return (s + 0.5) / 4294967296;
  };
}
function gauss(r: () => number): number {
  return Math.sqrt(-2 * Math.log(r())) * Math.cos(2 * Math.PI * r());
}
/** White noise whose power inside the 4.75 kHz RDS band equals signal power / 10^(snrDb/10). */
function addNoise(x: Float32Array, snrDb: number, seed: number): Float32Array {
  let p = 0;
  for (const v of x) p += v * v;
  p /= x.length;
  const bandPower = p / 10 ** (snrDb / 10);
  const sigma = Math.sqrt((bandPower * (FS / 2)) / 4750);
  const r = rng(seed);
  return Float32Array.from(x, (v) => v + sigma * gauss(r));
}
function run(x: Float32Array, chunk = 4096): { dec: RdsDecoder; groups: RdsDecodedGroup[] } {
  const dec = new RdsDecoder({ sampleRateHz: FS });
  const groups: RdsDecodedGroup[] = [];
  for (let i = 0; i < x.length; i += chunk) groups.push(...dec.process(x.subarray(i, i + chunk)));
  return { dec, groups };
}

describe('RdsDecoder end to end', () => {
  const clean = rdsBaseband(STATION, FS, 6, { injection: 0.02 });

  it('recovers PI, name, programme type and radio text with zero block errors (clean)', () => {
    const { dec } = run(clean);
    const s = dec.state;
    expect(s.pi).toBe(0x54a8);
    expect(s.programmeService).toBe('RFTK FM1');
    expect(s.programmeType).toBe(10);
    expect(s.radioText).toBe('Simulated radio text for the decoder test');
    expect(s.radioTextComplete).toBe(true);
    expect(s.blocksBad).toBe(0);
    expect(s.blockErrorRate).toBe(0);
    expect(s.synced).toBe(true);
    expect(s.syncLosses).toBe(0);
  });

  it('acquires block sync and the first valid group within 1.0 s', () => {
    const { dec } = run(clean);
    expect(dec.state.firstGroupTimeS).not.toBeNull();
    expect(dec.state.firstGroupTimeS as number).toBeLessThan(1.0);
  });

  it('is chunk-size invariant (identical groups and counters)', () => {
    const x = clean.subarray(0, FS * 2);
    const ref = run(x, 1 << 20);
    for (const chunk of [1, 7, 333, 4097]) {
      const r = run(x.subarray(0, chunk === 1 ? 40000 : x.length), chunk);
      const ref2 = chunk === 1 ? run(x.subarray(0, 40000), 1 << 20) : ref;
      expect(r.groups).toEqual(ref2.groups);
      expect(r.dec.state).toEqual(ref2.dec.state);
    }
  });

  it('decodes at subcarrier SNR 12 dB (4.75 kHz band) with block error rate under 0.01', () => {
    const { dec } = run(addNoise(clean, 12, 11));
    const s = dec.state;
    expect(s.blockErrorRate).toBeLessThan(0.01);
    expect(s.programmeService).toBe('RFTK FM1');
    expect(s.radioText).toBe('Simulated radio text for the decoder test');
  });

  it('decodes at subcarrier SNR 0 dB with the name assembled (measured error rate 0.066, bound 0.15)', () => {
    const { dec } = run(addNoise(rdsBaseband(STATION, FS, 12, { injection: 0.02 }), 0, 5));
    const s = dec.state;
    expect(s.programmeService).toBe('RFTK FM1');
    expect(s.blockErrorRate).toBeLessThan(0.15);
  });

  it('never delivers a group that was not transmitted, at -2 dB SNR', () => {
    const x = addNoise(rdsBaseband(STATION, FS, 15, { injection: 0.02 }), -2, 21);
    const { groups } = run(x);
    const ref = run(clean);
    const valid = new Set(ref.groups.map((g) => g.words.join(',')));
    for (const g of groups) expect(valid.has(g.words.join(','))).toBe(true);
  });

  it.each([-6, -3, 2, 5])('tolerates a subcarrier offset of %i Hz (clock locked to the subcarrier)', (df) => {
    const x = rdsBaseband(STATION, FS, 8, { injection: 0.02, subcarrierHz: 57000 + df });
    const { dec } = run(x);
    const s = dec.state;
    expect(s.programmeService).toBe('RFTK FM1');
    expect(s.blocksBad).toBeLessThanOrEqual(2);
    expect(Math.abs(s.carrierOffsetHz - df)).toBeLessThan(1.5);
  });

  it('decodes in the presence of a 19 kHz pilot and a 38 kHz stereo difference tone', () => {
    const x = Float32Array.from(clean, (v, i) => {
      const t = i / FS;
      return (
        v +
        0.09 * Math.sin(2 * Math.PI * 19000 * t) +
        0.3 * Math.sin(2 * Math.PI * 1000 * t) +
        0.3 * Math.sin(2 * Math.PI * 1000 * t) * Math.sin(2 * Math.PI * 38000 * t)
      );
    });
    const { dec } = run(x);
    expect(dec.state.programmeService).toBe('RFTK FM1');
    expect(dec.state.blockErrorRate).toBeLessThan(0.05);
  });

  it('also runs at 240 kHz', () => {
    const x = rdsBaseband(STATION, 240000, 4, { injection: 0.02 });
    const dec = new RdsDecoder({ sampleRateHz: 240000 });
    dec.process(x);
    expect(dec.state.programmeService).toBe('RFTK FM1');
    expect(dec.state.blocksBad).toBe(0);
  });

  it('reset keeps the whole configuration (loop bandwidth and callback)', () => {
    const x = clean.subarray(0, FS);
    const seen: number[] = [];
    const cfg = { sampleRateHz: FS, loopBandwidthHz: 8, onGroup: (g: RdsDecodedGroup) => seen.push(g.bitIndex) };
    const a = new RdsDecoder(cfg);
    a.process(x);
    a.reset();
    const n0 = seen.length;
    a.process(x);
    const b = new RdsDecoder({ sampleRateHz: FS, loopBandwidthHz: 8 });
    b.process(x);
    const d = new RdsDecoder({ sampleRateHz: FS });
    d.process(x);
    expect(a.state).toEqual(b.state);
    expect(a.state.carrierOffsetHz).not.toBe(d.state.carrierOffsetHz);
    expect(seen.length - n0).toBe(b.state.groups);
  });

  it('a clean stream loses no group: the group whose second block completes sync is delivered', () => {
    const { groups } = run(clean);
    const first = groups[0] as RdsDecodedGroup;
    expect(first.words[0]).toBe(0x54a8);
    expect(first.bitIndex).toBeLessThan(120); // the decoder's first bits are timing training, so the first whole group starts within one group length
    for (let i = 1; i < groups.length; i++) {
      expect((groups[i] as RdsDecodedGroup).bitIndex - (groups[i - 1] as RdsDecodedGroup).bitIndex).toBe(104);
    }
  });

  it('rejects a sample rate below 120 kHz', () => {
    expect(() => new RdsDecoder({ sampleRateHz: 100000 })).toThrow(RangeError);
  });

  it('cost: decodes 6 s of 192 kHz composite in well under real time', () => {
    const t0 = performance.now();
    run(clean);
    const ms = performance.now() - t0;
    expect(ms).toBeLessThan(6000 * 0.5);
  });
});

describe('RdsDecoder block layer against the Python reference', () => {
  const v = JSON.parse(readFileSync(new URL('./vectors/rds-vectors.json', import.meta.url), 'utf8')) as {
    lead: number;
    bits: number[];
    expected: Array<{ bitIndex: number; words: number[] }>;
    nGroups: number;
  };
  it('accepts exactly the uncorrupted groups once synchronised and nothing else', () => {
    const dec = new RdsDecoder({ sampleRateHz: FS });
    const got: RdsDecodedGroup[] = [];
    for (const b of v.bits) dec.pushBit(b, got);
    const want = new Map(v.expected.map((e) => [e.bitIndex, e.words.join(',')]));
    for (const g of got) expect(want.get(g.bitIndex)).toBe(g.words.join(','));
    // after sync (first two valid blocks) every expected group must be present, apart from a resync after burst loss
    expect(got.length).toBe(v.expected.length);
    expect(got.length).toBeLessThanOrEqual(v.expected.length);
  });
  it('corrupted blocks are counted bad and never form a group', () => {
    const dec = new RdsDecoder({ sampleRateHz: FS });
    const got: RdsDecodedGroup[] = [];
    for (const b of v.bits) dec.pushBit(b, got);
    expect(dec.state.blocksBad).toBeGreaterThan(0);
    expect(dec.state.groupsDropped).toBeGreaterThan(0);
  });
});
