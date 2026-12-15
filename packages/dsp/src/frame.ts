import { DspError, type IqData, type IqFormat, type IqFrame, type StreamEvent } from '@rftk/dsp-types';

const MAX_U64 = (1n << 64n) - 1n;

function expectedType(format: IqFormat): { ctor: new (...a: never[]) => IqData; name: string } {
  switch (format) {
    case 'cf32':
      return { ctor: Float32Array, name: 'Float32Array' };
    case 'cs16':
      return { ctor: Int16Array, name: 'Int16Array' };
    case 'cs8':
      return { ctor: Int8Array, name: 'Int8Array' };
    case 'cu8':
      return { ctor: Uint8Array, name: 'Uint8Array' };
  }
}

const EVENT_KINDS = new Set(['loss', 'seek', 'retune', 'gain-change', 'rate-change', 'end']);

/** Rejects a malformed frame before any state changes. Returns the validated sample count. */
export function validateFrame(format: IqFormat, frame: IqFrame): number {
  if (typeof frame !== 'object' || frame === null) throw new DspError('MalformedFrame', 'frame must be an object');
  const t = expectedType(format);
  if (!(frame.data instanceof (t.ctor as unknown as typeof Uint8Array)))
    throw new DspError('MalformedFrame', `format ${format} needs ${t.name} data`);
  if (frame.data.length === 0) throw new DspError('MalformedFrame', 'empty frame');
  if (frame.data.length % 2 !== 0) throw new DspError('MalformedFrame', 'data length must be even (interleaved I,Q)');
  if (!Number.isInteger(frame.count) || frame.count !== frame.data.length / 2)
    throw new DspError('MalformedFrame', `count ${String(frame.count)} does not equal data.length / 2`);
  if (typeof frame.startSample !== 'bigint') throw new DspError('MalformedFrame', 'startSample must be a bigint');
  if (frame.startSample < 0n || frame.startSample + BigInt(frame.count) > MAX_U64)
    throw new DspError('MalformedFrame', 'startSample outside the u64 range');
  if (frame.events !== undefined) {
    if (!Array.isArray(frame.events)) throw new DspError('MalformedFrame', 'events must be an array');
    for (const e of frame.events as StreamEvent[]) {
      if (typeof e !== 'object' || e === null || !EVENT_KINDS.has(e.kind))
        throw new DspError('MalformedFrame', `unknown event kind '${String((e as { kind?: unknown })?.kind)}'`);
      if (e.kind === 'loss' && e.count === 'known' && (typeof e.lostSamples !== 'bigint' || e.lostSamples < 0n))
        throw new DspError('MalformedFrame', 'known loss needs a non-negative bigint lostSamples');
      if (e.kind === 'seek' && typeof e.toSample !== 'bigint') throw new DspError('MalformedFrame', 'seek needs a bigint toSample');
    }
  }
  return frame.count;
}
