/**
 * Fails when a tracked generated document differs from a fresh regeneration (`pnpm check:generated`, part of `pnpm ci`).
 *
 * Generators (every `*:md` and `report` script in package.json):
 *   docs/validation/MATRIX.md         pnpm matrix:md   (renderMatrixMd over matrix.json)
 *   docs/validation/BIBLIOGRAPHY.md   pnpm bib:md      (renderBibliographyMd over bibliography.json and matrix.json)
 *   docs/reports/accuracy-report.*    pnpm report      (scripts/accuracy-report.ts --check: generated time, git revision and
 *                                                       Node version are masked, everything else is compared exactly)
 * A markdown file under docs/ that says it is "Generated from/by ..." must be registered here or listed in EXTERNAL, so a
 * new generated document cannot slip past the check.
 */
import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { type Bibliography, type Matrix, renderBibliographyMd, renderMatrixMd } from './validation-lib';

const root = join(import.meta.dirname, '..');
const docs = join(root, 'docs');
const matrix = JSON.parse(readFileSync(join(docs, 'validation', 'matrix.json'), 'utf8')) as Matrix;
const bib = JSON.parse(readFileSync(join(docs, 'validation', 'bibliography.json'), 'utf8')) as Bibliography;

const generated: { file: string; command: string; fresh: () => string }[] = [
  { file: 'docs/validation/MATRIX.md', command: 'pnpm matrix:md', fresh: () => renderMatrixMd(matrix) },
  { file: 'docs/validation/BIBLIOGRAPHY.md', command: 'pnpm bib:md', fresh: () => renderBibliographyMd(bib, matrix) },
];
/** Generated from inputs outside this repository, so they cannot be rebuilt here. */
const EXTERNAL: Record<string, string> = {
  'docs/coverage/coverage-matrix.md':
    'generated from the lab hq reference manifest (hq/references/rf/source-manifest.json), not in this repository',
};

const problems: string[] = [];
for (const g of generated) {
  const path = join(root, g.file);
  if (!existsSync(path)) problems.push(`${g.file} is missing. Regenerate with \`${g.command}\`.`);
  else if (readFileSync(path, 'utf8') !== g.fresh())
    problems.push(`${g.file} does not match a fresh regeneration. Regenerate with \`${g.command}\` and commit the result.`);
}

const accuracy = spawnSync('pnpm exec tsx scripts/accuracy-report.ts --check', { cwd: root, encoding: 'utf8', shell: true });
if (accuracy.status !== 0)
  problems.push(`docs/reports/accuracy-report.{json,md}: ${(accuracy.stderr || accuracy.stdout).trim() || 'check failed'}`);

const registered = new Set([...generated.map((g) => g.file), ...Object.keys(EXTERNAL)]);
function walk(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(join(dir, e.name)) : [join(dir, e.name)]));
}
for (const f of walk(docs).filter((n) => n.endsWith('.md'))) {
  const rel = relative(root, f).replace(/\\/gu, '/');
  if (registered.has(rel)) continue;
  if (/^(?:> )?(?:Generated|Auto-generated) (?:from|by)\b/mu.test(readFileSync(f, 'utf8')))
    problems.push(
      `${rel} says it is generated but is not registered in scripts/check-generated.ts (add its generator or an EXTERNAL entry).`,
    );
}

if (problems.length) {
  console.error(`generated documents: ${problems.length} problem(s)`);
  for (const p of problems) console.error(`  - ${p}`);
  process.exit(1);
}
console.log('generated documents: ok (MATRIX.md, BIBLIOGRAPHY.md, accuracy report)');
