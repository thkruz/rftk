/**
 * Native, schema-versioned JSON form of a trace (`rftk.network-trace/1`). Unlike Touchstone it holds partial traces
 * (for example forward-only s11 and s21), validity flags and the declared-channels flag, and it keeps absent
 * distinct from zero: an absent channel has no key and is not listed in `presentChannels`.
 *
 * Layout: { schema, referenceOhms, portCount, presentChannels, channelsDeclared, frequenciesHz: number[],
 * channels: { s11?: [re, im][], ... }, invalid?: [{ index, reason }], orientation?: { s11?: 1|2, ... } }.
 * The parser treats the text as untrusted: every object level is checked against an allow-list of keys, so an
 * unknown field (including `__proto__`, `command`, `script`) is refused, never ignored.
 */
import { RftkDomainError } from '../../../src/core/validate';
import { requireBoundedText } from './text';
import { createNetworkTrace, NETWORK_MAX_POINTS, requireNetworkTrace } from './trace';
import { CHANNELS, type Channel, type Complex, type DrivenPort, type NetworkTrace, type PointValidity } from './types';

export const NETWORK_TRACE_SCHEMA = 'rftk.network-trace/1';

const TOP_KEYS = [
  'schema',
  'referenceOhms',
  'portCount',
  'presentChannels',
  'channelsDeclared',
  'frequenciesHz',
  'channels',
  'invalid',
  'orientation',
];

function fail(message: string): never {
  throw new RftkDomainError(`network trace JSON: ${message}`);
}

function record(what: string, x: unknown): Record<string, unknown> {
  if (typeof x !== 'object' || x === null || Array.isArray(x)) fail(`${what} must be an object`);
  return x as Record<string, unknown>;
}

function onlyKeys(what: string, o: Record<string, unknown>, allowed: readonly string[]): void {
  for (const key of Object.keys(o)) {
    if (!allowed.includes(key)) fail(`unknown field "${key.length > 40 ? `${key.slice(0, 40)}...` : key}" in ${what}`);
  }
}

/** Serialises a trace to the native JSON text (two-space indent). */
export function serializeNetworkTrace(trace: NetworkTrace): string {
  requireNetworkTrace(trace);
  const channels: Record<string, [number, number][]> = {};
  for (const c of trace.presentChannels) {
    channels[c] = (trace.channels[c] as readonly Complex[]).map((v): [number, number] => [v.re, v.im]);
  }
  const invalid: { index: number; reason: string }[] = [];
  trace.validity.forEach((v, index) => {
    if (v.valid === false) invalid.push({ index, reason: v.reason });
  });
  const doc: Record<string, unknown> = {
    schema: NETWORK_TRACE_SCHEMA,
    referenceOhms: trace.referenceOhms,
    portCount: trace.portCount,
    presentChannels: trace.presentChannels,
    channelsDeclared: trace.channelsDeclared,
    frequenciesHz: trace.frequenciesHz,
    channels,
    orientation: trace.orientation,
  };
  if (invalid.length > 0) doc.invalid = invalid;
  return JSON.stringify(doc, null, 2);
}

/**
 * Parses and fully validates the native JSON text. A document without `channelsDeclared` is undeclared (`false`): the
 * document did not say the channels were measured. Throws `RftkDomainError`. Same size and point limits as the Touchstone reader. */
export function parseNetworkTraceJson(text: string): NetworkTrace {
  const body = requireBoundedText('network trace JSON', text);
  let parsed: unknown;
  try {
    parsed = JSON.parse(body);
  } catch {
    return fail('not valid JSON');
  }
  const top = record('document', parsed);
  onlyKeys('document', top, TOP_KEYS);
  if (top.schema !== NETWORK_TRACE_SCHEMA) fail(`unsupported schema ${JSON.stringify(top.schema)}; expected ${NETWORK_TRACE_SCHEMA}`);
  for (const key of ['referenceOhms', 'portCount', 'presentChannels', 'frequenciesHz', 'channels']) {
    if (!(key in top)) fail(`missing field ${key}`);
  }
  const freqs = top.frequenciesHz;
  if (!Array.isArray(freqs)) fail('frequenciesHz must be an array');
  if (freqs.length > NETWORK_MAX_POINTS) fail(`${freqs.length} points exceeds the limit of ${NETWORK_MAX_POINTS}`);

  const chIn = record('channels', top.channels);
  onlyKeys('channels', chIn, CHANNELS);
  const channels: { [C in Channel]?: Complex[] } = {};
  for (const c of CHANNELS) {
    if (!(c in chIn)) continue;
    const arr = chIn[c];
    if (!Array.isArray(arr)) fail(`channel ${c} must be an array`);
    if (arr.length > NETWORK_MAX_POINTS) fail(`channel ${c} exceeds the point limit`);
    channels[c] = arr.map((p: unknown, i: number) => {
      if (!Array.isArray(p) || p.length !== 2) return fail(`${c}[${i}] must be a [re, im] pair`);
      return { re: p[0] as number, im: p[1] as number };
    });
  }

  let validity: PointValidity[] | undefined;
  if (top.invalid !== undefined) {
    if (!Array.isArray(top.invalid)) fail('invalid must be an array');
    validity = freqs.map(() => ({ valid: true as const }));
    const seen = new Set<number>();
    for (const item of top.invalid as unknown[]) {
      const o = record('invalid entry', item);
      onlyKeys('invalid entry', o, ['index', 'reason']);
      const index = o.index;
      if (typeof index !== 'number' || !Number.isInteger(index) || index < 0 || index >= freqs.length)
        fail('invalid entry index is out of range');
      if (seen.has(index)) fail(`invalid entry ${index} is listed twice`);
      seen.add(index);
      validity[index] = { valid: false, reason: o.reason as string };
    }
  }

  let orientation: { [C in Channel]?: DrivenPort } | undefined;
  if (top.orientation !== undefined) {
    const o = record('orientation', top.orientation);
    onlyKeys('orientation', o, CHANNELS);
    orientation = o as { [C in Channel]?: DrivenPort };
  }
  if (top.channelsDeclared !== undefined && typeof top.channelsDeclared !== 'boolean') fail('channelsDeclared must be a boolean');

  return createNetworkTrace({
    frequenciesHz: freqs as number[],
    referenceOhms: top.referenceOhms as number,
    portCount: top.portCount as 1 | 2,
    presentChannels: top.presentChannels as Channel[],
    channels,
    ...(validity === undefined ? {} : { validity }),
    ...(orientation === undefined ? {} : { orientation }),
    ...(top.channelsDeclared === undefined ? {} : { channelsDeclared: top.channelsDeclared as boolean }),
  });
}
