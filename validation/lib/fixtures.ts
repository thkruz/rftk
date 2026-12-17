/**
 * Validation fixture loader and case recorder.
 *
 * A fixture is a JSON document ("rftk-fixture/1") with provenance metadata, a declared column list with
 * units, and rows keyed by their source row. The loader refuses anything malformed: wrong schema,
 * missing or duplicate columns, unit changes, missing values, non-finite numbers or a row count that
 * differs from the declared count. Missing data therefore fails loudly instead of producing a vacuous pass.
 */
import { PRIVATE_ABSENT, readPrivateFile } from './private-data';

export interface FixtureColumn {
  key: string;
  unit: string;
  column: string;
}

export interface FixtureRow {
  sourceRow: number;
  column?: string;
  values: Record<string, number>;
}

export interface FixtureMeta {
  sourceId: string;
  edition: string;
  sha256: string;
  extractor: string;
  expectedRowCount: number;
  model: string;
  method: string;
  sheet: string;
  edition_match: 'same-edition' | 'cross-edition';
  inputs: string[];
  outputs: string[];
  [extra: string]: unknown;
}

export interface Fixture {
  file: string;
  meta: FixtureMeta;
  columns: FixtureColumn[];
  rows: FixtureRow[];
  /** Fixtures are ITU-derived and kept in the private validation data (see private-data.ts). */
  data: 'private';
}

export class FixtureError extends Error {}

/** Parse and validate a fixture document. `expectedUnits` pins the unit of every column the test relies on. */
export function parseFixture(file: string, doc: unknown, expectedUnits: Record<string, string>): Fixture {
  const fail = (msg: string): never => {
    throw new FixtureError(`${file}: ${msg}`);
  };
  if (typeof doc !== 'object' || doc === null) fail('not an object');
  const d = doc as Record<string, unknown>;
  if (d.schema !== 'rftk-fixture/1') fail(`unsupported schema ${String(d.schema)}`);
  const meta = d.meta as FixtureMeta;
  const columns = d.columns as FixtureColumn[];
  const rows = d.rows as FixtureRow[];
  if (!meta || !Array.isArray(columns) || !Array.isArray(rows)) fail('missing meta, columns or rows');
  for (const k of ['sourceId', 'edition', 'sha256', 'model', 'method', 'sheet'] as const) {
    if (typeof meta[k] !== 'string' || meta[k] === '') fail(`meta.${k} missing`);
  }
  const keys = new Set<string>();
  for (const c of columns) {
    if (keys.has(c.key)) fail(`duplicate column ${c.key}`);
    keys.add(c.key);
  }
  for (const [key, unit] of Object.entries(expectedUnits)) {
    const col = columns.find((c) => c.key === key);
    if (!col) fail(`missing column ${key}`);
    else if (col.unit !== unit) fail(`column ${key} unit is "${col.unit}", test expects "${unit}"`);
  }
  if (rows.length !== meta.expectedRowCount) fail(`row count ${rows.length} != declared ${meta.expectedRowCount}`);
  if (rows.length === 0) fail('no rows');
  for (const r of rows) {
    for (const c of columns) {
      const v = r.values?.[c.key];
      if (typeof v !== 'number' || !Number.isFinite(v)) fail(`row ${r.sourceRow} column ${c.key} is not a finite number`);
    }
  }
  return { file, meta, columns, rows, data: 'private' };
}

/**
 * Load a fixture from the private validation data (relative path as in the former validation/fixtures tree).
 * When private data is absent returns an empty placeholder so that test collection can finish; tests that use it
 * must be gated with `describe.skipIf(PRIVATE_ABSENT)` and never run against the placeholder.
 */
export function loadFixture(relPath: string, expectedUnits: Record<string, string>, expectedRows?: number): Fixture {
  if (PRIVATE_ABSENT) {
    const meta = {
      sourceId: 'private-unavailable',
      edition: '',
      sha256: '',
      extractor: '',
      expectedRowCount: 0,
      model: '',
      method: '',
      sheet: '',
      edition_match: 'same-edition',
      inputs: [],
      outputs: [],
    } as FixtureMeta;
    const columns = Object.entries(expectedUnits).map(([key, unit]) => ({ key, unit, column: '' }));
    return { file: relPath, meta, columns, rows: [], data: 'private' };
  }
  const fx = parseFixture(relPath, JSON.parse(readPrivateFile(`validation/fixtures/${relPath}`).toString('utf8')), expectedUnits);
  if (expectedRows !== undefined && fx.rows.length !== expectedRows) {
    throw new FixtureError(`${relPath}: expected ${expectedRows} rows, found ${fx.rows.length}`);
  }
  return fx;
}

/** Key of the complete input tuple (all declared inputs), for counting distinct cases. */
export function inputKey(fx: Fixture, row: FixtureRow): string {
  return fx.meta.inputs.map((k) => `${k}=${row.values[k]}`).join('|');
}

/** Detect rows with identical inputs but different expected outputs. */
export function conflictingExpectations(fx: Fixture): string[] {
  const seen = new Map<string, FixtureRow>();
  const conflicts: string[] = [];
  for (const row of fx.rows) {
    const key = inputKey(fx, row);
    const prev = seen.get(key);
    if (!prev) {
      seen.set(key, row);
      continue;
    }
    for (const out of fx.meta.outputs) {
      if (prev.values[out] !== row.values[out]) conflicts.push(`rows ${prev.sourceRow}/${row.sourceRow} ${out}`);
    }
  }
  return conflicts;
}

export function distinctInputs(fx: Fixture): number {
  return new Set(fx.rows.map((r) => inputKey(fx, r))).size;
}

// ---------------------------------------------------------------------------------------------
// Case results, collected for the accuracy report.

export type EvidenceClass =
  | 'published-vector'
  | 'independent-benchmark'
  | 'analytical-limit'
  | 'physical-property'
  | 'cross-edition-regression'
  | 'manufacturer-datasheet';

export interface CaseResult {
  caseId: string;
  model: string;
  output: string;
  unit: string;
  sourceId: string;
  edition: string;
  locator: string;
  inputKey: string;
  evidence: EvidenceClass;
  expected: number;
  actual: number;
  absError: number;
  relError: number | null;
  tolAbs: number;
  tolRel: number;
  pass: boolean;
  domain: Record<string, number | string>;
  /** Set when the expected value comes from the private validation data. */
  data?: 'private';
}

export interface Tolerance {
  abs: number;
  rel?: number;
  /** Why this tolerance: source precision, floating-point analysis, etc. Required. */
  why: string;
}

export function compare(expected: number, actual: number, tol: Tolerance): { absError: number; relError: number | null; pass: boolean } {
  const absError = actual - expected;
  const relError = expected !== 0 ? absError / Math.abs(expected) : null;
  const limit = Math.max(tol.abs, (tol.rel ?? 0) * Math.abs(expected));
  return { absError, relError, pass: Number.isFinite(actual) && Math.abs(absError) <= limit };
}
