/** Writes docs/validation/MATRIX.md from docs/validation/matrix.json (`pnpm matrix:md`). */
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { type Matrix, renderMatrixMd } from './validation-lib';

const dir = join(import.meta.dirname, '..', 'docs', 'validation');
const matrix = JSON.parse(readFileSync(join(dir, 'matrix.json'), 'utf8')) as Matrix;
writeFileSync(join(dir, 'MATRIX.md'), renderMatrixMd(matrix));
console.log(`wrote docs/validation/MATRIX.md (${matrix.rows.length} rows)`);
