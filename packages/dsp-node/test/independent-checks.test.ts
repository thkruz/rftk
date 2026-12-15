import { expect, it } from 'vitest';
import { registerNative } from '../../dsp/src/backends/native.js';
import { independentChecks } from '../../../examples/dsp/independent-checks.js';
import { loadNativeBackend } from '../src/index.js';

it('independent property checks on the napi addon: every check passes', () => {
  expect(registerNative(() => loadNativeBackend())).not.toBeNull();
  const bad = independentChecks('native').filter((c) => !c.pass);
  expect(bad.map((c) => `${c.name}: ${c.detail}`)).toEqual([]);
});
