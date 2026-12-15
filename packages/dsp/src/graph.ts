import { DspError, GRAPH_SCHEMA, type GraphSpec, stringifyJson } from '@rftk/dsp-types';
import { sha256Text } from './sha256.js';

/** Canonical JSON: keys sorted, bigint tagged, NaN/Infinity rejected, undefined dropped. Numbers use shortest round-trip form. */
export function canonicalJson(value: unknown): string {
  const sort = (v: unknown): unknown => {
    if (Array.isArray(v)) return v.map(sort);
    if (v instanceof Float64Array || v instanceof Float32Array) return Array.from(v);
    if (typeof v === 'object' && v !== null) {
      const o: Record<string, unknown> = {};
      for (const k of Object.keys(v).sort()) {
        const x = (v as Record<string, unknown>)[k];
        if (x !== undefined) o[k] = sort(x);
      }
      return o;
    }
    return v;
  };
  return stringifyJson(sort(value));
}

export function serializeGraph(spec: GraphSpec): string {
  return canonicalJson(spec);
}
export function graphHash(spec: GraphSpec): string {
  return sha256Text(serializeGraph(spec));
}

const TOP = new Set(['schema', 'blocks', 'edges', 'outputs', 'options', 'seeds']);
const BLOCK_FIELDS: Record<string, readonly string[]> = {
  convert: ['id', 'kind'],
  'nco-mix': ['id', 'kind', 'freqHz', 'phaseRad'],
  fir: ['id', 'kind', 'taps', 'decimation', 'precision'],
  spectrum: ['id', 'kind', 'size', 'window', 'averaging', 'detector'],
};

/** Parses and structurally validates a serialised graph: schema version, no unknown fields, closed block set. */
export function parseGraph(json: string): GraphSpec {
  let v: unknown;
  try {
    v = JSON.parse(json);
  } catch (e) {
    throw new DspError('InvalidGraph', `graph is not valid JSON: ${(e as Error).message}`);
  }
  if (typeof v !== 'object' || v === null || Array.isArray(v)) throw new DspError('InvalidGraph', 'graph must be an object');
  const g = v as Record<string, unknown>;
  if (g.schema !== GRAPH_SCHEMA) throw new DspError('InvalidGraph', `unsupported graph schema ${String(g.schema)}; need ${GRAPH_SCHEMA}`);
  for (const k of Object.keys(g)) if (!TOP.has(k)) throw new DspError('InvalidGraph', `unknown graph field '${k}'`);
  if (!Array.isArray(g.blocks) || !Array.isArray(g.edges) || !Array.isArray(g.outputs))
    throw new DspError('InvalidGraph', 'blocks, edges and outputs must be arrays');
  for (const b of g.blocks as Array<Record<string, unknown>>) {
    const allowed = BLOCK_FIELDS[String(b?.kind)];
    if (!allowed) throw new DspError('InvalidGraph', `unsupported block kind '${String(b?.kind)}'`, String(b?.id));
    for (const k of Object.keys(b))
      if (!allowed.includes(k)) throw new DspError('InvalidGraph', `unknown field '${k}' on ${String(b.kind)} block`, String(b.id));
  }
  return g as unknown as GraphSpec;
}
