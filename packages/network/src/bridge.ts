/** Bridge from a full trace to the existing two-port S-parameter maths of rftk. Nothing is inferred. */

import { RftkDomainError } from '../../../src/core/validate';
import { cascadeS, type TwoPortS } from '../../../src/link/two-port-sparam';
import { sampleAt } from './measure';
import { createNetworkTrace } from './trace';
import { CHANNELS, type Channel, type Complex, type NetworkTrace } from './types';

function fail(message: string): never {
  throw new RftkDomainError(`network: ${message}`);
}

/**
 * The four-term S matrix at an exact sample, for use with `sToAbcd`, `cascadeS` and the other two-port functions. All
 * four channels must be present and the point valid. s12 is never taken from s21, s22 never from s11, and no symmetry or
 * reciprocity is assumed: a partial trace throws.
 */
export function twoPortSAt(trace: NetworkTrace, frequencyHz: number): TwoPortS {
  if (trace.portCount !== 2) fail('a one-port trace has no two-port S matrix');
  const missing = CHANNELS.filter((c) => !trace.presentChannels.includes(c));
  if (missing.length > 0)
    fail(`two-port bridge needs all four channels; absent: ${missing.join(', ')} (no symmetry or reciprocity is assumed)`);
  return {
    s11: sampleAt(trace, 's11', frequencyHz),
    s12: sampleAt(trace, 's12', frequencyHz),
    s21: sampleAt(trace, 's21', frequencyHz),
    s22: sampleAt(trace, 's22', frequencyHz),
  };
}

/**
 * Cascade of two full two-port traces (port 2 of `first` joins port 1 of `second`) through the chain matrices of
 * `cascadeS`. Both traces need identical frequency grids (exact equality), the same reference impedance, all four
 * channels and no invalid points; otherwise it throws. The result is a full two-port trace.
 */
export function cascadeTraces(first: NetworkTrace, second: NetworkTrace): NetworkTrace {
  if (first.referenceOhms !== second.referenceOhms) fail('cascade needs equal reference impedances');
  const f = first.frequenciesHz;
  if (f.length !== second.frequenciesHz.length || f.some((x, i) => x !== second.frequenciesHz[i]))
    fail('cascade needs identical frequency grids');
  const out: { [C in Channel]: Complex[] } = { s11: [], s21: [], s12: [], s22: [] };
  for (let i = 0; i < f.length; i++) {
    const a = twoPortSAt(first, f[i] as number);
    const b = twoPortSAt(second, f[i] as number);
    const s = cascadeS({ stages: [a, b], z0: first.referenceOhms });
    out.s11.push(s.s11);
    out.s21.push(s.s21);
    out.s12.push(s.s12);
    out.s22.push(s.s22);
  }
  return createNetworkTrace({
    frequenciesHz: [...f],
    referenceOhms: first.referenceOhms,
    portCount: 2,
    presentChannels: CHANNELS,
    channels: out,
    channelsDeclared: first.channelsDeclared && second.channelsDeclared,
  });
}
