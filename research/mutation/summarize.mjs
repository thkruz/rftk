// Summarise a Stryker JSON report: per file/group counts, scores, survivors with enclosing function and Verified status.
// usage: node research/mutation/summarize.mjs <report.json> [survivors.txt]
import { readFileSync, writeFileSync } from 'node:fs';
const [, , rep, out] = process.argv;
const r = JSON.parse(readFileSync(rep, 'utf8'));
const matrix = JSON.parse(readFileSync('docs/validation/matrix.json', 'utf8'));
const status = new Map(matrix.rows.filter((x) => x.export).map((x) => [x.export, x.status]));
const group = (f) => (f.includes('antenna') ? '1 antenna' : f.includes('modem') ? '2 modem' : '3 fundamentals');
const tot = {};
const add = (k, s) => {
  tot[k] ??= { Killed: 0, Survived: 0, Timeout: 0, NoCoverage: 0, Ignored: 0, CompileError: 0, RuntimeError: 0 };
  tot[k][s] = (tot[k][s] ?? 0) + 1;
};
const lines = [];
const seen68 = { n: 0 };
// Manual triage (see REPORT.md): a-msg = error-message text only, a = equivalent, b = real test gap, c = Unverified function (out of scope).
function triage(file, line, mut, st, fnStatus) {
  const f = file.split('/').pop();
  if (st === 'Timeout') return 'detected';
  if (fnStatus === 'Unverified') return 'c';
  if (mut === 'StringLiteral') return 'a-msg';
  const k = `${f}:${line}`;
  if (['dish.ts:78', 'dish.ts:89', 'polarization.ts:75', 'f1245.ts:62', 'f1245.ts:64', 'fundamentals.ts:76', 'dvbs2-modcod.ts:164', 'error-rate.ts:19', 'error-rate.ts:22', 'error-rate.ts:25', 'pulse-shaping.ts:32', 'pulse-shaping.ts:33', 'pulse-shaping.ts:88', 'pulse-shaping.ts:93', 'pulse-shaping.ts:149'].includes(k)) return 'a';
  if (k === 'pulse-shaping.ts:150') return mut === 'ConditionalExpression' ? 'b' : 'a';
  if (k === 'pulse-shaping.ts:68') return mut === 'ConditionalExpression' && seen68.n++ === 0 ? 'b' : 'a';
  return 'b';
}
const tri = {};
for (const [file, f] of Object.entries(r.files)) {
  const name = file.replace(/\\/g, '/');
  const src = f.source.split('\n');
  const enclosing = (ln) => {
    for (let i = ln - 1; i >= 0; i--) {
      const m = /^(?:export )?(?:function|const) ([A-Za-z0-9_]+)/.exec(src[i]);
      if (m) return m[1];
    }
    return '?';
  };
  for (const m of f.mutants) {
    add(name, m.status); add(group(name), m.status); add('ALL', m.status);
    if (m.status === 'Survived' || m.status === 'NoCoverage' || m.status === 'Timeout') {
      const fn = enclosing(m.location.start.line);
      const t = triage(name, m.location.start.line, m.mutatorName, m.status, status.get(fn));
      for (const key of [group(name), name, 'ALL']) { tri[key] ??= {}; tri[key][t] = (tri[key][t] ?? 0) + 1; }
      lines.push(`${t}\t${m.status}\t${name}:${m.location.start.line}\t${fn}\t${status.get(fn) ?? 'internal/const'}\t${m.mutatorName}\t${src[m.location.start.line - 1].trim()}\t=> ${m.replacement}`);
    }
  }
}
const rows = Object.entries(tot).sort().map(([k, t]) => {
  const det = t.Killed + t.Timeout, valid = det + t.Survived + t.NoCoverage;
  return `${k}\tmutants=${valid}\tkilled=${t.Killed}\tsurvived=${t.Survived}\ttimeout=${t.Timeout}\tnocov=${t.NoCoverage}\tscore=${((100 * det) / valid).toFixed(1)}%`;
});
console.log(rows.join('\n'));
console.log('triage', JSON.stringify(tri, null, 1));
if (out) writeFileSync(out, lines.join('\n'));
