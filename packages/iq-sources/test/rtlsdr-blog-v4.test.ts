// The RTL-SDR Blog V4 and V4 Lite. No real one has been tried: the expected register writes were recorded from the
// reference C code with a simulated chip (fixtures/blog-v4/trace.c says how).
import { readFileSync } from 'node:fs';
import fc from 'fast-check';
import { afterEach, describe, expect, it } from 'vitest';
import { assertReceiveOnlyWrite, rtlsdrModel, rtlsdrTuningRange } from '../src/index.js';
import { FakeRtl, fakes, fakeViolations, mk, sink } from './rtlsdr-fake.js';
import { code } from './util.js';

const GPO = 0x3001;
const GPOE = 0x3003;
const GPD = 0x3004;
const NAMES: Record<string, string> = { 'blog-v4': 'Blog V4', 'blog-v4l': 'Blog V4L' };

afterEach(() => {
  for (const f of fakes.splice(0)) expect(fakeViolations(f)).toEqual([]);
});

function stick(model: string, vcoFineTune = 2): FakeRtl {
  const u = new FakeRtl();
  if (model === 'blog-v4') u.tunerAddr = 0x74;
  u.vcoFineTune = vcoFineTune;
  if (NAMES[model]) {
    u.manufacturerName = 'RTLSDRBlog';
    u.productName = NAMES[model] as string;
    u.mayGoHigh = 1 << 5;
  }
  return u;
}

const hx = (n: number) => n.toString(16).padStart(2, '0');
/** What the fake saw since operation `from`, in the form of the traces. */
function trace(u: FakeRtl, from: number): string[] {
  return u.ops.slice(from).flatMap((o) => {
    if (o.dir !== 'w') return [];
    if (o.kind === 'i2c' && o.addr === u.tunerAddr) return [`w ${o.data.map(hx).join(' ')}`];
    return o.kind === 'block' && o.block === 2 && [GPO, GPOE, GPD].includes(o.addr) ? [`g ${hx(o.addr)} ${o.data.map(hx).join(' ')}`] : [];
  });
}

interface Session {
  model: string;
  vco: number;
  steps: { name: string; value: number; writes: string[] }[];
}
const sessions: Session[] = [];
for (const line of readFileSync(new URL('./fixtures/blog-v4/traces.txt', import.meta.url), 'utf8')
  .trim()
  .split('\n')) {
  const [mark, name, value] = line.split(' ') as [string, string, string | undefined];
  if (mark === '=') sessions.push({ model: name, vco: Number(value), steps: [] });
  else if (mark === '>') sessions.at(-1)?.steps.push({ name, value: Number(value), writes: [] });
  else sessions.at(-1)?.steps.at(-1)?.writes.push(line);
}

describe('RTL-SDR Blog V4 and V4 Lite (not confirmed on hardware)', () => {
  it('has a trace of every model', () => {
    expect(sessions.map((s) => `${s.model} ${s.vco}`).sort()).toEqual(
      ['blog-v4', 'blog-v4l', 'r820t'].flatMap((m) => [0, 1, 2, 3].map((v) => `${m} ${v}`)).sort(),
    );
  });

  for (const { model, vco, steps } of sessions)
    it(`writes what librtlsdr writes: ${model}, VCO fine tune ${vco}`, async () => {
      const u = stick(model, vco);
      const [init, bandwidth, first, gain, ...tunes] = steps as [Session['steps'][0], ...Session['steps']];
      const s = mk(u, { centerFrequencyHz: first?.value, sampleRateHz: 2_048_000, tunerGainDb: 20.7 });
      await s.start(sink());
      // The probe of each address asks for register 0 and is not in the traces
      const probes = 1;
      expect(trace(u, 0).slice(probes)).toEqual([init, bandwidth, first, gain].flatMap((x) => x?.writes ?? []));
      for (const t of tunes) {
        const from = u.ops.length;
        await s.retune(t.value);
        expect(trace(u, from), `${t.name} ${t.value}`).toEqual(t.writes);
      }
      await s.dispose();
    });

  it('is known by its USB strings, to the letter', () => {
    const of = (manufacturerName?: string, productName?: string) => rtlsdrModel({ manufacturerName, productName });
    expect(of('RTLSDRBlog', 'Blog V4')).toBe('blog-v4');
    expect(of('RTLSDRBlog', 'Blog V4L')).toBe('blog-v4l');
    for (const [m, p] of [
      ['Realtek', 'Blog V4'],
      ['RTLSDRBlog', 'Blog V3'],
      ['RTLSDRBlog', 'blog v4'],
      ['RTLSDRBlog', undefined],
      [undefined, undefined],
    ])
      expect(of(m, p)).toBe(null);
    expect(rtlsdrTuningRange({ manufacturerName: 'RTLSDRBlog', productName: 'Blog V4' })).toEqual({ minHz: 500_000, maxHz: 1_766_000_000 });
    expect(rtlsdrTuningRange({ manufacturerName: 'Realtek', productName: 'RTL2838UHIDIR' })).toEqual({
      minHz: 24_000_000,
      maxHz: 1_766_000_000,
    });
  });

  it('says what it is and that no real one was tried', async () => {
    const u = stick('blog-v4');
    const s = mk(u);
    await s.start(sink());
    expect(s.tuner).toBe('r828d');
    expect(s.info.hardware).toMatchObject({ tuner: 'r828d', model: 'blog-v4', modelUnconfirmed: true });
    const other = mk(new FakeRtl());
    expect(other.info.hardware).not.toHaveProperty('model');
    expect(other.info.hardware).not.toHaveProperty('modelUnconfirmed');
    await s.dispose();
  });

  it('tunes from 500 kHz, and no other stick does', async () => {
    const s = mk(stick('blog-v4'), { centerFrequencyHz: 500_000 });
    expect(await code(() => mk(stick('blog-v4'), { centerFrequencyHz: 499_999 }))).toBe('InvalidParameter');
    expect(await code(() => mk(new FakeRtl(), { centerFrequencyHz: 7_200_000 }))).toBe('InvalidParameter');
    await expect(s.retune(499_999)).rejects.toMatchObject({ code: 'InvalidParameter' });
    await s.start(sink());
    await s.retune(7_200_000);
    expect(s.info.centerFrequencyHz).toBe(7_200_000); // what was asked for, not what the tuner is set to
    await s.dispose();
  });

  it('refuses an R828D on any other stick', async () => {
    const u = new FakeRtl();
    u.tunerAddr = 0x74;
    await expect(mk(u).start(sink())).rejects.toMatchObject({
      code: 'UnsupportedOperation',
      message: expect.stringMatching(/Blog V4 only/u),
    });
    const lite = stick('blog-v4l');
    lite.tunerAddr = 0x74;
    await expect(mk(lite).start(sink())).rejects.toMatchObject({ code: 'UnsupportedOperation' });
  });

  it('switches the input again after a change that failed half way', async () => {
    const u = stick('blog-v4');
    const s = mk(u, { centerFrequencyHz: 7_200_000 });
    await s.start(sink());
    u.failReadNext.set(GPOE, 1);
    await expect(s.retune(144_390_000)).rejects.toMatchObject({ code: 'SourceFailed' });
    await s.retune(144_390_000);
    expect((u.tuner[0x05] as number) & 0x60).toBe(0x60); // cable 1 on, air in off
    expect((u.tuner[0x06] as number) & 0x08).toBe(0);
    expect(u.block.get(`2:${GPO}`)).toBe(1 << 5);
    await s.dispose();
  });

  describe('the one GPIO that may go high', () => {
    const write =
      (reg: number, byte: number, gpo: number | null, known = {}) =>
      () =>
        assertReceiveOnlyWrite(reg, 0x0210, Uint8Array.of(byte), gpo, known);
    it('is bit 5, only with bandSwitch, and never the bias tee', () => {
      expect(write(GPO, 0x20, 0)).toThrow();
      expect(write(GPO, 0x20, 0, { bandSwitch: false })).toThrow();
      expect(write(GPO, 0x20, 0, { bandSwitch: true })).not.toThrow();
      for (let byte = 0; byte < 256; byte++) {
        const attempt = expect(write(GPO, byte, 0, { bandSwitch: true }));
        if ((byte & ~0x20) === 0) attempt.not.toThrow();
        else attempt.toThrow();
      }
      // The bias tee found on: no write may keep it on, nor make its pin an output
      expect(write(GPO, 0x21, 0x01, { bandSwitch: true })).toThrow();
      expect(write(GPOE, 0x01, 0x01, { bandSwitch: true, gpoe: 0 })).toThrow();
      expect(write(GPD, 0xfe, 0x01, { bandSwitch: true, gpd: 0xff })).toThrow();
      expect(write(GPOE, 0x20, 0x20, { bandSwitch: true, gpoe: 0 })).not.toThrow();
      expect(write(GPD, 0xdf, 0x20, { bandSwitch: true, gpd: 0xff })).not.toThrow();
      expect(write(GPOE, 0x20, 0x20, { gpoe: 0 })).toThrow();
    });

    it('stays low on a stick that is not a Blog V4', async () => {
      const u = new FakeRtl();
      const s = mk(u);
      await s.start(sink());
      for (const hz of [24_000_000, 144_390_000, 446_000_000]) await s.retune(hz);
      expect(u.blockWrites(2, GPO)).toEqual([]);
      await s.dispose();
    });

    it('property: whatever the pins were and wherever it tunes, only bit 5 ever rises (fixed seed)', async () => {
      await fc.assert(
        fc.asyncProperty(
          fc.constantFrom('blog-v4', 'blog-v4l'),
          fc.integer({ min: 0, max: 255 }),
          fc.integer({ min: 0, max: 255 }),
          fc.integer({ min: 0, max: 255 }),
          fc.array(fc.integer({ min: 500_000, max: 1_766_000_000 }), { maxLength: 8 }),
          async (model, gpo, gpoe, gpd, tunes) => {
            const u = stick(model);
            u.block.set(`2:${GPO}`, gpo);
            u.block.set(`2:${GPOE}`, gpoe);
            u.block.set(`2:${GPD}`, gpd);
            const s = mk(u);
            try {
              await s.start(sink());
              for (const hz of tunes) await s.retune(hz);
            } catch {
              /* a refusal is fine; a high write is not */
            }
            await s.dispose();
            const violations = fakeViolations(u);
            return violations.length === 0 && u.blockWrites(2, GPO).every((v) => (v & 1) === 0 && (v & ~(gpo | 0x20) & 0xff) === 0);
          },
        ),
        { seed: 20261223, numRuns: 100 },
      );
    });
  });
});
