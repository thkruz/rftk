// Summarise a Stryker JSON report and apply the per-file score ratchet (docs/validation/MUTATION.md).
//
// usage: node research/mutation/summarize.mjs <report.json> [--mode full|ignoreStatic] [--check] [--update] [--survivors <file>]
//
// Mathematical score = (killed + timeout) / (all valid mutants - diagnostic-only mutants).
// A mutant is diagnostic-only when its only possible effect is error-message text:
//   1. any mutant whose span lies inside the arguments of `new <Name>Error(...)`, or
//   2. a StringLiteral mutant that lies inside the arguments of a `require<Name>(...)` validator call
//      (src/core/validate.ts: the string arguments there are the parameter name and the unit label, used only in the message).
// String mutants that change meaning (enum keys, family names, hand: 'rhcp') are outside both and keep counting.
//
// Three metrics per file, each ratcheted independently in docs/validation/mutation-scores.json:
//   raw         killed+timeout over all valid mutants (diagnostic ones included)
//   adjusted    the mathematical score above (diagnostic-only mutants excluded)
//   unresolved  surviving non-diagnostic mutants not listed in docs/validation/mutation-equivalents.json; must not increase
// Files at or above 90% adjusted are held at their stored value (never below 90); files below 90% are held at their measured baseline.
// --check   exit 1 if a metric regressed against the stored value (report-only without it)
// --update  raise raw/adjusted and lower unresolved (never the other way) and add files that are not stored yet
import { readFileSync, writeFileSync } from 'node:fs';

const args = process.argv.slice(2);
const flag = (n) => args.includes(n);
const opt = (n) => (args.includes(n) ? args[args.indexOf(n) + 1] : undefined);
const rep = args.find((a) => !a.startsWith('--') && a !== opt('--mode') && a !== opt('--survivors'));
const mode = opt('--mode') ?? 'full';
const scoresPath = 'docs/validation/mutation-scores.json';
const TARGET = 90;
const LONG_TERM = 95;

const r = JSON.parse(readFileSync(rep, 'utf8'));
const matrix = JSON.parse(readFileSync('docs/validation/matrix.json', 'utf8'));
const status = new Map(matrix.rows.filter((x) => x.export).map((x) => [x.export, x.status]));

function offsetOf(lineStarts, pos) {
  return lineStarts[pos.line - 1] + (pos.column - 1);
}

/** Is the mutant span inside the argument list of a call whose callee text matches `calleeRe`? */
function insideCallArgs(source, start, calleeRe) {
  let depth = 0;
  for (let i = start - 1; i >= 0; i--) {
    const c = source[i];
    if (c === ')') depth++;
    else if (c === '(') {
      if (depth === 0) {
        if (calleeRe.test(source.slice(Math.max(0, i - 60), i))) return true;
        // some other call or grouping: keep walking outwards
      } else depth--;
    }
    if (c === ';' && depth === 0) return false;
  }
  return false;
}

function isDiagnostic(source, lineStarts, m) {
  const start = offsetOf(lineStarts, m.location.start);
  if (insideCallArgs(source, start, /new\s+\w*Error\s*$/u)) return true;
  if (m.mutatorName === 'StringLiteral' && insideCallArgs(source, start, /\brequire[A-Z]\w*\s*$/u)) return true;
  return false;
}

let equivalents = [];
try {
  equivalents = JSON.parse(readFileSync('docs/validation/mutation-equivalents.json', 'utf8')).equivalents;
} catch {}
const isEquivalent = (name, m, lineText) =>
  equivalents.some((e) => name.endsWith(e.file) && e.mutator === m.mutatorName && e.line === lineText && e.replacement === m.replacement);

const files = {};
const lines = [];
for (const [file, f] of Object.entries(r.files)) {
  const name = file.replace(/\\/g, '/');
  const source = f.source;
  const src = source.split('\n');
  const lineStarts = [];
  let acc = 0;
  for (const l of src) {
    lineStarts.push(acc);
    acc += l.length + 1;
  }
  const enclosing = (ln) => {
    for (let i = ln - 1; i >= 0; i--) {
      const m = /^(?:export )?(?:function|const) ([A-Za-z0-9_]+)/.exec(src[i]);
      if (m) return m[1];
    }
    return '?';
  };
  const t = { unresolved: 0, equivalent: 0, killed: 0, survived: 0, timeout: 0, nocov: 0, diagnostic: 0, diagnosticSurvived: 0, total: 0 };
  for (const m of f.mutants) {
    if (m.status === 'Ignored' || m.status === 'CompileError' || m.status === 'RuntimeError') continue;
    t.total++;
    const diag = isDiagnostic(source, lineStarts, m);
    const undetected = m.status === 'Survived' || m.status === 'NoCoverage';
    if (diag) {
      t.diagnostic++;
      if (undetected) t.diagnosticSurvived++;
      continue;
    }
    if (m.status === 'Killed') t.killed++;
    else if (m.status === 'Timeout') t.timeout++;
    else if (m.status === 'NoCoverage') t.nocov++;
    else t.survived++;
    if (undetected) {
      const eq = isEquivalent(name, m, src[m.location.start.line - 1].trim());
      if (eq) t.equivalent++;
      else t.unresolved++;
      const fn = enclosing(m.location.start.line);
      lines.push(
        `${eq ? 'equivalent' : m.status}\t${name}:${m.location.start.line}\t${fn}\t${status.get(fn) ?? 'internal/const'}\t${m.mutatorName}\t${src[m.location.start.line - 1].trim()}\t=> ${m.replacement}`,
      );
    }
  }
  const counted = t.total - t.diagnostic;
  t.score = counted === 0 ? 100 : (100 * (t.killed + t.timeout)) / counted;
  t.rawScore = (100 * (t.killed + t.timeout + (t.diagnostic - t.diagnosticSurvived))) / t.total;
  files[name] = t;
}

const sum = Object.values(files).reduce(
  (a, t) => ({ det: a.det + t.killed + t.timeout, counted: a.counted + t.total - t.diagnostic, diag: a.diag + t.diagnostic }),
  { det: 0, counted: 0, diag: 0 },
);
for (const [n, t] of Object.entries(files).sort()) {
  console.log(
    `${n}\tmutants=${t.total}\tdiagnostic=${t.diagnostic}\tkilled=${t.killed}\ttimeout=${t.timeout}\tsurvived=${t.survived}\tnocov=${t.nocov}\tunresolved=${t.unresolved}\tequivalent=${t.equivalent}\tscore=${t.score.toFixed(1)}%\t(raw ${t.rawScore.toFixed(1)}%)`,
  );
}
console.log(`ALL\tcounted=${sum.counted}\tdiagnostic-excluded=${sum.diag}\tscore=${((100 * sum.det) / sum.counted).toFixed(1)}%`);
const out = opt('--survivors');
if (out) writeFileSync(out, lines.join('\n'));

let stored = { schema: 1, target: TARGET, longTerm: LONG_TERM, modes: {} };
try {
  stored = JSON.parse(readFileSync(scoresPath, 'utf8'));
} catch {}
stored.modes[mode] ??= {};
const base = stored.modes[mode];
let failed = 0;
const fl = (x) => Math.floor(x * 10) / 10;
for (const [n, t] of Object.entries(files)) {
  const cur = { raw: fl(t.rawScore), adjusted: fl(t.score), unresolved: t.unresolved };
  const prev = base[n];
  if (prev === undefined) {
    console.log(`ratchet ${n}: not stored; adjusted ${cur.adjusted}% ${cur.adjusted >= TARGET ? 'meets' : 'is below'} the ${TARGET}% target`);
    if (flag('--update')) base[n] = cur;
    continue;
  }
  const floorAdj = Math.max(prev.adjusted, prev.adjusted >= TARGET ? TARGET : 0);
  if (cur.raw < prev.raw) { console.log(`ratchet FAIL ${n}: raw ${cur.raw}% < stored ${prev.raw}%`); failed++; }
  if (cur.adjusted < floorAdj) { console.log(`ratchet FAIL ${n}: adjusted ${cur.adjusted}% < stored ${floorAdj}%`); failed++; }
  if (cur.unresolved > prev.unresolved) { console.log(`ratchet FAIL ${n}: unresolved ${cur.unresolved} > stored ${prev.unresolved}`); failed++; }
  if (flag('--update')) base[n] = { raw: Math.max(cur.raw, prev.raw), adjusted: Math.max(cur.adjusted, prev.adjusted), unresolved: Math.min(cur.unresolved, prev.unresolved) };
}
if (flag('--update')) {
  stored.modes[mode] = Object.fromEntries(Object.entries(base).sort());
  writeFileSync(scoresPath, `${JSON.stringify(stored, null, 2)}\n`);
  console.log(`updated ${scoresPath} (${mode})`);
}
if (failed && flag('--check')) process.exit(1);
if (failed) console.log('(report-only: pass --check to fail)');
