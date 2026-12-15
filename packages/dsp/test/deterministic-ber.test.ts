// Runs the Python mutation proof for the deterministic BER check (research/dsp-engine/reference/fixtures/test_deterministic.py).
// Needs RFTK_PY (pinned venv python with numpy); skipped without it, like the other fixture checks.
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const fx = fileURLToPath(new URL('../../../research/dsp-engine/reference/fixtures/', import.meta.url));
const py = process.env.RFTK_PY;

describe('deterministic BER reference', () => {
  it.skipIf(!py)('constant-zero bit_errors or ber fails the check for bpsk, qpsk and qam16', () => {
    const r = spawnSync(py as string, ['-I', `${fx}test_deterministic.py`], { encoding: 'utf8' });
    expect(`${r.stdout}${r.stderr}`).toContain('OK');
    expect(r.status).toBe(0);
  });
});
