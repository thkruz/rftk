/**
 * Collects per-case results during a vitest run and writes them to reports/tmp/<suite>.json for the
 * accuracy report. Every row is asserted individually (one test per row and output) so a failure in
 * one row never hides the others.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect } from 'vitest';
import { type CaseResult, compare, type EvidenceClass, type Fixture, type FixtureRow, inputKey, type Tolerance } from './fixtures';

export const RESULTS_DIR = join(import.meta.dirname, '..', '..', 'reports', 'tmp');

export interface Recorder {
  check(args: {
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
    tol: Tolerance;
    domain?: Record<string, number | string>;
    data?: 'private';
  }): void;
  /** Convenience for fixture rows. */
  checkRow(fx: Fixture, row: FixtureRow, output: string, actual: number, tol: Tolerance, evidence?: EvidenceClass): void;
  flush(): void;
}

export function recorder(suite: string): Recorder {
  const results: CaseResult[] = [];
  const rec: Recorder = {
    check(a) {
      const { absError, relError, pass } = compare(a.expected, a.actual, a.tol);
      results.push({
        caseId: a.caseId,
        model: a.model,
        output: a.output,
        unit: a.unit,
        sourceId: a.sourceId,
        edition: a.edition,
        locator: a.locator,
        inputKey: a.inputKey,
        evidence: a.evidence,
        expected: a.expected,
        actual: a.actual,
        absError,
        relError,
        tolAbs: a.tol.abs,
        tolRel: a.tol.rel ?? 0,
        pass,
        domain: a.domain ?? {},
        ...(a.data ? { data: a.data } : {}),
      });
      expect
        .soft(
          pass,
          `${a.caseId} ${a.output}: actual ${a.actual} expected ${a.expected} (err ${absError}, tol abs ${a.tol.abs} rel ${a.tol.rel ?? 0})`,
        )
        .toBe(true);
    },
    checkRow(fx, row, output, actual, tol, evidence) {
      const col = fx.columns.find((c) => c.key === output);
      if (!col) throw new Error(`${fx.file}: no column ${output}`);
      const domain: Record<string, number> = {};
      for (const k of fx.meta.inputs) domain[k] = row.values[k] as number;
      rec.check({
        caseId: `${fx.meta.sourceId}:${fx.meta.sheet}:r${row.sourceRow}${row.column ? `:${row.column}` : ''}`,
        model: fx.meta.model,
        output,
        unit: col.unit,
        sourceId: fx.meta.sourceId,
        edition: fx.meta.edition,
        locator: `${fx.meta.sheet}!${col.column}${row.sourceRow}`,
        inputKey: inputKey(fx, row),
        evidence: evidence ?? (fx.meta.edition_match === 'same-edition' ? 'published-vector' : 'cross-edition-regression'),
        expected: row.values[output] as number,
        actual,
        tol,
        domain,
        data: fx.data,
      });
    },
    flush() {
      mkdirSync(RESULTS_DIR, { recursive: true });
      writeFileSync(join(RESULTS_DIR, `${suite}.json`), `${JSON.stringify(results, null, 0)}\n`);
    },
  };
  return rec;
}
