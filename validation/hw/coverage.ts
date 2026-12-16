/**
 * Estimator coverage test: do repeated recordings of one unchanging source scatter as much as the harness says one recording should?
 *
 * pnpm hw:coverage -- --group <label>:<dir>:<noise|fm>:<centreHz>:<channelHz|->:<gainDb> [--group ...] [--out <dir>] [--work <dir>]
 *
 * <dir> holds raw cu8 files (only those whose name starts with <label>) (rtl_sdr output, 2 bytes per complex sample), all recorded with the same settings, at --rate (default 2048000).
 * For every file the production TypeScript backend is run through `runHarness` (no reference, no other backend) and the metric values and
 * the predicted one-recording standard deviation `sd1` (TOLERANCES.md section 10) are read from the report. Nothing is fitted: sd1 comes
 * from the harness's documented formulas and the recording's own spectrum. Per group and metric the script reports:
 *   - the empirical standard deviation of the repeats and its ratio to the predicted one (RMS of the per-recording predictions),
 *   - the two-sided chi-square p-value of (n - 1) s^2 / sd1^2 on n - 1 degrees of freedom,
 *   - the fraction of repeats whose distance from the group mean exceeds K sd1 (K = 5, the coverage factor of every tolerance),
 *   - the ratio again from successive differences (slow drift cancels),
 *   - the lag-1 autocorrelation of the series (a value far from 0 means the repeats are not independent: drift or programme content).
 * Receive-only: the script reads files and never touches a radio.
 */
import { copyFileSync, mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { K, type Row, summarise } from './coverage-stats.js';
import { runHarness } from './harness.js';

interface Group {
  label: string;
  dir: string;
  kind: 'noise' | 'fm';
  centreHz: number;
  channelHz: number | null;
  gainDb: number;
}
async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const all = (flag: string) => args.flatMap((a, i) => (a === flag ? [args[i + 1] as string] : []));
  const out = all('--out')[0] ?? 'validation/hw/out/coverage';
  const work = all('--work')[0] ?? `${out}/work`;
  const rate = Number(all('--rate')[0] ?? 2048000);
  const groups: Group[] = all('--group').map((g) => {
    // The directory may contain a drive colon, so split from the right: label first, the last four fields after the directory.
    const f = g.split(':');
    const label = f.shift() as string;
    const gain = Number(f.pop());
    const ch = f.pop() as string;
    const centre = Number(f.pop());
    const kind = f.pop() as 'noise' | 'fm';
    return { label, dir: f.join(':'), kind, centreHz: centre, channelHz: ch === '-' ? null : Number(ch), gainDb: gain };
  });
  if (groups.length === 0) {
    console.error(
      'usage: hw:coverage --group <label>:<dir>:<noise|fm>:<centreHz>:<channelHz|->:<gainDb> [--out <dir>] [--work <dir>] [--rate <Hz>]',
    );
    process.exit(2);
  }
  mkdirSync(work, { recursive: true });
  const rows: Row[] = [];
  const raw: Record<string, Record<string, { v: number[]; sd: number[] }>> = {};
  for (const g of groups) {
    const files = readdirSync(g.dir)
      .filter((f) => f.endsWith('.cu8') && f.startsWith(g.label))
      .sort();
    const acc: Record<string, { v: number[]; sd: number[]; unit: string }> = {};
    for (const f of files) {
      const base = f.replace(/\.cu8$/, '');
      copyFileSync(join(g.dir, f), join(work, `${base}.sigmf-data`));
      const meta = {
        global: {
          'core:datatype': 'cu8',
          'core:sample_rate': rate,
          'core:version': '1.0.0',
          'core:hw': 'RTL-SDR',
          'core:description': `coverage repeat ${g.label}`,
          'rftk:kind': g.kind,
          'rftk:tuner_gain_db': g.gainDb,
          ...(g.channelHz === null ? {} : { 'rftk:channel_hz': g.channelHz }),
        },
        captures: [{ 'core:sample_start': 0, 'core:frequency': g.centreHz }],
        annotations: [],
      };
      const metaPath = join(work, `${base}.sigmf-meta`);
      writeFileSync(metaPath, JSON.stringify(meta));
      const rep = await runHarness({ meta: metaPath, outDir: work, backends: ['ts'] });
      for (const m of rep.metrics) {
        const v = m.values.ts;
        if (m.sd1 === undefined || v === null || v === undefined) continue;
        let a = acc[m.id];
        if (!a) {
          a = { v: [], sd: [], unit: m.unit };
          acc[m.id] = a;
        }
        a.v.push(v);
        a.sd.push(m.sd1);
      }
      for (const ext of ['sigmf-data', 'sigmf-meta', 'report.json', 'report.md', 'ref.json', 'refcfg.json'])
        rmSync(join(work, `${base}.${ext}`), { force: true });
    }
    raw[g.label] = {};
    for (const [metric, a] of Object.entries(acc)) {
      raw[g.label]![metric] = { v: a.v, sd: a.sd };
      if (a.v.length >= 10) rows.push(summarise(g.label, metric, a.unit, a.v, a.sd));
    }
  }
  mkdirSync(out, { recursive: true });
  writeFileSync(join(out, 'coverage.json'), `${JSON.stringify({ k: K, rows, raw }, null, 1)}\n`);
  const f = (x: number) => (Math.abs(x) >= 1e4 || (Math.abs(x) < 1e-3 && x !== 0) ? x.toExponential(3) : x.toFixed(4));
  const L = [
    '| group | metric | n | mean | sd empirical | sd predicted | ratio | chi-square p | beyond K sd | 5 sd / empirical sd | lag-1 | ratio (successive differences) |',
    '| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |',
    ...rows.map(
      (r) =>
        `| ${r.group} | ${r.metric} (${r.unit}) | ${r.n} | ${f(r.mean)} | ${f(r.sdEmpirical)} | ${f(r.sdPredicted)} | ${r.ratio.toFixed(2)} | ${r.pTwoSided.toExponential(2)} | ${(100 * r.fractionBeyondK).toFixed(0)} % | ${r.toleranceOverEmpiricalSd.toFixed(2)} | ${r.lag1.toFixed(2)} | ${r.ratioSuccessive.toFixed(2)} |`,
    ),
  ];
  writeFileSync(join(out, 'coverage.md'), `${L.join('\n')}\n`);
  console.log(L.join('\n'));
}

await main();
