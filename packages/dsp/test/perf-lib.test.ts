import { describe, expect, it } from 'vitest';
// @ts-expect-error plain .mjs script helper
import { bisectRate, percentile, runPasses, summarize } from '../../../scripts/dsp-perf-lib.mjs';

describe('dsp-perf-lib', () => {
  it('percentile uses nearest rank', () => {
    const v = Array.from({ length: 100 }, (_, i) => 100 - i);
    expect(percentile(v, 0.5)).toBe(50);
    expect(percentile(v, 0.95)).toBe(95);
    expect(percentile(v, 1)).toBe(100);
    expect(percentile([], 0.5)).toBeNaN();
  });
  it('summarize', () => {
    expect(summarize([3, 1, 2])).toEqual({ n: 3, median: 2, p95: 3, max: 3 });
  });
  it('bisectRate finds the threshold', async () => {
    const r = await bisectRate(async (x: number) => x <= 7.3, 1, 20, 0.1);
    expect(r.best).toBeGreaterThan(7.2);
    expect(r.best).toBeLessThanOrEqual(7.3);
  });
  it('bisectRate returns hi when it passes and null when nothing passes', async () => {
    expect((await bisectRate(async () => true, 1, 4, 0.1)).best).toBe(4);
    expect((await bisectRate(async () => false, 1, 4, 0.5)).best).toBeNull();
  });
  it('runPasses', () => {
    expect(runPasses({ rtfMean: 0.9, blocksLost: 0, blocksLate: 0 })).toBe(true);
    expect(runPasses({ rtfMean: 1, blocksLost: 0, blocksLate: 0 })).toBe(false);
    expect(runPasses({ rtfMean: 0.5, blocksLost: 1, blocksLate: 0 })).toBe(false);
    expect(runPasses({ rtfMean: 0.5, blocksLost: 0, blocksLate: 2 })).toBe(false);
  });
});
