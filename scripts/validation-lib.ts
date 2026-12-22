/**
 * Shared code for the validation matrix gate (scripts/validation-gate.ts) and the MATRIX.md generator
 * (scripts/matrix-md.ts). See docs/validation/README.md.
 *
 * Which exports need a row: every value export of the entry module that is a function or a constant
 * (including arrow-function consts and arrays). Excluded: types, interfaces, type aliases (no math) and
 * classes (RftkDomainError is an error type, not mathematics). Anything else that is a value (enum,
 * namespace) is treated like a constant and needs a row.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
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

export interface TestCase {
  /** Describe chain, outermost first. */
  path: string[];
  title: string;
  line: number;
  /** Runs only when private validation data is configured: gated by `skipIf(PRIVATE_ABSENT)` (see docs/validation/PRIVATE-VALIDATION.md). */
  privateGated: boolean;
}
export interface TestFileScan {
  /** Runnable tests with a literal title: not skipped, not todo, not inside a skipped describe. */
  tests: TestCase[];
  /** `.only` anywhere in the file (it would silently disable the rest of the suite). */
  only: string[];
}

const TEST_FNS = new Set(['it', 'test']);
const SUITE_FNS = new Set(['describe', 'suite']);
const SKIP_MODS = new Set(['skip', 'todo', 'skipIf', 'runIf', 'fails']);

function literalText(node: ts.Node | undefined): string | null {
  if (!node) return null;
  if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) return node.text;
  return null;
}

/** Resolves `it`, `it.concurrent`, `describe.skip`, `xit` ... to a base name and modifiers; null if not a vitest call. */
function classifyCallee(expr: ts.Expression): { base: 'it' | 'describe'; mods: string[]; privateGate: boolean } | null {
  const mods: string[] = [];
  let privateGate = false;
  let cur: ts.Expression = expr;
  // `it.skipIf(cond)(...)` and `it.each(rows)(...)` put a call in the callee chain.
  for (;;) {
    if (ts.isCallExpression(cur)) {
      // The one condition that is not a skip: `skipIf(PRIVATE_ABSENT)`. The test is still required to exist and to run
      // whenever the private data is supplied; the evidence entry must then say `data: "private"`.
      if (
        ts.isPropertyAccessExpression(cur.expression) &&
        cur.expression.name.text === 'skipIf' &&
        cur.arguments.length === 1 &&
        ts.isIdentifier(cur.arguments[0] as ts.Expression) &&
        (cur.arguments[0] as ts.Identifier).text === 'PRIVATE_ABSENT'
      ) {
        privateGate = true;
        cur = cur.expression.expression;
        continue;
      }
      cur = cur.expression;
      continue;
    }
    if (ts.isPropertyAccessExpression(cur)) {
      mods.unshift(cur.name.text);
      cur = cur.expression;
      continue;
    }
    break;
  }
  if (!ts.isIdentifier(cur)) return null;
  const name = cur.text;
  if (name === 'xit' || name === 'xtest') return { base: 'it', mods: [...mods, 'skip'], privateGate };
  if (name === 'xdescribe' || name === 'xsuite') return { base: 'describe', mods: [...mods, 'skip'], privateGate };
  if (TEST_FNS.has(name)) return { base: 'it', mods, privateGate };
  if (SUITE_FNS.has(name)) return { base: 'describe', mods, privateGate };
  return null;
}

/**
 * Parses a test file with the TypeScript compiler API and lists every vitest `it`/`test` call that has a literal
 * title (a string, or a template with no expressions) together with its describe chain. Comments never appear in
 * the AST. Skipped, todo and conditional (`skipIf`, `runIf`) tests are not listed; parameterised (`each`, `for`) tests are listed under their literal title template (for example `row %i`),
 * and neither is anything inside a skipped describe. `.only` is reported separately.
 */
export function scanTestFile(fileName: string, text: string): TestFileScan {
  const source = ts.createSourceFile(fileName, text, ts.ScriptTarget.ES2022, true, ts.ScriptKind.TS);
  const tests: TestCase[] = [];
  const only: string[] = [];
  const visit = (node: ts.Node, path: string[], dead: boolean, gated = false): void => {
    if (ts.isCallExpression(node)) {
      const kind = classifyCallee(node.expression);
      const title = kind ? literalText(node.arguments[0]) : null;
      if (kind && title !== null) {
        const skipped = kind.mods.some((m) => SKIP_MODS.has(m));
        const line = source.getLineAndCharacterOfPosition(node.getStart()).line + 1;
        if (kind.mods.includes('only')) only.push(`${[...path, title].join(' > ')} (line ${line})`);
        if (kind.base === 'it') {
          if (!dead && !skipped) tests.push({ path, title, line, privateGated: gated || kind.privateGate });
        } else {
          for (const arg of node.arguments.slice(1)) visit(arg, [...path, title], dead || skipped, gated || kind.privateGate);
          return;
        }
      }
    }
    ts.forEachChild(node, (c) => visit(c, path, dead, gated));
  };
  visit(source, [], false);
  return { tests, only };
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
  const?: Json;
  oneOf?: SchemaNode[];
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
    if (node.oneOf) {
      const tried = node.oneOf.map((option) => {
        const before = errors.length;
        walk(option, value, at);
        return errors.splice(before);
      });
      if (tried.some((t) => t.length === 0)) return;
      const kind = (value as { kind?: unknown } | null)?.kind;
      const pick = node.oneOf.findIndex((o) => o.properties?.kind?.const === kind);
      errors.push(...(tried[Math.max(pick, 0)] ?? [`${at}: matches no alternative`]));
      return;
    }
    if (node.const !== undefined && value !== node.const) errors.push(`${at}: expected ${JSON.stringify(node.const)}`);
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

export interface TestEvidence {
  kind: 'test';
  testFile: string;
  /** Exact title of the `it`/`test` call. Empty only on rows that are not Verified. */
  testName: string;
  /** Describe chain, outermost first. Required when the title alone is ambiguous in the file. */
  describe?: string[];
  class: 'published' | 'analytical' | 'regression';
  origin: string;
  /** Attests that the expected values do not come from rftk or any consumer of it. Required on Verified rows. */
  independent?: boolean;
  /**
   * `private`: the expected values are ITU-derived validation data kept outside this repository. The test must exist and
   * be gated with `skipIf(PRIVATE_ABSENT)`; it runs whenever RFTK_PRIVATE_DATA is supplied and in every release run.
   */
  data?: 'private';
  note?: string;
}
export interface ReferenceEvidence {
  kind: 'reference';
  class: 'published' | 'analytical';
  publication: string;
  revision: string;
  section: string;
  /** The value exactly as the publication prints it. */
  value: string;
  origin: string;
  independent?: boolean;
}
export type EvidenceEntry = TestEvidence | ReferenceEvidence;
export interface Source {
  publication: string;
  revision: string;
  section: string;
  /** Equation number or label; null only with `sourceException`. */
  equation: string | null;
  sourceException?: string;
  /** Why the source can back a Verified row. See docs/validation/README.md, "Source classes". */
  sourceClass?: SourceClass;
  /** Repo-relative path (optionally with #section) of the derivation document; required for independently-derived. */
  derivation?: string;
  /** Id of an entry in docs/validation/bibliography.json. Required on Verified rows with a published class or a structured equation source. */
  refId?: string;
}
export const SOURCE_CLASSES = ['published-equation', 'published-definition', 'independently-derived'] as const;
export type SourceClass = (typeof SOURCE_CLASSES)[number];
export interface Defect {
  summary: string;
  /** True when the defect is a mathematical correctness defect inside the declared mathematical domain. */
  inDomain: boolean;
  evidence: string;
}
export interface MatrixRow {
  id: string;
  kind: 'export' | 'missing';
  export?: string;
  module?: string;
  area: string;
  quantity: string;
  units: string | null;
  source: Source;
  status: 'Verified' | 'Implemented' | 'Unverified' | 'Missing' | 'Policy' | 'Excluded';
  /** Excluded rows: why rftk will not implement the row. */
  exclusionReason?: string;
  /** Excluded rows: date (YYYY-MM-DD) of the owner decision. */
  ownerDecisionDate?: string;
  evidence: EvidenceEntry[];
  mathematicalDomain: string;
  testedDomain: string;
  tolerance: { value: string; justification: string };
  defects: Defect[];
  limitations: string[];
  consumerRequested?: boolean;
  /** Optional. Whether the physical model (not the implementation) has been checked against measurements. */
  modelValidity?: { value: 'validated-against-measurement' | 'unvalidated' | 'not-applicable'; basis: string };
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
  bibliographyPath?: string;
  bibliographySchemaPath?: string;
  bibliographyMdPath?: string;
}

/** Markers that name a class of test, not a test. */
const GENERIC_NAME = /^\s*(\[[\w\s:,.-]*\]\s*)*(published|analytical|regression|benchmark|test|tests|n\/a|none|todo|tbd)?\s*$/iu;

export function isGenericTestName(name: string): boolean {
  return GENERIC_NAME.test(name);
}

/** Checks one test-evidence entry against the scanned file. */
function checkTestEvidence(
  id: string,
  ev: TestEvidence,
  verified: boolean,
  root: string,
  scans: Map<string, TestFileScan | null>,
  texts: Map<string, string>,
): string[] {
  const errors: string[] = [];
  if (!ev.testFile) return [`${id}: test evidence needs a testFile`];
  const file = join(root, ev.testFile);
  if (!existsSync(file)) return [`${id}: evidence file ${ev.testFile} does not exist`];
  if (!scans.has(ev.testFile)) {
    const text = readFileSync(file, 'utf8');
    texts.set(ev.testFile, text);
    scans.set(ev.testFile, scanTestFile(ev.testFile, text));
  }
  const scan = scans.get(ev.testFile) as TestFileScan;
  const name = ev.testName ?? '';
  if (!name.trim()) {
    if (verified) errors.push(`${id}: Verified evidence in ${ev.testFile} has an empty test name`);
    return errors;
  }
  if (isGenericTestName(name)) {
    errors.push(`${id}: test name "${name}" in ${ev.testFile} is a generic marker, not a test title`);
    return errors;
  }
  const byTitle = scan.tests.filter((t) => t.title === name);
  const matches = ev.describe
    ? byTitle.filter((t) => t.path.length === ev.describe?.length && t.path.every((p, i) => p === ev.describe?.[i]))
    : byTitle;
  if (matches.length === 0) {
    const where = ev.describe ? ` under describe path "${ev.describe.join(' > ')}"` : '';
    const present = (texts.get(ev.testFile) ?? '').includes(name);
    errors.push(
      present
        ? `${id}: test "${name}"${where} appears in ${ev.testFile} but not as a runnable test (commented out, skipped, in a skipped describe, or the describe path differs)`
        : `${id}: test "${name}"${where} not found in ${ev.testFile}`,
    );
  } else if (matches.length > 1 && !ev.describe) {
    errors.push(`${id}: test "${name}" is ambiguous in ${ev.testFile} (${matches.length} matches); add the describe path`);
  } else if (matches.every((t) => t.privateGated) && ev.data !== 'private') {
    errors.push(`${id}: test "${name}" in ${ev.testFile} runs only with private data; mark the evidence entry "data": "private"`);
  } else if (ev.data === 'private' && matches.some((t) => !t.privateGated)) {
    errors.push(`${id}: evidence for "${name}" is marked "data": "private" but the test is not gated with skipIf(PRIVATE_ABSENT)`);
  } else if (matches.length > 1) {
    errors.push(`${id}: test "${name}" under "${ev.describe?.join(' > ')}" is ambiguous in ${ev.testFile} (${matches.length} matches)`);
  }
  return errors;
}

function listTestFiles(dir: string, out: string[] = []): string[] {
  if (!existsSync(dir)) return out;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name !== 'fixtures') listTestFiles(p, out);
    } else if (/\.test\.ts$/u.test(entry.name)) out.push(p);
  }
  return out;
}

const PENDING_SOURCE_CLASS_FILE = 'docs/validation/source-class-pending.json';

/** The pending-exemption list was emptied and deleted; the file may never come back. */
function checkNoPendingFile(root: string, errors: string[]): void {
  if (existsSync(join(root, PENDING_SOURCE_CLASS_FILE)))
    errors.push(`${PENDING_SOURCE_CLASS_FILE}: source-class exemptions are closed; classify the row instead (delete this file)`);
}

function slug(heading: string): string {
  return heading
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9 -]/gu, '')
    .replace(/ /gu, '-');
}

/** Source-class rules: see docs/validation/README.md. */
function checkSourceClass(row: MatrixRow, root: string): string[] {
  const out: string[] = [];
  const s = row.source;
  const exception = (s.sourceException ?? '').trim();
  if (row.status === 'Verified' && exception && !s.sourceClass)
    out.push(`${row.id}: Verified row uses a sourceException but has no sourceClass`);
  if (!s.sourceClass) {
    if (s.derivation) out.push(`${row.id}: source.derivation without a sourceClass`);
    return out;
  }
  if (s.sourceClass === 'published-equation') {
    if (s.equation === null || !s.equation.trim()) out.push(`${row.id}: sourceClass published-equation needs source.equation`);
    if (s.derivation) out.push(`${row.id}: sourceClass published-equation takes no derivation`);
  } else if (s.sourceClass === 'published-definition') {
    if (!exception) out.push(`${row.id}: sourceClass published-definition needs a sourceException saying what is defined`);
    if (s.derivation) out.push(`${row.id}: sourceClass published-definition takes no derivation`);
  } else {
    if (!exception) out.push(`${row.id}: sourceClass independently-derived needs a sourceException stating the assumption`);
    const ref = (s.derivation ?? '').trim();
    if (!ref) out.push(`${row.id}: sourceClass independently-derived needs source.derivation (the derivation document path)`);
    else {
      const [file, anchor] = ref.split('#') as [string, string | undefined];
      const path = join(root, file);
      if (!existsSync(path)) out.push(`${row.id}: derivation document ${file} does not exist`);
      else if (anchor) {
        const slugs = readFileSync(path, 'utf8')
          .split(/\r?\n/u)
          .filter((l) => /^#{1,6} /u.test(l))
          .map((l) => slug(l.replace(/^#+ /u, '')));
        if (!slugs.includes(anchor)) out.push(`${row.id}: derivation document ${file} has no section "${anchor}"`);
      }
    }
  }
  return out;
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

  // A focused test silently disables the rest of its file, so no test file may contain one.
  for (const f of listTestFiles(join(root, 'test'))) {
    const only = scanTestFile(f, readFileSync(f, 'utf8')).only;
    for (const o of only) errors.push(`${relative(root, f).replace(/\\/gu, '/')}: focused test (.only): ${o}`);
  }

  const exports = enumerateExports(root, opts.entry ?? 'src/index.ts');
  const exportNames = new Set(exports.map((e) => e.name));
  const rowsByExport = new Map<string, MatrixRow[]>();
  const ids = new Set<string>();
  const scans = new Map<string, TestFileScan | null>();
  const texts = new Map<string, string>();

  checkNoPendingFile(root, errors);

  for (const row of matrix.rows) {
    if (ids.has(row.id)) errors.push(`${row.id}: duplicate row id`);
    ids.add(row.id);
    if (row.kind === 'export') {
      if (!row.export) {
        errors.push(`${row.id}: kind "export" needs an "export" name`);
        continue;
      }
      if (row.status === 'Missing') errors.push(`${row.id}: an export row cannot have status Missing`);
      if (row.status === 'Excluded') errors.push(`${row.id}: an export row cannot have status Excluded (Excluded rows carry no "export")`);
      if (!exportNames.has(row.export)) errors.push(`${row.id}: names export "${row.export}" which src does not export`);
      const list = rowsByExport.get(row.export) ?? [];
      list.push(row);
      rowsByExport.set(row.export, list);
    } else {
      if (row.export) errors.push(`${row.id}: Missing rows carry no "export"`);
      if (row.status !== 'Missing' && row.status !== 'Excluded') errors.push(`${row.id}: kind "missing" needs status Missing or Excluded`);
    }
    if (row.status === 'Excluded') {
      if (!(row.exclusionReason ?? '').trim()) errors.push(`${row.id}: Excluded needs a non-empty exclusionReason`);
      if (!/^\d{4}-\d{2}-\d{2}$/u.test(row.ownerDecisionDate ?? ''))
        errors.push(`${row.id}: Excluded needs ownerDecisionDate as YYYY-MM-DD`);
      if (row.evidence.length) errors.push(`${row.id}: Excluded rows carry no evidence`);
    } else {
      if (row.exclusionReason !== undefined) errors.push(`${row.id}: exclusionReason is only allowed on Excluded rows`);
      if (row.ownerDecisionDate !== undefined) errors.push(`${row.id}: ownerDecisionDate is only allowed on Excluded rows`);
    }

    if (row.status !== 'Policy' && !row.source.publication.trim()) errors.push(`${row.id}: source.publication is empty`);
    if (row.source.equation === null && !(row.source.sourceException ?? '').trim())
      errors.push(`${row.id}: source.equation is null without a sourceException`);

    errors.push(...checkSourceClass(row, root));

    for (const ev of row.evidence) {
      if (ev.kind === 'test') errors.push(...checkTestEvidence(row.id, ev, row.status === 'Verified', root, scans, texts));
      else if (!ev.origin.trim()) errors.push(`${row.id}: reference evidence needs an origin`);
    }

    if (row.status === 'Verified') {
      const v = (msg: string) => errors.push(`${row.id}: Verified ${msg}`);
      for (const d of row.defects) if (d.inDomain) v(`but has an unresolved in-domain defect: ${d.summary}`);
      if (!row.evidence.some((e) => e.class === 'published' || e.class === 'analytical'))
        v('but no evidence of class published or analytical');
      if (!row.evidence.some((e) => e.kind === 'reference' || (e.kind === 'test' && e.testName.trim())))
        v('but no identifiable evidence (a named test or a reference)');
      // A printed value in a reference entry is not a check of rftk: at least one runnable, independent test must compare
      // rftk against values that do not come from rftk (see "Independent evidence" in docs/validation/README.md).
      if (!row.evidence.some((e) => e.kind === 'test' && e.class !== 'regression' && e.independent === true && e.testName.trim()))
        v('but no named non-regression test attested independent (reference entries alone do not exercise rftk)');
      for (const ev of row.evidence) {
        if (ev.kind === 'reference' && ev.independent === false)
          v(`but reference evidence from ${ev.publication} is marked independent: false`);
        if (ev.kind === 'test') {
          if (ev.class !== 'regression' && ev.independent !== true) v(`but test "${ev.testName}" is not attested independent`);
          if (!ev.origin.trim()) v(`but test "${ev.testName}" has no origin for its expected values`);
        } else {
          for (const k of ['publication', 'revision', 'section', 'value'] as const)
            if (!ev[k].trim()) v(`but reference evidence has an empty ${k}`);
        }
      }
      for (const k of ['publication', 'revision', 'section'] as const) if (!row.source[k].trim()) v(`but source.${k} is empty`);
      if (row.source.equation !== null && !row.source.equation.trim())
        v('but source.equation is empty (give the equation or null with a sourceException)');
      if (!row.mathematicalDomain.trim()) v('but mathematicalDomain is empty');
      if (!row.testedDomain.trim()) v('but testedDomain is empty');
    }
  }

  for (const e of exports) if (!rowsByExport.has(e.name)) errors.push(`export ${e.name} (${e.module}) has no matrix row`);

  const bibPath = opts.bibliographyPath ?? join(root, 'docs/validation/bibliography.json');
  const bibSchemaPath = opts.bibliographySchemaPath ?? join(root, 'docs/validation/bibliography.schema.json');
  const bibMdPath = opts.bibliographyMdPath ?? join(root, 'docs/validation/BIBLIOGRAPHY.md');
  if (!existsSync(bibPath)) errors.push('bibliography.json is missing');
  else {
    const bib = JSON.parse(readFileSync(bibPath, 'utf8')) as Bibliography;
    const bibSchema = JSON.parse(readFileSync(bibSchemaPath, 'utf8')) as Record<string, unknown>;
    const bibSchemaErrors = validateSchema(bibSchema, bib);
    for (const e of bibSchemaErrors) errors.push(`bibliography schema: ${e}`);
    if (bibSchemaErrors.length === 0) {
      errors.push(...checkBibliography(bib, matrix.rows));
      if (opts.checkMd !== false) {
        if (!existsSync(bibMdPath)) errors.push('BIBLIOGRAPHY.md is missing (run pnpm bib:md)');
        else if (readFileSync(bibMdPath, 'utf8') !== renderBibliographyMd(bib, matrix))
          errors.push('BIBLIOGRAPHY.md is out of date (run pnpm bib:md)');
      }
    }
  }

  if (opts.checkMd !== false) {
    if (!existsSync(mdPath)) errors.push('MATRIX.md is missing (run pnpm matrix:md)');
    else if (readFileSync(mdPath, 'utf8') !== renderMatrixMd(matrix)) errors.push('MATRIX.md is out of date (run pnpm matrix:md)');
  }
  return errors;
}

export interface BibLocation {
  where: string;
  used: string;
}
export interface BibEntry {
  id: string;
  type: string;
  title: string;
  authors?: string[];
  organisation?: string;
  edition: string;
  year: number | null;
  url: string | null;
  retrievedDate: string | null;
  access: 'downloaded' | 'hq-library' | 'catalogue-entry' | 'not-read';
  locations: BibLocation[];
  notes?: string;
}
export interface Bibliography {
  schemaVersion: number;
  entries: BibEntry[];
}

const BIB_ID = /^[a-z0-9]+(?:[.-][a-z0-9]+)*$/u;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/u;

/** True for a Verified row that must name a bibliography entry. */
export function requiresRefId(row: MatrixRow): boolean {
  if (row.status !== 'Verified') return false;
  const c = row.source.sourceClass;
  if (c === 'published-equation' || c === 'published-definition') return true;
  if (c === 'independently-derived') return false;
  return row.source.equation !== null && row.source.equation.trim() !== '';
}

/** Checks the bibliography file itself and every refId in the matrix. */
function checkBibliography(bib: Bibliography, rows: MatrixRow[]): string[] {
  const errors: string[] = [];
  const byId = new Map<string, BibEntry>();
  for (const e of bib.entries) {
    if (byId.has(e.id)) errors.push(`bibliography: duplicate id ${e.id}`);
    byId.set(e.id, e);
    if (!BIB_ID.test(e.id)) errors.push(`bibliography: id "${e.id}" must be lower-case words joined by hyphens`);
    if (!e.authors?.length && !(e.organisation ?? '').trim()) errors.push(`bibliography: ${e.id} needs authors or an organisation`);
    if (!e.title.trim()) errors.push(`bibliography: ${e.id} has an empty title`);
    if (e.locations.length === 0) errors.push(`bibliography: ${e.id} lists no locations used`);
    if (e.access === 'not-read') {
      if (e.retrievedDate !== null) errors.push(`bibliography: ${e.id} is not-read but has a retrievedDate`);
    } else {
      if (!(e.url ?? '').trim()) errors.push(`bibliography: ${e.id} needs a url`);
      if (!ISO_DATE.test(e.retrievedDate ?? '')) errors.push(`bibliography: ${e.id} needs a retrievedDate (YYYY-MM-DD)`);
      if (!e.edition.trim()) errors.push(`bibliography: ${e.id} needs an edition or revision`);
      if (e.year === null) errors.push(`bibliography: ${e.id} needs a year`);
    }
  }
  for (const row of rows) {
    const ref = row.source.refId;
    if (ref === undefined) {
      if (requiresRefId(row)) errors.push(`${row.id}: Verified row with a published source needs source.refId`);
      continue;
    }
    const entry = byId.get(ref);
    if (!entry) errors.push(`${row.id}: source.refId "${ref}" is not in bibliography.json`);
    else if (entry.access === 'not-read' && row.status === 'Verified')
      errors.push(`${row.id}: Verified row cites ${ref}, which was never read (access not-read)`);
  }
  return errors;
}

/** Renders BIBLIOGRAPHY.md from bibliography.json and the matrix (deterministic; compared byte for byte). */
export function renderBibliographyMd(bib: Bibliography, matrix: Matrix): string {
  const out: string[] = [
    '# Validation bibliography',
    '',
    '<!-- Generated by `pnpm bib:md` from docs/validation/bibliography.json. Do not edit by hand. -->',
    '',
    'Every reference the validation matrix relies on, with the locations used. Source text is not reproduced.',
    'Matrix rows name their entry in `source.refId`. Access: `downloaded` (read from the url), `hq-library` (read from the',
    'local RF library copy, url is its origin), `catalogue-entry` (url is the publisher catalogue page), `not-read`',
    '(cited by a matrix row, never read here; no Verified row may rely on it). Derivations are in `docs/validation/derivations.md`.',
    '',
    `${bib.entries.length} entries.`,
    '',
  ];
  for (const e of bib.entries) {
    const who = e.authors?.length ? e.authors.join(', ') : (e.organisation ?? '');
    const rows = matrix.rows.filter((r) => r.source.refId === e.id).map((r) => `\`${r.export ?? r.id}\``);
    out.push(`## ${e.id}`, '');
    out.push(`- Title: ${e.title}`);
    out.push(`- Type: ${e.type}`);
    out.push(`- ${e.authors?.length ? 'Authors' : 'Organisation'}: ${who}`);
    out.push(`- Edition or revision: ${e.edition || 'not recorded'}`);
    out.push(`- Year: ${e.year ?? 'not recorded'}`);
    out.push(`- URL: ${e.url ?? 'none recorded'}`);
    out.push(`- Retrieved: ${e.retrievedDate ?? 'never read'} (${e.access})`);
    out.push('- Locations used:');
    for (const l of e.locations) out.push(`  - ${l.where}: ${l.used}`);
    if (e.notes) out.push(`- Notes: ${e.notes}`);
    out.push(`- Rows: ${rows.length ? rows.join(', ') : 'none cite this entry by refId'}`);
    out.push('');
  }
  return `${out.join('\n')}\n`;
}

const STATUSES = ['Verified', 'Implemented', 'Unverified', 'Missing', 'Policy', 'Excluded'] as const;

const cell = (s: string, max = 140): string => {
  const t = s.replace(/\s+/gu, ' ').replace(/\|/gu, '\\|').trim();
  return t.length > max ? `${t.slice(0, max - 1)}…` : t;
};

function sourceCell(s: Source): string {
  const parts = [s.publication, s.revision, s.section, s.equation ?? '(no equation number)'].filter((p) => p.trim());
  const text = cell(parts.join(', '), 130);
  return s.refId ? `${text} [${s.refId}]` : text;
}

/** Renders MATRIX.md from the matrix (deterministic; the gate compares the file byte for byte). */
export function renderMatrixMd(matrix: Matrix): string {
  const rows = matrix.rows;
  const areas = [...new Set(rows.map((r) => r.area))].sort();
  const out: string[] = [];
  out.push('# rftk validation matrix', '');
  out.push('Generated from `matrix.json` by `pnpm matrix:md`. Do not edit by hand. See [README.md](README.md) for the rules,');
  out.push('the status definitions and how to add a row.', '');
  out.push(
    'Each row carries two domains that must not be confused. The **mathematical domain** is where the source and the',
    'implementation define the quantity. The **tested domain** is only the parameter ranges the independent tests span.',
    'A tested domain narrower than the mathematical domain means the rest is not validated, whatever the status says.',
    'A defect with `inDomain` true blocks Verified.',
    '',
  );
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
    `${exportRows} rows cover exports of \`src/index.ts\`; ${rows.length - exportRows} are Missing or Excluded rows (Missing: mathematics rftk should have, keyed by a proposed id; Excluded: mathematics the owner decided rftk will not implement, never counted as Verified).`,
    '',
  );
  const defectRows = rows.filter((r) => r.defects.length);
  if (defectRows.length) {
    out.push('## Known defects', '');
    out.push('| Row | Status | In domain | Defect |', '| --- | --- | --- | --- |');
    for (const r of defectRows.sort((x, y) => x.id.localeCompare(y.id)))
      for (const d of r.defects) out.push(`| \`${r.id}\` | ${r.status} | ${d.inDomain ? 'yes' : 'no'} | ${cell(d.summary, 160)} |`);
    out.push('');
  }
  const mv = rows.filter((r) => r.modelValidity);
  out.push('## Physical model validity', '');
  out.push(
    '**Verified** means the implementation matches its stated model: the code agrees with the cited source or with independent',
    'mathematics within the tolerance. It does not mean the model matches real hardware. Physical model validity is a separate,',
    'optional property of a row, recorded only where it has been assessed. `validated-against-measurement` means the model was',
    'compared with measured data; `unvalidated` means it was not; `not-applicable` means the row is pure mathematics or a',
    'definition. A row without the property has not been assessed. Setting it changes no status, tolerance or evidence rule.',
    '',
  );
  if (mv.length) {
    out.push('| Row | Status | Model validity | Basis |', '| --- | --- | --- | --- |');
    for (const r of [...mv].sort((x, y) => x.id.localeCompare(y.id)))
      out.push(`| \`${r.id}\` | ${r.status} | ${r.modelValidity?.value} | ${cell(r.modelValidity?.basis ?? '', 400)} |`);
  } else out.push('No row records a model validity yet.');
  out.push('');
  for (const a of areas) {
    out.push(`## ${a}`, '');
    out.push(
      '| Export or id | Quantity | Units | Status | Source (publication, revision, section, equation) | Evidence: named tests / references (published, analytical, regression) | Mathematical domain | Tested domain (independent tests only) | Defects | Tolerance |',
    );
    out.push('| --- | --- | --- | --- | --- | --- | --- | --- | ---: | --- |');
    const inArea = rows
      .filter((r) => r.area === a)
      .sort((x, y) => (x.kind === y.kind ? (x.export ?? x.id).localeCompare(y.export ?? y.id) : x.kind === 'export' ? -1 : 1));
    for (const r of inArea) {
      const n = (c: string) => r.evidence.filter((e) => e.class === c).length;
      const named = r.evidence.filter((e) => e.kind === 'reference' || e.testName.trim()).length;
      const ev =
        r.status === 'Policy' || r.status === 'Missing' || r.status === 'Excluded'
          ? ''
          : `${named} named (${n('published')} / ${n('analytical')} / ${n('regression')})`;
      const name = r.kind === 'export' ? `\`${r.export}\`` : `${r.id}${r.consumerRequested ? ' (consumer request)' : ''}`;
      const tested = r.status === 'Verified' || r.testedDomain.trim() ? r.testedDomain : 'none';
      out.push(
        `| ${name} | ${cell(r.quantity, 80)} | ${cell(r.units ?? '', 20)} | ${r.status} | ${sourceCell(r.source)} | ${ev} | ${cell(r.mathematicalDomain, 90)} | ${cell(tested, 90)} | ${r.defects.length} | ${cell(r.tolerance.value, 50)} |`,
      );
    }
    out.push('');
  }
  return `${out.join('\n')}\n`;
}
