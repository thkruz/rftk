/**
 * Fails when the validation matrix (docs/validation/matrix.json) is out of step with src/index.ts.
 * Run by `pnpm validate:matrix` and by `pnpm ci`. Rules are in docs/validation/README.md.
 */
import { join } from 'node:path';
import { checkMatrix } from './validation-lib';

const root = join(import.meta.dirname, '..');
const errors = checkMatrix({ root });
if (errors.length) {
  console.error(`validation matrix: ${errors.length} problem(s)`);
  for (const e of errors) console.error(`  - ${e}`);
  process.exit(1);
}
console.log('validation matrix: ok');
