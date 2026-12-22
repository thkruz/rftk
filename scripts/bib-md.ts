/** Writes docs/validation/BIBLIOGRAPHY.md from docs/validation/bibliography.json (`pnpm bib:md`). */
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { type Bibliography, type Matrix, renderBibliographyMd } from './validation-lib';

const dir = join(import.meta.dirname, '..', 'docs', 'validation');
const bib = JSON.parse(readFileSync(join(dir, 'bibliography.json'), 'utf8')) as Bibliography;
const matrix = JSON.parse(readFileSync(join(dir, 'matrix.json'), 'utf8')) as Matrix;
writeFileSync(join(dir, 'BIBLIOGRAPHY.md'), renderBibliographyMd(bib, matrix));
console.log(`wrote docs/validation/BIBLIOGRAPHY.md (${bib.entries.length} entries)`);
