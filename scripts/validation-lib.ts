/**
 * Shared code for the validation matrix gate (scripts/validation-gate.ts) and the MATRIX.md generator
 * (scripts/matrix-md.ts). See docs/validation/README.md.
 *
 * Which exports need a row: every value export of the entry module that is a function or a constant
 * (including arrow-function consts and arrays). Excluded: types, interfaces, type aliases (no math) and
 * classes (RftkDomainError is an error type, not mathematics). Anything else that is a value (enum,
 * namespace) is treated like a constant and needs a row.
 */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import ts from 'typescript';

export interface ExportInfo {
  name: string;
  module: string;
}

/** Lists the value exports (functions and constants) of `entry`, resolved through the type checker. */
export function enumerateExports(root: string, entry: string): ExportInfo[] {
  const options: ts.CompilerOptions = {
    target: ts.ScriptTarget.ES2022,
    module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.Bundler,
    strict: true,
    skipLibCheck: true,
    noEmit: true,
    types: [],
  };
  const entryPath = join(root, entry);
  const program = ts.createProgram([entryPath], options);
  const checker = program.getTypeChecker();
  const source = program.getSourceFile(entryPath);
  if (!source) throw new Error(`cannot read entry ${entryPath}`);
  const moduleSymbol = checker.getSymbolAtLocation(source);
  if (!moduleSymbol) throw new Error(`${entry} has no exports`);
  const out: ExportInfo[] = [];
  for (const exported of checker.getExportsOfModule(moduleSymbol)) {
    let symbol = exported;
    if (symbol.flags & ts.SymbolFlags.Alias) symbol = checker.getAliasedSymbol(symbol);
    if (symbol.flags & ts.SymbolFlags.Class) continue;
    if (!(symbol.flags & ts.SymbolFlags.Value)) continue;
    const decl = symbol.declarations?.[0];
    const file = decl ? decl.getSourceFile().fileName : entryPath;
    const rel = file.replace(/\\/gu, '/').replace(`${root.replace(/\\/gu, '/')}/`, '');
    out.push({ name: exported.name, module: rel });
  }
  return out.sort((a, b) => a.name.localeCompare(b.name));
}

type Json = unknown;
interface SchemaNode {
  type?: string | string[];
  enum?: Json[];
  required?: string[];
  properties?: Record<string, SchemaNode>;
  additionalProperties?: boolean;
  items?: SchemaNode;
  minLength?: number;
  $ref?: string;
}

function typeOf(v: Json): string {
  if (v === null) return 'null';
  if (Array.isArray(v)) return 'array';
  if (typeof v === 'number') return Number.isInteger(v) ? 'integer' : 'number';
  return typeof v;
}

/** Minimal JSON Schema validator for the subset the matrix schema uses. Returns error strings. */
export function validateSchema(schema: Record<string, unknown>, data: Json): string[] {
  const defs = (schema.$defs ?? {}) as Record<string, SchemaNode>;
  const errors: string[] = [];
  const walk = (node: SchemaNode, value: Json, at: string): void => {
    if (node.$ref) {
      const target = defs[node.$ref.replace('#/$defs/', '')];
      if (!target) {
        errors.push(`${at}: unresolved ${node.$ref}`);
        return;
      }
      walk(target, value, at);
      return;
    }
    if (node.type) {
      const allowed = Array.isArray(node.type) ? node.type : [node.type];
      const actual = typeOf(value);
      const ok = allowed.some((t) => t === actual || (t === 'number' && actual === 'integer'));
      if (!ok) {
        errors.push(`${at}: expected ${allowed.join('|')}, got ${actual}`);
        return;
      }
    }
    if (node.enum && !node.enum.includes(value as never))
      errors.push(`${at}: ${JSON.stringify(value)} not in ${JSON.stringify(node.enum)}`);
    if (node.minLength !== undefined && typeof value === 'string' && value.length < node.minLength)
      errors.push(`${at}: shorter than ${node.minLength}`);
    if (Array.isArray(value) && node.items) {
      for (const [i, v] of value.entries()) walk(node.items, v, `${at}[${i}]`);
    }
    if (value && typeof value === 'object' && !Array.isArray(value)) {
      const obj = value as Record<string, Json>;
      for (const key of node.required ?? []) if (!(key in obj)) errors.push(`${at}: missing required "${key}"`);
      if (node.properties) {
        for (const [k, v] of Object.entries(obj)) {
          const child = node.properties[k];
          if (child) walk(child, v, `${at}.${k}`);
          else if (node.additionalProperties === false) errors.push(`${at}: unexpected property "${k}"`);
        }
      }
    }
  };
  walk(schema as SchemaNode, data, '$');
  return errors;
}

export interface EvidenceEntry {
  testFile: string | null;
  testName: string;
  class: 'published' | 'analytical' | 'regression';
  origin: string;
}
export interface MatrixRow {
  id: string;
  kind: 'export' | 'missing';
  export?: string;
  module?: string;
  area: string;
  quantity: string;
  units: string | null;
  source: { publication: string; revision: string; section: string; equation: string };
  status: 'Verified' | 'Implemented' | 'Unverified' | 'Missing' | 'Policy';
  evidence: EvidenceEntry[];
  tolerance: { value: string; justification: string };
  consumerRequest?: string;
  [k: string]: unknown;
}
export interface Matrix {
  rows: MatrixRow[];
}

export interface GateOptions {
  root: string;
  entry?: string;
  matrixPath?: string;
  schemaPath?: string;
  mdPath?: string;
  /** Skip the MATRIX.md freshness check (fixtures). */
  checkMd?: boolean;
}

/** Runs every gate check. An empty result means the matrix passes. */
export function checkMatrix(opts: GateOptions): string[] {
  const root = opts.root;
  const matrixPath = opts.matrixPath ?? join(root, 'docs/validation/matrix.json');
  const schemaPath = opts.schemaPath ?? join(root, 'docs/validation/matrix.schema.json');
  const mdPath = opts.mdPath ?? join(root, 'docs/validation/MATRIX.md');
  const errors: string[] = [];

  const matrix = JSON.parse(readFileSync(matrixPath, 'utf8')) as Matrix;
  const schema = JSON.parse(readFileSync(schemaPath, 'utf8')) as Record<string, unknown>;
  const schemaErrors = validateSchema(schema, matrix);
  for (const e of schemaErrors) errors.push(`schema: ${e}`);
  if (schemaErrors.length) return errors; // later checks assume a valid shape

  const exports = enumerateExports(root, opts.entry ?? 'src/index.ts');
  const exportNames = new Set(exports.map((e) => e.name));
  const rowsByExport = new Map<string, MatrixRow[]>();
  const ids = new Set<string>();

  for (const row of matrix.rows) {
    if (ids.has(row.id)) errors.push(`${row.id}: duplicate row id`);
    ids.add(row.id);
    if (row.kind === 'export') {
      if (!row.export) {
        errors.push(`${row.id}: kind "export" needs an "export" name`);
        continue;
      }
      if (row.status === 'Missing') errors.push(`${row.id}: an export row cannot have status Missing`);
      if (!exportNames.has(row.export)) errors.push(`${row.id}: names export "${row.export}" which src does not export`);
      const list = rowsByExport.get(row.export) ?? [];
      list.push(row);
      rowsByExport.set(row.export, list);
    } else {
      if (row.export) errors.push(`${row.id}: Missing rows carry no "export"`);
      if (row.status !== 'Missing') errors.push(`${row.id}: kind "missing" needs status Missing`);
    }

    if (row.status !== 'Policy' && !row.source.publication.trim()) errors.push(`${row.id}: source.publication is empty`);

    if (row.status === 'Verified' && !row.evidence.some((e) => e.class === 'published' || e.class === 'analytical'))
      errors.push(`${row.id}: Verified but no evidence of class published or analytical`);

    for (const ev of row.evidence) {
      if (ev.testFile === null) {
        if (!ev.origin.trim()) errors.push(`${row.id}: evidence without a test file needs an origin`);
        continue;
      }
      const file = join(root, ev.testFile);
      if (!existsSync(file)) errors.push(`${row.id}: evidence file ${ev.testFile} does not exist`);
      else if (ev.testName && !readFileSync(file, 'utf8').includes(ev.testName))
        errors.push(`${row.id}: test name "${ev.testName}" not found in ${ev.testFile}`);
    }
  }

  for (const e of exports) if (!rowsByExport.has(e.name)) errors.push(`export ${e.name} (${e.module}) has no matrix row`);

  if (opts.checkMd !== false) {
    if (!existsSync(mdPath)) errors.push('MATRIX.md is missing (run pnpm matrix:md)');
    else if (readFileSync(mdPath, 'utf8') !== renderMatrixMd(matrix)) errors.push('MATRIX.md is out of date (run pnpm matrix:md)');
  }
  return errors;
}

const STATUSES = ['Verified', 'Implemented', 'Unverified', 'Missing', 'Policy'] as const;

const cell = (s: string, max = 140): string => {
  const t = s.replace(/\s+/gu, ' ').replace(/\|/gu, '\\|').trim();
  return t.length > max ? `${t.slice(0, max - 1)}…` : t;
};

/** Renders MATRIX.md from the matrix (deterministic; the gate compares the file byte for byte). */
export function renderMatrixMd(matrix: Matrix): string {
  const rows = matrix.rows;
  const areas = [...new Set(rows.map((r) => r.area))].sort();
  const out: string[] = [];
  out.push('# rftk validation matrix', '');
  out.push('Generated from `matrix.json` by `pnpm matrix:md`. Do not edit by hand. See [README.md](README.md) for the rules,');
  out.push('the status definitions and how to add a row.', '');
  out.push('## Summary by status and area', '');
  out.push(`| Area | ${STATUSES.join(' | ')} | Total |`, `| --- | ${STATUSES.map(() => '---:').join(' | ')} | ---: |`);
  const total: Record<string, number> = {};
  for (const a of areas) {
    const inArea = rows.filter((r) => r.area === a);
    const counts = STATUSES.map((s) => inArea.filter((r) => r.status === s).length);
    STATUSES.forEach((s, i) => {
      total[s] = (total[s] ?? 0) + (counts[i] ?? 0);
    });
    out.push(`| ${a} | ${counts.join(' | ')} | ${inArea.length} |`);
  }
  out.push(`| **All** | ${STATUSES.map((s) => total[s] ?? 0).join(' | ')} | ${rows.length} |`, '');
  const exportRows = rows.filter((r) => r.kind === 'export').length;
  out.push(
    `${exportRows} rows cover exports of \`src/index.ts\`; ${rows.length - exportRows} are Missing rows (mathematics rftk should have, keyed by a proposed id).`,
    '',
  );
  for (const a of areas) {
    out.push(`## ${a}`, '');
    out.push('| Export or id | Quantity | Units | Status | Source | Evidence (published / analytical / regression) | Tolerance |');
    out.push('| --- | --- | --- | --- | --- | --- | --- |');
    const inArea = rows
      .filter((r) => r.area === a)
      .sort((x, y) => (x.kind === y.kind ? (x.export ?? x.id).localeCompare(y.export ?? y.id) : x.kind === 'export' ? -1 : 1));
    for (const r of inArea) {
      const n = (c: string) => r.evidence.filter((e) => e.class === c).length;
      const ev = r.status === 'Policy' || r.status === 'Missing' ? '' : `${n('published')} / ${n('analytical')} / ${n('regression')}`;
      const name = r.kind === 'export' ? `\`${r.export}\`` : `${r.id}${r.consumerRequest ? ' (SignalRange request)' : ''}`;
      out.push(
        `| ${name} | ${cell(r.quantity, 90)} | ${cell(r.units ?? '', 20)} | ${r.status} | ${cell(r.source.publication, 90)} | ${ev} | ${cell(r.tolerance.value, 60)} |`,
      );
    }
    out.push('');
  }
  return `${out.join('\n')}\n`;
}
