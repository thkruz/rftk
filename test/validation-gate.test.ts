import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import {
  type Bibliography,
  checkMatrix,
  type EvidenceEntry,
  enumerateExports,
  type Matrix,
  type MatrixRow,
  renderBibliographyMd,
  renderMatrixMd,
  scanTestFile,
  type TestEvidence,
} from '../scripts/validation-lib';

const repoRoot = join(import.meta.dirname, '..');
const realSchema = join(repoRoot, 'docs', 'validation', 'matrix.schema.json');
const realBibSchema = join(repoRoot, 'docs', 'validation', 'bibliography.schema.json');
const fixtureDir = join(import.meta.dirname, 'fixtures', 'validation-gate');
const dirs: string[] = [];

function row(over: Partial<MatrixRow> & { id: string }): MatrixRow {
  return {
    kind: 'export',
    export: over.id,
    module: 'src/index.ts',
    area: 'core',
    quantity: 'q',
    units: null,
    source: { publication: 'Definition', revision: '', section: '', equation: '' },
    status: 'Implemented',
    evidence: [],
    mathematicalDomain: '',
    testedDomain: '',
    defects: [],
    limitations: [],
    tolerance: { value: 'exact', justification: 'exact' },
    gaps: [],
    deps: [],
    auditRows: [],
    ...over,
  };
}

/** A Verified row that satisfies every rule except the evidence passed in. */
function verified(id: string, evidence: EvidenceEntry[], over: Partial<MatrixRow> = {}): MatrixRow {
  return row({
    id,
    status: 'Verified',
    source: { publication: 'Some Standard', revision: 'rev 1', section: '2.1', equation: '(3)', refId: 'ref-a' },
    mathematicalDomain: 'x > 0',
    testedDomain: 'x = 1',
    evidence,
    ...over,
  });
}

const entry = (id: string, over: Partial<Bibliography['entries'][number]> = {}): Bibliography['entries'][number] => ({
  id,
  type: 'standard',
  title: 'Some Standard',
  organisation: 'Some Body',
  edition: 'rev 1',
  year: 2020,
  url: 'https://example.invalid/standard',
  retrievedDate: '2026-12-14',
  access: 'downloaded',
  locations: [{ where: '2.1, eq. (3)', used: 'the relation' }],
  ...over,
});
const goodBib = (): Bibliography => ({
  schemaVersion: 1,
  entries: [entry('ref-a'), entry('ref-unread', { access: 'not-read', url: null, retrievedDate: null })],
});

const goodTest = (over: Partial<TestEvidence> = {}): TestEvidence => ({
  kind: 'test',
  testFile: 'test/case.test.ts',
  testName: 'real test',
  describe: ['suite'],
  class: 'analytical',
  origin: 'hand calculation',
  independent: true,
  ...over,
});

/**
 * Builds a throwaway package: src/index.ts with a constant, two functions, a type and a class, and
 * (when given) one fixture copied to test/case.test.ts.
 */
function fixture(
  rows: MatrixRow[],
  opts: { testFixture?: string; withMd?: boolean; bib?: Bibliography; staleBibMd?: boolean } = {},
): string {
  const root = mkdtempSync(join(tmpdir(), 'rftk-gate-'));
  dirs.push(root);
  mkdirSync(join(root, 'src'));
  mkdirSync(join(root, 'test'));
  mkdirSync(join(root, 'docs', 'validation'), { recursive: true });
  writeFileSync(
    join(root, 'src', 'index.ts'),
    'export const A = 1;\nexport function fa(x: number): number { return x; }\nexport const fb = (x: number): number => x;\nexport type T = number;\nexport interface I { a: number }\nexport class E extends Error {}\n',
  );
  if (opts.testFixture) copyFileSync(join(fixtureDir, opts.testFixture), join(root, 'test', 'case.test.ts'));
  copyFileSync(realSchema, join(root, 'docs', 'validation', 'matrix.schema.json'));
  const matrix = { schemaVersion: 2, rows };
  writeFileSync(join(root, 'docs', 'validation', 'matrix.json'), JSON.stringify(matrix));
  if (opts.withMd !== false) writeFileSync(join(root, 'docs', 'validation', 'MATRIX.md'), renderMatrixMd(matrix));
  const bib = opts.bib ?? goodBib();
  copyFileSync(realBibSchema, join(root, 'docs', 'validation', 'bibliography.schema.json'));
  writeFileSync(join(root, 'docs', 'validation', 'bibliography.json'), JSON.stringify(bib));
  if (opts.withMd !== false)
    writeFileSync(
      join(root, 'docs', 'validation', 'BIBLIOGRAPHY.md'),
      opts.staleBibMd || !Array.isArray(bib.entries[0]?.locations) ? 'stale\n' : renderBibliographyMd(bib, matrix as unknown as Matrix),
    );
  return root;
}

/** Runs the gate over a matrix whose only Verified row is A, backed by the given evidence. */
function gate(testFixture: string | undefined, evidence: EvidenceEntry[]): string[] {
  const rows = [verified('A', evidence), row({ id: 'fa' }), row({ id: 'fb' })];
  return checkMatrix({ root: fixture(rows, testFixture ? { testFixture } : {}) });
}

const has = (errors: string[], ...parts: string[]) => errors.some((e) => parts.every((p) => e.includes(p)));

afterAll(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

describe('scanTestFile', () => {
  const scan = (text: string) => scanTestFile('x.test.ts', text);

  it('collects literal titles with their describe chain', () => {
    const s = scan("describe('a', () => { describe('b', () => { it('t1', () => {}); test('t2', () => {}); }); });");
    expect(s.tests.map((t) => [t.path.join(' > '), t.title])).toEqual([
      ['a > b', 't1'],
      ['a > b', 't2'],
    ]);
  });

  it('ignores skipped, todo and commented-out tests and anything in a skipped describe', () => {
    const s = scan(
      [
        "it.skip('s1', () => {});",
        "it.todo('s2');",
        "xit('s3', () => {});",
        "// it('s4', () => {});",
        "describe.skip('d', () => { it('s5', () => {}); });",
        "xdescribe('d2', () => { it('s6', () => {}); });",
        "it('kept', () => {});",
      ].join('\n'),
    );
    expect(s.tests.map((t) => t.title)).toEqual(['kept']);
  });

  it('reports .only and ignores titles that are not literals', () => {
    // biome-ignore lint/suspicious/noTemplateCurlyInString: the scanned source deliberately contains a template literal
    const s = scan("it.only('focus', () => {}); const n = 3; it(`computed ${n}`, () => {}); it('plain', () => {});");
    expect(s.only).toHaveLength(1);
    expect(s.tests.map((t) => t.title)).toEqual(['focus', 'plain']);
  });

  it('keeps table-driven tests under their literal template title', () => {
    const s = scan("it.each([1, 2])('row %i', () => {});");
    expect(s.tests.map((t) => t.title)).toEqual(['row %i']);
  });
});

describe('validation gate', () => {
  it('lists functions and constants, not types or classes', () => {
    const root = fixture([]);
    expect(enumerateExports(root, 'src/index.ts').map((e) => e.name)).toEqual(['A', 'fa', 'fb']);
  });

  it('passes a Verified row backed by a runnable named test', () => {
    expect(gate('good.test.ts.txt', [goodTest()])).toEqual([]);
  });

  const refEvidence = (over: Partial<Extract<EvidenceEntry, { kind: 'reference' }>> = {}): EvidenceEntry => ({
    kind: 'reference',
    class: 'published',
    publication: 'SI Brochure',
    revision: '9th edition',
    section: 'Table 1',
    value: 'k = 1.380649e-23 J/K',
    origin: 'printed value',
    independent: true,
    ...over,
  });

  it('passes a Verified row backed by reference evidence plus an independent named test', () => {
    expect(gate('good.test.ts.txt', [refEvidence(), goodTest()])).toEqual([]);
  });

  // Negative fixtures: each of these must make the gate fail.
  it('fails a Verified row whose only evidence is a printed reference value (no test exercises rftk)', () => {
    expect(has(gate(undefined, [refEvidence()]), 'A:', 'no named non-regression test attested independent')).toBe(true);
  });

  it('fails a Verified row whose only test is a regression test next to a reference', () => {
    const errors = gate('good.test.ts.txt', [refEvidence(), goodTest({ class: 'regression', independent: false })]);
    expect(has(errors, 'A:', 'no named non-regression test attested independent')).toBe(true);
  });

  it('fails reference evidence marked independent: false', () => {
    expect(has(gate('good.test.ts.txt', [refEvidence({ independent: false }), goodTest()]), 'marked independent: false')).toBe(true);
  });

  it('fails a published test that is not attested independent', () => {
    expect(has(gate('good.test.ts.txt', [goodTest({ independent: false })]), 'not attested independent')).toBe(true);
  });

  it('fails when the named test is commented out', () => {
    const errors = gate('commented-out.test.ts.txt', [goodTest()]);
    expect(has(errors, '"real test"', 'not as a runnable test')).toBe(true);
  });

  it('fails when the named test is it.skip', () => {
    const errors = gate('it-skip.test.ts.txt', [goodTest()]);
    expect(has(errors, '"real test"', 'not as a runnable test')).toBe(true);
  });

  it('fails when the named test sits inside describe.skip', () => {
    const errors = gate('describe-skip.test.ts.txt', [goodTest()]);
    expect(has(errors, '"real test"', 'not as a runnable test')).toBe(true);
  });

  it('fails when the test was deleted (title absent from the file)', () => {
    const errors = gate('good.test.ts.txt', [goodTest({ testName: 'a test that was deleted' })]);
    expect(has(errors, '"a test that was deleted"', 'not found')).toBe(true);
  });

  it('fails when the describe path does not match', () => {
    const errors = gate('good.test.ts.txt', [goodTest({ describe: ['other suite'] })]);
    expect(has(errors, '"real test"', 'appears in')).toBe(true);
  });

  it('fails when the test file path is wrong', () => {
    const errors = gate('good.test.ts.txt', [goodTest({ testFile: 'test/nope.test.ts' })]);
    expect(has(errors, 'test/nope.test.ts does not exist')).toBe(true);
  });

  it('fails when the test title is empty on a Verified row', () => {
    const errors = gate('good.test.ts.txt', [goodTest({ testName: '' })]);
    expect(has(errors, 'empty test name')).toBe(true);
  });

  it('fails when the test title is a generic marker', () => {
    for (const marker of ['[published]', '[analytical]', 'published', '[published] analytical']) {
      const errors = gate('good.test.ts.txt', [goodTest({ testName: marker })]);
      expect(has(errors, 'generic marker'), marker).toBe(true);
    }
  });

  it('fails on .only anywhere in a test file', () => {
    const errors = gate('only.test.ts.txt', [goodTest()]);
    expect(has(errors, 'focused test (.only)')).toBe(true);
  });

  it('fails when the test is not attested independent', () => {
    const errors = gate('good.test.ts.txt', [goodTest({ independent: false })]);
    expect(has(errors, 'not attested independent')).toBe(true);
  });

  it('fails when the only evidence is regression', () => {
    const errors = gate('good.test.ts.txt', [goodTest({ class: 'regression' })]);
    expect(has(errors, 'no evidence of class published or analytical')).toBe(true);
  });

  it('fails when a Verified row has an unresolved in-domain defect', () => {
    const rows = [
      verified('A', [goodTest()], { defects: [{ summary: 'wrong at the edge', inDomain: true, evidence: 'probe' }] }),
      row({ id: 'fa' }),
      row({ id: 'fb' }),
    ];
    const errors = checkMatrix({ root: fixture(rows, { testFixture: 'good.test.ts.txt' }) });
    expect(has(errors, 'unresolved in-domain defect')).toBe(true);
  });

  it('allows a Verified row to carry an out-of-domain defect', () => {
    const rows = [
      verified('A', [goodTest()], { defects: [{ summary: 'doc typo', inDomain: false, evidence: 'review' }] }),
      row({ id: 'fa' }),
      row({ id: 'fb' }),
    ];
    expect(checkMatrix({ root: fixture(rows, { testFixture: 'good.test.ts.txt' }) })).toEqual([]);
  });

  it('fails when the source is incomplete or the equation is null without an exception', () => {
    const rows = [
      verified('A', [goodTest()], { source: { publication: 'Std', revision: '', section: '', equation: null } }),
      row({ id: 'fa' }),
      row({ id: 'fb' }),
    ];
    const errors = checkMatrix({ root: fixture(rows, { testFixture: 'good.test.ts.txt' }) });
    expect(has(errors, 'source.revision is empty')).toBe(true);
    expect(has(errors, 'equation is null without a sourceException')).toBe(true);
  });

  it('fails when a Verified row lacks a tested domain', () => {
    const rows = [verified('A', [goodTest()], { testedDomain: '' }), row({ id: 'fa' }), row({ id: 'fb' })];
    const errors = checkMatrix({ root: fixture(rows, { testFixture: 'good.test.ts.txt' }) });
    expect(has(errors, 'testedDomain is empty')).toBe(true);
  });

  it('fails on a missing export row, unknown exports, empty source and missing MATRIX.md', () => {
    const rows = [
      row({ id: 'A' }),
      row({ id: 'fa', source: { publication: '', revision: '', section: '', equation: '' } }),
      row({ id: 'ghost' }),
    ];
    const errors = checkMatrix({ root: fixture(rows, { withMd: false }) });
    expect(has(errors, 'export fb', 'no matrix row')).toBe(true);
    expect(has(errors, 'ghost', 'does not export')).toBe(true);
    expect(errors.some((e) => e.startsWith('fa:') && e.includes('source.publication'))).toBe(true);
    expect(has(errors, 'MATRIX.md is missing')).toBe(true);
  });

  it('fails on a schema violation', () => {
    const bad = row({ id: 'A' }) as unknown as Record<string, unknown>;
    bad.status = 'Perfect';
    const root = fixture([bad as unknown as MatrixRow], { withMd: false });
    expect(checkMatrix({ root }).some((e) => e.startsWith('schema:') && e.includes('status'))).toBe(true);
  });

  describe('source classes', () => {
    const exceptionSource = (extra: Partial<MatrixRow['source']>): MatrixRow['source'] => ({
      publication: 'Some Standard',
      revision: 'rev 1',
      section: '2.1',
      equation: null,
      sourceException: 'definition, no printed equation',
      refId: 'ref-a',
      ...extra,
    });
    const run = (source: MatrixRow['source'], opts: { derivationDoc?: string; pending?: string[] } = {}): string[] => {
      const rows = [verified('A', [goodTest()], { source }), row({ id: 'fa' }), row({ id: 'fb' })];
      const root = fixture(rows, { testFixture: 'good.test.ts.txt' });
      if (opts.derivationDoc !== undefined) writeFileSync(join(root, 'docs', 'validation', 'derivations.md'), opts.derivationDoc);
      if (opts.pending)
        writeFileSync(join(root, 'docs', 'validation', 'source-class-pending.json'), JSON.stringify({ rows: opts.pending }));
      return checkMatrix({ root });
    };

    it('fails a Verified row that uses a sourceException without a sourceClass', () => {
      expect(has(run(exceptionSource({})), 'A:', 'no sourceClass')).toBe(true);
    });

    it('refuses the retired pending-exemption file, even when it is empty or names the row', () => {
      expect(has(run(exceptionSource({ sourceClass: 'published-definition' }), { pending: [] }), 'exemptions are closed')).toBe(true);
      const withRow = run(exceptionSource({}), { pending: ['A'] });
      expect(has(withRow, 'exemptions are closed')).toBe(true);
      expect(has(withRow, 'A:', 'no sourceClass')).toBe(true);
    });

    it('fails independently-derived without a derivation path', () => {
      expect(has(run(exceptionSource({ sourceClass: 'independently-derived' })), 'needs source.derivation')).toBe(true);
    });

    it('fails independently-derived whose derivation file or section does not exist', () => {
      expect(
        has(run(exceptionSource({ sourceClass: 'independently-derived', derivation: 'docs/validation/nope.md' })), 'does not exist'),
      ).toBe(true);
      const src = exceptionSource({ sourceClass: 'independently-derived', derivation: 'docs/validation/derivations.md#absent' });
      expect(has(run(src, { derivationDoc: '# T\n\n## present\n' }), 'has no section "absent"')).toBe(true);
    });

    it('passes independently-derived with an existing derivation section, and published-definition with an exception', () => {
      const derived = exceptionSource({ sourceClass: 'independently-derived', derivation: 'docs/validation/derivations.md#present' });
      expect(run(derived, { derivationDoc: '# T\n\n## present\n' })).toEqual([]);
      expect(run(exceptionSource({ sourceClass: 'published-definition' }))).toEqual([]);
    });

    it('fails published-equation without an equation, and a derivation on a published class', () => {
      expect(has(run(exceptionSource({ sourceClass: 'published-equation' })), 'needs source.equation')).toBe(true);
      expect(has(run(exceptionSource({ sourceClass: 'published-definition', derivation: 'x.md' })), 'takes no derivation')).toBe(true);
    });
  });

  describe('bibliography and refId', () => {
    const runRows = (rows: MatrixRow[], opts: { bib?: Bibliography; staleBibMd?: boolean } = {}): string[] =>
      checkMatrix({ root: fixture([...rows, row({ id: 'fa' }), row({ id: 'fb' })], { testFixture: 'good.test.ts.txt', ...opts }) });
    const src = (over: Partial<MatrixRow['source']>): MatrixRow['source'] => ({
      publication: 'Some Standard',
      revision: 'rev 1',
      section: '2.1',
      equation: '(3)',
      refId: 'ref-a',
      ...over,
    });
    const withSource = (source: MatrixRow['source']): MatrixRow => verified('A', [goodTest()], { source });

    it('passes a Verified published row with a known refId', () => {
      expect(runRows([withSource(src({}))])).toEqual([]);
    });

    it('fails a Verified row with an equation source and no refId', () => {
      const { refId: _drop, ...noRef } = src({});
      expect(has(runRows([withSource(noRef)]), 'A:', 'needs source.refId')).toBe(true);
    });

    it('fails a Verified published-definition row with no refId', () => {
      const s = src({ equation: null, sourceException: 'defined in a table', sourceClass: 'published-definition' });
      const { refId: _drop, ...noRef } = s;
      expect(has(runRows([withSource(noRef)]), 'A:', 'needs source.refId')).toBe(true);
    });

    it('lets an independently-derived row go without a refId', () => {
      const derived: MatrixRow['source'] = {
        publication: 'Derivation',
        revision: 'n/a',
        section: 'n/a',
        equation: null,
        sourceException: 'assumption',
        sourceClass: 'independently-derived',
        derivation: 'docs/validation/derivations.md#present',
      };
      const rows = [withSource(derived), row({ id: 'fa' }), row({ id: 'fb' })];
      const root = fixture(rows, { testFixture: 'good.test.ts.txt' });
      writeFileSync(join(root, 'docs', 'validation', 'derivations.md'), '# T\n\n## present\n');
      expect(checkMatrix({ root })).toEqual([]);
    });

    it('fails a refId that is not in the bibliography', () => {
      expect(has(runRows([withSource(src({ refId: 'nope' }))]), 'A:', '"nope" is not in bibliography.json')).toBe(true);
    });

    it('fails a Verified row that cites an entry that was never read', () => {
      expect(has(runRows([withSource(src({ refId: 'ref-unread' }))]), 'A:', 'never read')).toBe(true);
    });

    it('fails a stale BIBLIOGRAPHY.md', () => {
      expect(has(runRows([withSource(src({}))], { staleBibMd: true }), 'BIBLIOGRAPHY.md is out of date')).toBe(true);
    });

    it('fails duplicate ids, a read entry without url or date, and an entry with no author or organisation', () => {
      const noWho = entry('ref-c');
      delete noWho.organisation;
      const bib: Bibliography = {
        schemaVersion: 1,
        entries: [entry('ref-a'), entry('ref-a'), entry('ref-b', { url: null, retrievedDate: null }), noWho],
      };
      const errors = runRows([withSource(src({}))], { bib });
      expect(has(errors, 'duplicate id ref-a')).toBe(true);
      expect(has(errors, 'ref-b needs a url')).toBe(true);
      expect(has(errors, 'ref-b needs a retrievedDate')).toBe(true);
      expect(has(errors, 'ref-c needs authors or an organisation')).toBe(true);
    });

    it('fails a bibliography entry that breaks the schema', () => {
      const bad = { schemaVersion: 1, entries: [{ id: 'x' }] } as unknown as Bibliography;
      expect(runRows([withSource(src({}))], { bib: bad }).some((e) => e.startsWith('bibliography schema:'))).toBe(true);
    });
  });

  it('passes for the real repository matrix', () => {
    expect(checkMatrix({ root: repoRoot })).toEqual([]);
  });

  it('rejects a modelValidity value outside the allowed set', () => {
    const bad = { value: 'looks-fine', basis: 'x' } as unknown as NonNullable<MatrixRow['modelValidity']>;
    const rows = [verified('A', [goodTest()], { modelValidity: bad }), row({ id: 'fa' }), row({ id: 'fb' })];
    const errors = checkMatrix({ root: fixture(rows, { testFixture: 'good.test.ts.txt' }) });
    expect(has(errors, 'schema:', 'modelValidity')).toBe(true);
  });

  it('accepts a valid modelValidity without changing the status check', () => {
    const modelValidity = { value: 'unvalidated', basis: 'agreement is with mpmath, not measurements' } as const;
    const rows = [verified('A', [goodTest()], { modelValidity }), row({ id: 'fa' }), row({ id: 'fb' })];
    expect(checkMatrix({ root: fixture(rows, { testFixture: 'good.test.ts.txt' }) })).toEqual([]);
  });

  it('renders modelValidity as its own section, apart from the status', () => {
    const modelValidity = { value: 'unvalidated', basis: 'agreement is with mpmath, not measurements' } as const;
    const md = renderMatrixMd({ rows: [verified('A', [goodTest()], { modelValidity }), row({ id: 'fa' })] } as Matrix);
    expect(md).toContain('## Physical model validity');
    expect(md).toContain('Verified** means the implementation matches its stated model');
    expect(md).toContain('| `A` | Verified | unvalidated | agreement is with mpmath, not measurements |');
  });

  describe('Excluded status', () => {
    /** A kind "missing" row: no export, optional fields removed when passed as null. */
    const missing = (over: Partial<MatrixRow> & { id: string }, drop: (keyof MatrixRow)[] = []): MatrixRow => {
      const r = row({ ...over, kind: 'missing' });
      delete r.export;
      for (const k of drop) delete r[k];
      return r;
    };
    const ex = (over: Partial<MatrixRow> = {}, drop: (keyof MatrixRow)[] = []): MatrixRow =>
      missing(
        { id: 'X-1', status: 'Excluded', exclusionReason: 'needs a full simulation', ownerDecisionDate: '2026-12-16', ...over },
        drop,
      );
    const run = (rows: MatrixRow[]) => checkMatrix({ root: fixture([...rows, row({ id: 'A' }), row({ id: 'fa' }), row({ id: 'fb' })]) });

    it('accepts an Excluded row with reason and decision date', () => {
      expect(run([ex()])).toEqual([]);
    });
    it('requires a reason and a dated owner decision', () => {
      expect(has(run([ex({ exclusionReason: ' ' })]), 'X-1', 'exclusionReason')).toBe(true);
      expect(has(run([ex({}, ['ownerDecisionDate'])]), 'X-1', 'ownerDecisionDate')).toBe(true);
      expect(has(run([ex({ ownerDecisionDate: '16 Dec' })]), 'X-1', 'ownerDecisionDate')).toBe(true);
    });
    it('forbids an export on an Excluded row', () => {
      expect(
        has(run([row({ id: 'X-1', status: 'Excluded', exclusionReason: 'r', ownerDecisionDate: '2026-12-16' })]), 'X-1', 'Excluded'),
      ).toBe(true);
    });
    it('forbids the exclusion fields on other statuses', () => {
      const errors = run([missing({ id: 'M-1', status: 'Missing', exclusionReason: 'x' })]);
      expect(has(errors, 'M-1', 'only allowed on Excluded')).toBe(true);
    });
    it('reports Excluded as its own count, never as Verified', () => {
      const md = renderMatrixMd({ rows: [ex(), row({ id: 'fa' })] } as Matrix);
      expect(md).toContain('| Area | Verified | Implemented | Unverified | Missing | Policy | Excluded | Total |');
      expect(md).toContain('| **All** | 0 | 1 | 0 | 0 | 0 | 1 | 2 |');
    });
  });
});
