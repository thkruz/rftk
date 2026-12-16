/**
 * pnpm hw:validate -- --meta <rec.sigmf-meta> [--meta <rec2.sigmf-meta> ...] [--truth <rec.truth.json>] [--out <dir>]
 * Needs RFTK_PY (python with NumPy) for the reference; without it the production side still runs and the report says so.
 * Exit 0 only when every graded check passes.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { gainSweep, type Report, runHarness, type Truth } from './harness.js';

const args = process.argv.slice(2);
const all = (flag: string) => args.flatMap((a, i) => (a === flag ? [args[i + 1] as string] : []));
const metas = all('--meta');
if (metas.length === 0) {
  console.error('usage: hw:validate --meta <file.sigmf-meta> [--meta ...] [--truth <file.truth.json>] [--out <dir>]');
  process.exit(2);
}
const out = all('--out')[0] ?? 'validation/hw/out';
const truthFiles = all('--truth');
const reports: Report[] = [];
for (const [i, meta] of metas.entries()) {
  const truth = truthFiles[i] ? (JSON.parse(readFileSync(truthFiles[i] as string, 'utf8')) as Truth) : undefined;
  const r = await runHarness({ meta, truth, python: process.env.RFTK_PY, outDir: out });
  reports.push(r);
  const s = r.summary;
  console.log(
    `${r.recording.name}: ${s.verdict.toUpperCase()}  pass ${s.pass}  fail ${s.fail}  n/a ${s.na}  reported ${s.reported}  backends ${r.backends.ran.join(',')}`,
  );
  for (const m of r.metrics)
    for (const c of m.checks) if (c.status === 'fail') console.log(`  FAIL ${m.id}: ${c.group}: ${c.name} (diff ${c.diff}, tol ${c.tol})`);
}
const sweep = gainSweep(reports);
if (sweep) {
  writeFileSync(`${out}/gain-sweep.json`, `${JSON.stringify(sweep, null, 1)}\n`);
  console.log(`gain sweep: ${sweep.status.toUpperCase()}`);
}
process.exit(reports.every((r) => r.summary.verdict === 'pass') && (!sweep || sweep.status === 'pass') ? 0 : 1);
