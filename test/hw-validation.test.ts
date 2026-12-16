// Synthetic self-test of the hardware validation harness (validation/hw). Needs RFTK_PY (pinned venv python with NumPy); skipped without it.
// The self-test generates cu8 files with known truth, requires the harness to pass them on every available backend, and requires each
// injected error (wrong sample rate, +10 % noise power, deviation 10 % off, carrier offset, one backend biased, ...) to fail the named check group.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const py = process.env.RFTK_PY;
const run = py && existsSync(py) ? describe : describe.skip;

run('hardware validation harness self-test', () => {
  it('passes the synthetic recordings and fails every injected error', () => {
    const out = mkdtempSync(join(tmpdir(), 'rftk-hw-'));
    try {
      const r = spawnSync('pnpm', ['exec', 'tsx', '--tsconfig', 'examples/dsp/tsconfig.json', 'validation/hw/selftest.ts', out], {
        encoding: 'utf8',
        shell: process.platform === 'win32',
        env: { ...process.env, RFTK_PY: py as string },
        maxBuffer: 1 << 26,
      });
      expect(r.status, `${r.stdout}\n${r.stderr}`.slice(-3000)).toBe(0);
      const s = JSON.parse(readFileSync(join(out, 'selftest-summary.json'), 'utf8')) as {
        ok: boolean;
        scenarios: Record<string, { ok?: boolean; backends?: string[] }>;
      };
      expect(s.ok).toBe(true);
      expect(Object.keys(s.scenarios).filter((k) => k.startsWith('mutation-')).length).toBeGreaterThanOrEqual(11);
      // Stereo multiplex: the pilot rule is graded on the baseline, not applicable on the single tone, and each multiplex mutation is caught.
      for (const k of [
        'baseline-fm-multiplex',
        'multiplex-rule-checks-graded',
        'single-tone-pilot-rule-na',
        'mutation-pilot-injection-plus-10pct',
        'mutation-pilot-frequency-5Hz',
        'mutation-multiplex-swing-x1.25',
      ])
        expect(s.scenarios[k]?.ok, k).toBe(true);
      expect(s.scenarios['baseline-fm']?.backends).toContain('ts');
      // Full-length (>= 20,480,000 samples) noise and FM pass on every backend that loaded; chunked == one-shot exactly.
      for (const k of ['fulllength-noise-10s', 'fulllength-fm-10s']) {
        expect(s.scenarios[k]?.ok, k).toBe(true);
        expect(s.scenarios[k]?.backends, k).toEqual(s.scenarios['baseline-fm']?.backends);
      }
      for (const k of ['chunked-equals-oneshot-noise-g20', 'chunked-equals-oneshot-fm-clean']) expect(s.scenarios[k]?.ok, k).toBe(true);
    } finally {
      rmSync(out, { recursive: true, force: true });
    }
  }, 900_000);
  it('tone harness (round 2): passes synthetic tone recordings and the level sweep and ppm checks, and fails each mutation', () => {
    const out = mkdtempSync(join(tmpdir(), 'rftk-hw-tone-'));
    try {
      const r = spawnSync('pnpm', ['exec', 'tsx', '--tsconfig', 'examples/dsp/tsconfig.json', 'validation/hw/tone-selftest.ts', out], {
        encoding: 'utf8',
        shell: process.platform === 'win32',
        env: { ...process.env, RFTK_PY: py as string },
        maxBuffer: 1 << 26,
      });
      expect(r.status, `${r.stdout}\n${r.stderr}`.slice(-3000)).toBe(0);
      const s = JSON.parse(readFileSync(join(out, 'tone-selftest-summary.json'), 'utf8')) as {
        ok: boolean;
        scenarios: Record<string, { ok?: boolean }>;
      };
      expect(s.ok).toBe(true);
      for (const k of [
        'baseline-recordings',
        'baseline-level-sweep',
        'baseline-ppm-consistency',
        'mutation-wrong-level-step',
        'mutation-frequency-3ppm',
        'mutation-image-injected',
        'mutation-spur-added',
      ])
        expect(s.scenarios[k]?.ok, k).toBe(true);
    } finally {
      rmSync(out, { recursive: true, force: true });
    }
  }, 1_200_000);
});
