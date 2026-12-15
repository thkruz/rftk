import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { emitResults, type FixtureManifest, RECEIVER_META, receiverMeta } from '../../../examples/dsp/fixture-results.js';

const dir = new URL('../../../research/dsp-engine/reference/fixtures/', import.meta.url);
const manifest = JSON.parse(readFileSync(new URL('manifest.json', dir), 'utf8')) as FixtureManifest;
const data = new URL('data', dir).pathname.replace(/^\/([A-Za-z]:)/, '$1');
const allowed = new Set<string>(RECEIVER_META);

describe('fixture emitter receives only receiver-side meta', () => {
  it('does not allowlist an answer field', () => {
    for (const k of [
      'n_symbols',
      'symbol_rate_hz',
      'noise_var',
      'freq_offset_hz',
      'initial_phase_rad',
      'mod_index',
      'isi_power',
      'steps',
      'drops',
    ]) {
      expect(allowed.has(k), k).toBe(false);
    }
  });

  it('receiverMeta keeps only allowlisted keys', () => {
    for (const fx of Object.values(manifest.fixtures)) {
      for (const k of Object.keys(receiverMeta(fx.meta))) expect(allowed.has(k), k).toBe(true);
    }
  });

  it('poisoned non-allowlisted meta fields change no measurement and are never read', () => {
    const poisoned: FixtureManifest = structuredClone(manifest);
    let n = 0;
    for (const fx of Object.values(poisoned.fixtures)) {
      const real = fx.meta;
      fx.meta = new Proxy(real, {
        get: (t, k) => {
          if (typeof k === 'string' && !allowed.has(k)) throw new Error(`non-allowlisted meta.${k} was read`);
          return t[k as string];
        },
        ownKeys: () => {
          throw new Error('meta keys were enumerated');
        },
      });
      for (const k of Object.keys(real)) if (!allowed.has(k)) n++;
    }
    expect(n).toBeGreaterThan(100);
    const a = emitResults('ts', data, manifest);
    const b = emitResults('ts', data, poisoned);
    expect(b.errors).toEqual(a.errors);
    expect(b.doc).toEqual(a.doc);
  }, 120000);
});
