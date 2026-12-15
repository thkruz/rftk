import { expect, it } from 'vitest';
import { runMatrix } from '../../../examples/dsp/discontinuity-matrix.js';
import { registerNative } from '../../dsp/src/backends/native.js';
import { loadNativeBackend } from '../src/index.js';

it('discontinuity matrix through Pipeline on the napi addon: every check passes, none missing', () => {
  expect(registerNative(() => loadNativeBackend())).not.toBeNull();
  const r = runMatrix('native');
  expect(r.checks.filter((c) => !c.pass).map((c) => `${c.id}: ${c.detail}`)).toEqual([]);
  expect(r.missing).toBe(0);
  expect(r.passed).toBe(r.total);
});
