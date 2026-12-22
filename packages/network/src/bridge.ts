/** Bridge from a full trace to the existing two-port S-parameter maths of rftk. Nothing is inferred. */

import { RftkDomainError } from '../../../src/core/validate';
import { cascadeS, type TwoPortS } from '../../../src/link/two-port-sparam';
import { sampleAt } from './measure';
import { createNetworkTrace, requireNetworkTrace } from './trace';
import { CHANNELS, type Channel, type Complex, type NetworkTrace } from './types';

function fail(message: string): never {
  throw new RftkDomainError(`network: ${message}`);
}

/** The four-term S matrix of `twoPortSAt` together with the reference impedance it is referred to (pass it as `z0`). */
export interface TwoPortSSample extends TwoPortS {
  readonly referenceOhms: number;
}

/**
 * The four-term S matrix at an exact sample, for use with `sToAbcd`, `cascadeS` and the other two-port functions, with
 * the trace's reference impedance in `referenceOhms` so the caller cannot forget `z0`. All four channels must be present
 * AND declared measured (`channelsDeclared`): a trace whose columns are only filler (for example the zero S12 and S22 of a
 * one-path instrument read without `measuredChannels`) is refused. s12 is never taken from s21, s22 never from s11, and
 * no symmetry or reciprocity is assumed: a partial trace throws. The point must be valid.
 */
export function twoPortSAt(trace: NetworkTrace, frequencyHz: number): TwoPortSSample {
  requireNetworkTrace(trace);
  if (trace.portCount !== 2) fail('a one-port trace has no two-port S matrix');
  const missing = CHANNELS.filter((c) => !trace.presentChannels.includes(c));
  if (missing.length > 0)
    fail(`two-port bridge needs all four channels; absent: ${missing.join(', ')} (no symmetry or reciprocity is assumed)`);
  if (!trace.channelsDeclared)
    fail(
      'two-port bridge needs channels declared as measured (channelsDeclared is false): read the file with measuredChannels naming all four channels, or build the trace with channelsDeclared: true; undeclared columns may be filler zeros',
    );
  return {
    referenceOhms: trace.referenceOhms,
    s11: sampleAt(trace, 's11', frequencyHz),
    s12: sampleAt(trace, 's12', frequencyHz),
    s21: sampleAt(trace, 's21', frequencyHz),
    s22: sampleAt(trace, 's22', frequencyHz),
  };
}

/**
 * Cascade of two full two-port traces (port 2 of `first` joins port 1 of `second`) through the chain matrices of
 * `cascadeS`. Both traces need identical frequency grids (exact equality), the same reference impedance, all four
 * channels declared measured (see `twoPortSAt`) and no invalid points; otherwise it throws. The result is a full,
 * declared two-port trace.
 */
export function cascadeTraces(first: NetworkTrace, second: NetworkTrace): NetworkTrace {
  requireNetworkTrace(first);
  requireNetworkTrace(second);
  if (first.referenceOhms !== second.referenceOhms) fail('cascade needs equal reference impedances');
  const f = first.frequenciesHz;
  if (f.length !== second.frequenciesHz.length || f.some((x, i) => x !== second.frequenciesHz[i]))
    fail('cascade needs identical frequency grids');
  const out: { [C in Channel]: Complex[] } = { s11: [], s21: [], s12: [], s22: [] };
  for (let i = 0; i < f.length; i++) {
    const a = twoPortSAt(first, f[i] as number);
    const b = twoPortSAt(second, f[i] as number);
    const s = cascadeS({
      stages: [
        { s11: a.s11, s12: a.s12, s21: a.s21, s22: a.s22 },
        { s11: b.s11, s12: b.s12, s21: b.s21, s22: b.s22 },
      ],
      z0: first.referenceOhms,
    });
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
    channelsDeclared: true, // twoPortSAt above refused any undeclared input
  });
}
