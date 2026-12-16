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
      expect(Object.keys(s.scenarios).filter((k) => k.startsWith('mutation-')).length).toBeGreaterThanOrEqual(8);
      expect(s.scenarios['baseline-fm']?.backends).toContain('ts');
    } finally {
      rmSync(out, { recursive: true, force: true });
    }
  }, 900_000);
});
