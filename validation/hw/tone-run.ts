/**
 * pnpm hw:tone -- --meta <rec.sigmf-meta> [--meta ...] [--out <dir>]
 * Analyses single-tone recordings (kind tone) and, over the set, the level sweep and the ppm consistency. Needs RFTK_PY for the reference.
 * Exit 0 only when every graded check passes.
 */
import { writeFileSync } from 'node:fs';
import { levelSweep, ppmConsistency, runTone, type ToneReport } from './tone.js';

const args = process.argv.slice(2);
const all = (flag: string) => args.flatMap((a, i) => (a === flag ? [args[i + 1] as string] : []));
const metas = all('--meta');
if (metas.length === 0) {
  console.error('usage: hw:tone --meta <file.sigmf-meta> [--meta ...] [--out <dir>]');
  process.exit(2);
}
const out = all('--out')[0] ?? 'validation/hw/out/round2';
const reports: ToneReport[] = [];
for (const meta of metas) {
  const r = await runTone({ meta, python: process.env.RFTK_PY, outDir: out });
  reports.push(r);
  console.log(
    `${r.recording.name}: ${r.summary.verdict.toUpperCase()}  pass ${r.summary.pass}  fail ${r.summary.fail}  n/a ${r.summary.na}  backends ${r.backends.ran.join(',')}`,
  );
  for (const m of r.metrics)
    for (const c of m.checks) if (c.status === 'fail') console.log(`  FAIL ${m.id}: ${c.group}: ${c.name} (diff ${c.diff}, tol ${c.tol})`);
}
const groups = [levelSweep(reports), ppmConsistency(reports)];
writeFileSync(`${out}/group-checks.json`, `${JSON.stringify(groups, null, 1)}\n`);
for (const g of groups) {
  console.log(`${g.name}: ${g.status.toUpperCase()}${g.naReason ? ` (${g.naReason})` : ''}`);
  for (const grp of g.groups)
    for (const p of grp.points)
      if (p.status === 'fail') console.log(`  FAIL ${grp.key}: ${p.name} diff ${p.diff.toFixed(4)} tol ${p.tol.toFixed(4)}`);
}
process.exit(reports.every((r) => r.summary.verdict === 'pass') && groups.every((g) => g.status !== 'fail') ? 0 : 1);
