/**
 * With `--check` nothing is written: the report is rebuilt in memory and compared with the tracked
 * docs/reports/accuracy-report.{json,md}; the run fails if they differ (see "Freshness" below).
 *
 * Builds docs/reports/accuracy-report.{json,md} from per-case results written by the test run
 * (reports/tmp/*.json) and the model registry (docs/models/registry.json).
 *
 * Guards against vacuous claims: a model whose registry status is "validated" but which has no recorded
 * cases, or any failing case, makes the script exit non-zero. Results older than the newest source file
 * are rejected (run `pnpm test` first).
 */
import { execSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { CaseResult } from '../validation/lib/fixtures';

const checkOnly = process.argv.includes('--check');
const root = join(import.meta.dirname, '..');
const tmp = join(root, 'reports', 'tmp');
const registry = JSON.parse(readFileSync(join(root, 'docs', 'models', 'registry.json'), 'utf8')) as {
  models: {
    id: string;
    title: string;
    status: string;
    method: string;
    domain: string;
    approximations: string[];
    unsupported: string[];
    branches: { id: string; coveredBy: string }[];
  }[];
};
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')) as { version: string };

const newestSource = Math.max(...['src', 'validation/fixtures'].flatMap((d) => walk(join(root, d))).map((f) => statSync(f).mtimeMs));
function walk(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(join(dir, e.name)) : [join(dir, e.name)]));
}

const results: CaseResult[] = [];
for (const f of readdirSync(tmp).filter((n) => n.endsWith('.json'))) {
  const p = join(tmp, f);
  if (statSync(p).mtimeMs < newestSource) throw new Error(`${f} is older than the sources; run pnpm test first`);
  results.push(...(JSON.parse(readFileSync(p, 'utf8')) as CaseResult[]));
}

interface Stat {
  /** `private`: the expected values are ITU-derived data kept outside this repository (docs/validation/PRIVATE-VALIDATION.md). */
  data?: 'private';
  model: string;
  output: string;
  unit: string;
  evidence: string[];
  editions: string[];
  total: number;
  distinctInputs: number;
  passed: number;
  failed: number;
  maxAbsError: number;
  maxRelError: number | null;
  meanSignedError: number;
  worstCase: string;
  errorPercentiles: { p50: number; p95: number; max: number };
  domain: Record<string, [number, number]>;
}

const groups = new Map<string, CaseResult[]>();
for (const r of results) {
  const k = `${r.model}\u0000${r.output}\u0000${r.data ?? ''}`;
  groups.set(k, [...(groups.get(k) ?? []), r]);
}
const stats: Stat[] = [];
for (const rs of groups.values()) {
  const abs = rs.map((r) => Math.abs(r.absError)).sort((a, b) => a - b);
  const rel = rs.filter((r) => r.relError !== null).map((r) => Math.abs(r.relError as number));
  const worst = rs.reduce((w, r) => (Math.abs(r.absError) > Math.abs(w.absError) ? r : w));
  const domain: Record<string, [number, number]> = {};
  for (const r of rs)
    for (const [k, v] of Object.entries(r.domain))
      if (typeof v === 'number') {
        const d = domain[k] ?? [v, v];
        domain[k] = [Math.min(d[0], v), Math.max(d[1], v)];
      }
  const q = (p: number) => abs[Math.min(abs.length - 1, Math.floor(p * abs.length))] as number;
  stats.push({
    ...(rs[0]!.data ? { data: rs[0]!.data } : {}),
    model: rs[0]!.model,
    output: rs[0]!.output,
    unit: rs[0]!.unit,
    evidence: [...new Set(rs.map((r) => r.evidence))],
    editions: [...new Set(rs.map((r) => `${r.sourceId} ${r.edition}`))],
    total: rs.length,
    distinctInputs: new Set(rs.map((r) => r.inputKey)).size,
    passed: rs.filter((r) => r.pass).length,
    failed: rs.filter((r) => !r.pass).length,
    maxAbsError: abs[abs.length - 1] as number,
    maxRelError: rel.length ? Math.max(...rel) : null,
    meanSignedError: rs.reduce((s, r) => s + r.absError, 0) / rs.length,
    worstCase: worst.caseId,
    errorPercentiles: { p50: q(0.5), p95: q(0.95), max: abs[abs.length - 1] as number },
    // Input ranges of private rows would be min/max of the private fixture inputs: not emitted. The report shows the documented
    // model domain from the registry for them instead.
    domain: rs[0]!.data === 'private' ? {} : domain,
  });
}
/**
 * Private-data checks. A run without RFTK_PRIVATE_DATA records no private cases, so their aggregate rows are carried over
 * from the tracked report (aggregates only: counts, error statistics, domain ranges, never the reference values). A run
 * with private data recomputes them, and --check then proves the tracked rows are what that data produces.
 */
let carriedCases = 0;
if (!results.some((r) => r.data === 'private')) {
  const trackedPath = join(root, 'docs', 'reports', 'accuracy-report.json');
  if (existsSync(trackedPath)) {
    const carried = (JSON.parse(readFileSync(trackedPath, 'utf8')) as { outputs: Stat[] }).outputs.filter((o) => o.data === 'private');
    stats.push(...carried);
    carriedCases = carried.reduce((n, o) => n + o.total, 0);
  }
}
stats.sort((a, b) => (a.model + a.output + (a.data ?? '')).localeCompare(b.model + b.output + (b.data ?? '')));
const totalCases = results.length + carriedCases;

const problems: string[] = [];
const models = registry.models.map((m) => {
  const own = stats.filter((s) => s.model === m.id);
  const failed = own.reduce((n, s) => n + s.failed, 0);
  if (m.status === 'validated' && own.length === 0) problems.push(`${m.id}: registry says validated but no cases ran`);
  if (failed > 0) problems.push(`${m.id}: ${failed} failing cases`);
  const uncovered = m.branches.filter((b) => !b.coveredBy).map((b) => b.id);
  return { ...m, outputs: own.length, cases: own.reduce((n, s) => n + s.total, 0), failed, uncoveredBranches: uncovered };
});
for (const s of stats)
  if (!registry.models.some((m) => m.id === s.model)) problems.push(`${s.model}: results exist but model is not in the registry`);

let rev = 'unknown';
try {
  rev =
    execSync('git rev-parse --short HEAD', { cwd: root }).toString().trim() +
    (execSync('git status --porcelain src validation', { cwd: root }).toString().trim() ? '-dirty' : '');
} catch {}
const matrixRows = (
  JSON.parse(readFileSync(join(root, 'docs', 'validation', 'matrix.json'), 'utf8')) as {
    rows: { id: string; status: string; modelValidity?: { value: string; basis: string } }[];
  }
).rows;
const modelValidity = matrixRows
  .filter((r) => r.modelValidity)
  .map((r) => ({ id: r.id, status: r.status, value: r.modelValidity?.value ?? '', basis: r.modelValidity?.basis ?? '' }))
  .sort((a, b) => a.id.localeCompare(b.id));
const report = {
  schema: 'rftk-accuracy-report/1',
  version: pkg.version,
  revision: rev,
  generated: new Date().toISOString(),
  node: process.version,
  totalCases,
  problems,
  models,
  outputs: stats,
  modelValidity,
};
const reportsDir = join(root, 'docs', 'reports');

function headerLine(revision: string, generated: string, node: string): string {
  return `Version ${pkg.version}, revision ${revision}, ${generated}, Node ${node}. ${totalCases} recorded checks.`;
}
const g = (n: number | null) => (n === null ? 'n/a' : n === 0 ? '0' : n.toExponential(2));
const md: string[] = [
  `# rftk numerical accuracy report`,
  '',
  headerLine(rev, report.generated, process.version),
  '',
  'Numerical agreement with a published standard shows implementation fidelity only. It says nothing about how well the',
  'standard predicts real links; see the "Physical model uncertainty" column in docs/models/*.md.',
  '',
  problems.length ? `**Problems (${problems.length}):**\n${problems.map((p) => `- ${p}`).join('\n')}` : '**Problems:** none.',
  '',
  '## Models',
  '',
  '| Model | Status | Method | Outputs | Checks | Failed | Uncovered branches | Unsupported |',
  '| --- | --- | --- | ---: | ---: | ---: | --- | --- |',
  ...models.map(
    (m) =>
      `| ${m.id} | ${m.status} | ${m.method} | ${m.outputs} | ${m.cases} | ${m.failed} | ${m.uncoveredBranches.join(', ') || 'none'} | ${m.unsupported.join('; ') || 'none'} |`,
  ),
  '',
  '## Outputs',
  '',
  '| Model | Output | Data | Unit | Checks | Distinct inputs | Pass | Fail | Max abs err | Max rel err | Mean signed | p95 abs | Evidence | Domain covered |',
  '| --- | --- | --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- | --- |',
  ...stats.map(
    (s) =>
      `| ${s.model} | ${s.output} | ${s.data ?? 'public'} | ${s.unit} | ${s.total} | ${s.distinctInputs} | ${s.passed} | ${s.failed} | ${g(s.maxAbsError)} | ${g(s.maxRelError)} | ${g(s.meanSignedError)} | ${g(s.errorPercentiles.p95)} | ${s.evidence.join(', ')} | ${
        s.data === 'private'
          ? `documented model domain: ${registry.models.find((m) => m.id === s.model)?.domain ?? 'not recorded'}`
          : Object.entries(s.domain)
              .map(([k, [a, b]]) => `${k} ${+a.toPrecision(4)}..${+b.toPrecision(4)}`)
              .join('; ')
      } |`,
  ),
  '',
  '## Physical model validity',
  '',
  'Verified in docs/validation/matrix.json means the implementation matches its stated model. It does not mean the model',
  'matches real hardware. Rows below carry a separate model validity property; a row not listed has not been assessed.',
  '',
  ...(modelValidity.length
    ? [
        '| Row | Verification status | Model validity | Basis |',
        '| --- | --- | --- | --- |',
        ...modelValidity.map((r) => `| ${r.id} | ${r.status} | ${r.value} | ${r.basis} |`),
      ]
    : ['No row records a model validity yet.']),
  '',
  '## Sources',
  '',
  ...[...new Set(stats.flatMap((s) => s.editions))].map((e) => `- ${e}`),
  '',
];
const jsonText = `${JSON.stringify(report, null, 1)}\n`;
const mdText = md.join('\n');

/**
 * Freshness. Three values change on every run or commit without the numbers changing: the generation time, the git
 * revision (and its -dirty suffix) and the Node version. They are replaced by a fixed token on both sides before the
 * comparison; every number, model row, source and problem line is compared exactly.
 */
const VOLATILE = '<volatile>';
function normaliseJson(text: string): string {
  const o = JSON.parse(text) as Record<string, unknown>;
  o.generated = VOLATILE;
  o.revision = VOLATILE;
  o.node = VOLATILE;
  return JSON.stringify(o);
}
function normaliseMd(text: string): string {
  return text.replace(
    /^Version (.*?), revision .*?, Node \S+\. (\d+ recorded checks\.)$/mu,
    `Version $1, revision ${VOLATILE}, ${VOLATILE}, Node ${VOLATILE}. $2`,
  );
}
if (checkOnly) {
  const stale: string[] = [];
  const trackedJson = join(reportsDir, 'accuracy-report.json');
  const trackedMd = join(reportsDir, 'accuracy-report.md');
  if (!existsSync(trackedJson) || normaliseJson(readFileSync(trackedJson, 'utf8')) !== normaliseJson(jsonText))
    stale.push('docs/reports/accuracy-report.json');
  if (!existsSync(trackedMd) || normaliseMd(readFileSync(trackedMd, 'utf8')) !== normaliseMd(mdText))
    stale.push('docs/reports/accuracy-report.md');
  if (stale.length) {
    console.error(`accuracy report is out of date (${stale.join(', ')}): the tracked files differ from a fresh regeneration.`);
    console.error('Regenerate with `pnpm test && pnpm report`, then commit docs/reports/.');
    process.exit(1);
  }
  console.log('accuracy report: tracked files match a fresh regeneration');
  process.exit(0);
}
mkdirSync(reportsDir, { recursive: true });
writeFileSync(join(reportsDir, 'accuracy-report.json'), jsonText);
writeFileSync(join(reportsDir, 'accuracy-report.md'), mdText);
console.log(`${totalCases} checks, ${stats.length} outputs, ${problems.length} problems`);
if (problems.length) {
  console.error(problems.join('\n'));
  process.exit(1);
}
