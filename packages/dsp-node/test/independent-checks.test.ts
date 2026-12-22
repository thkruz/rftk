import { expect, it } from 'vitest';
import { independentChecks } from '../../../examples/dsp/independent-checks.js';
import { registerNative } from '../../dsp/src/backends/native.js';
import { loadNativeBackend } from '../src/index.js';

it('independent property checks on the napi addon: every check passes', () => {
  expect(registerNative(() => loadNativeBackend())).not.toBeNull();
  const bad = independentChecks('native').filter((c) => !c.pass);
  expect(bad.map((c) => `${c.name}: ${c.detail}`)).toEqual([]);
});
