import { describe, expect, it } from 'vitest';
import { independentChecks } from '../../../examples/dsp/independent-checks.js';

describe('independent property checks on the ts backend', () => {
  for (const c of independentChecks('ts')) it(c.name, () => expect(c.pass, c.detail).toBe(true));
});
