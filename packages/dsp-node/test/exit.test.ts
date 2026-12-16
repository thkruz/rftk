import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { distDir } from '../src/index.js';

// Regression: result arrays handed to JS as external ArrayBuffers had finalizers that ran during environment teardown and
// aborted the process (libuv `UV_HANDLE_CLOSING` assertion, about one run in five on Windows). The abort is timing dependent,
// so each mode runs several times in a fresh process.
const child = fileURLToPath(new URL('./fixtures/exit-child.cjs', import.meta.url));
const addon = `${distDir}rftk-dsp.node`;
const RUNS = 12;

describe('process exit with the addon loaded', () => {
  for (const mode of ['drained', 'disposed', 'undisposed', 'pending-async']) {
    it(`exits 0 with a clean stderr (${mode})`, () => {
      for (let i = 0; i < RUNS; i++) {
        const r = spawnSync(process.execPath, [child, addon, mode], { encoding: 'utf8' });
        expect({ run: i, status: r.status, signal: r.signal, stderr: r.stderr }).toEqual({ run: i, status: 0, signal: null, stderr: '' });
        expect(r.stdout).toContain(`"mode":"${mode}"`);
      }
    }, 60_000);
  }
});
