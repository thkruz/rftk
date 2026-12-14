import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { checkMatrix, enumerateExports, type MatrixRow, renderMatrixMd } from '../scripts/validation-lib';

const realSchema = join(import.meta.dirname, '..', 'docs', 'validation', 'matrix.schema.json');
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
    domain: '',
    boundaryTests: { tested: null, detail: '' },
    tolerance: { value: 'exact', justification: 'exact' },
    gaps: [],
    discrepancies: [],
    deps: [],
    auditRows: [],
    ...over,
  };
}

/** Builds a throwaway package: src/index.ts with two functions, a constant, a type and a class. */
function fixture(rows: MatrixRow[], withMd = true): string {
  const root = mkdtempSync(join(tmpdir(), 'rftk-gate-'));
  dirs.push(root);
  mkdirSync(join(root, 'src'));
  mkdirSync(join(root, 'test'));
  mkdirSync(join(root, 'docs', 'validation'), { recursive: true });
  writeFileSync(
    join(root, 'src', 'index.ts'),
    'export const A = 1;\nexport function fa(x: number): number { return x; }\nexport const fb = (x: number): number => x;\nexport type T = number;\nexport interface I { a: number }\nexport class E extends Error {}\n',
  );
  writeFileSync(join(root, 'test', 'real.test.ts'), "// it('real test')\n");
  copyFileSync(realSchema, join(root, 'docs', 'validation', 'matrix.schema.json'));
  const matrix = { schemaVersion: 1, rows };
  writeFileSync(join(root, 'docs', 'validation', 'matrix.json'), JSON.stringify(matrix));
  if (withMd) writeFileSync(join(root, 'docs', 'validation', 'MATRIX.md'), renderMatrixMd(matrix));
  return root;
}

afterAll(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

describe('validation gate', () => {
  it('lists functions and constants, not types or classes', () => {
    const root = fixture([]);
    expect(enumerateExports(root, 'src/index.ts').map((e) => e.name)).toEqual(['A', 'fa', 'fb']);
  });

  it('passes a complete matrix', () => {
    const rows = [
      row({
        id: 'A',
        status: 'Verified',
        evidence: [{ testFile: 'test/real.test.ts', testName: 'real test', class: 'analytical', origin: 'hand' }],
      }),
      row({ id: 'fa' }),
      row({ id: 'fb', status: 'Policy' }),
    ];
    expect(checkMatrix({ root: fixture(rows) })).toEqual([]);
  });

  it('fails on a missing export row and on a Verified row without evidence', () => {
    const rows = [row({ id: 'A', status: 'Verified' }), row({ id: 'fa' })]; // fb has no row
    const errors = checkMatrix({ root: fixture(rows) });
    expect(errors.some((e) => e.includes('export fb') && e.includes('no matrix row'))).toBe(true);
    expect(errors.some((e) => e.startsWith('A:') && e.includes('Verified but no evidence'))).toBe(true);
  });

  it('rejects a Verified row whose only evidence is regression', () => {
    const rows = [
      row({
        id: 'A',
        status: 'Verified',
        evidence: [{ testFile: 'test/real.test.ts', testName: '', class: 'regression', origin: 'snapshot' }],
      }),
      row({ id: 'fa' }),
      row({ id: 'fb' }),
    ];
    expect(checkMatrix({ root: fixture(rows) }).some((e) => e.includes('Verified but no evidence'))).toBe(true);
  });

  it('fails on unknown exports, missing evidence files, empty source and stale MATRIX.md', () => {
    const rows = [
      row({ id: 'A', evidence: [{ testFile: 'test/nope.test.ts', testName: '', class: 'published', origin: 'x' }] }),
      row({ id: 'fa', source: { publication: '', revision: '', section: '', equation: '' } }),
      row({ id: 'fb' }),
      row({ id: 'ghost' }),
    ];
    const root = fixture(rows, false);
    const errors = checkMatrix({ root });
    expect(errors.some((e) => e.includes('ghost') && e.includes('does not export'))).toBe(true);
    expect(errors.some((e) => e.includes('test/nope.test.ts does not exist'))).toBe(true);
    expect(errors.some((e) => e.startsWith('fa:') && e.includes('source.publication'))).toBe(true);
    expect(errors.some((e) => e.includes('MATRIX.md is missing'))).toBe(true);
  });

  it('fails on a schema violation', () => {
    const bad = row({ id: 'A' }) as unknown as Record<string, unknown>;
    bad.status = 'Perfect';
    const root = fixture([bad as unknown as MatrixRow], false);
    expect(checkMatrix({ root }).some((e) => e.startsWith('schema:') && e.includes('status'))).toBe(true);
  });

  it('passes for the real repository matrix', () => {
    expect(checkMatrix({ root: join(import.meta.dirname, '..') })).toEqual([]);
  });
});
