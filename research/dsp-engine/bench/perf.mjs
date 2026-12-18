// Reproducible performance harness for the DSP engine study. One command: `node bench/perf.mjs all`.
//
//   node bench/perf.mjs toolchain                       record pinned toolchain versions + machine state -> <out>/toolchain.json
//   node bench/perf.mjs build [--fft hand|rustfft]      cargo native + wasm scalar + wasm simd128, esbuild bundle -> rust/target, dist/
//   node bench/perf.mjs fixtures                        generate the deterministic fixtures into <fixtures> (skips if present)
//   node bench/perf.mjs run [--profile quick|full] [--out dir] [--browser]   run the Node and native matrices (and Brave with --browser)
//   node bench/perf.mjs baseline [--repeats 5] [--profile quick] [--name n]   repeat `run`, derive per-cell medians and the noise band
//   node bench/perf.mjs check [--baseline file] [--run dir]                   compare a run against a baseline; exit 1 on regression
//   node bench/perf.mjs all                             toolchain + build + fixtures + run + check (needs baselines/<name>.json)
//
// Run it from research/dsp-engine with RUSTUP_HOME / CARGO_HOME set if the toolchain is not on PATH. Scratch output goes to --out
// (default <os tmpdir>/rftk-perf-runs/<timestamp>); nothing is written into the repo except baselines/ and dist/ (ignored).
//
// Regression rule (see baselines/README.md): a cell regresses when its real-time factor (RTF = mean processing time / block period)
// exceeds baseline_median * (1 + band), where band is the per-implementation noise band recorded in the baseline: the largest relative
// range (max - min) / median seen over the repeated baseline runs of any cell of that implementation, floored at 5 percent. Cells with
// RTF >= 1 (saturated, loss expected) are only checked for an RTF increase; cells that lost 0 samples in the baseline must lose 0 now.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync, readdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { cpus, platform, release, tmpdir, totalmem } from 'node:os';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '..'); // research/dsp-engine
const argv = process.argv.slice(2);
const cmd = argv[0] ?? 'all';
const opt = (k, d) => { const i = argv.indexOf(`--${k}`); return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[i + 1] : d; };
const flag = (k) => argv.includes(`--${k}`);
const stamp = new Date().toISOString().replace(/[:.]/g, '-');
const outDir = resolve(opt('out', join(tmpdir(), 'rftk-perf-runs', stamp)));
const fixDir = resolve(opt('fixtures', join(root, 'fixtures'))); // gitignored
const exe = process.platform === 'win32' ? '.exe' : '';
const nativeBin = join(root, 'rust/target/release', `bench-native${exe}`);
const BRAVE = 'C:/Program Files/BraveSoftware/Brave-Browser/Application/brave.exe';

const PROFILES = {
  // quick: the cells that decide the architecture, 4 s each (5 s wall with warm-up). full: the whole existing matrix, 10 s each.
  quick: { seconds: 4, scenarios: ['chain_u8', 'full', 'wf_chan', 'ch4'], rates: [2.4, 8, 20] },
  full: { seconds: 10, scenarios: ['chain_u8', 'chain_i8', 'full', 'wf_chan', 'ch4', 'ch8'], rates: [2.4, 8, 20] },
};
const profile = PROFILES[opt('profile', 'quick')];
const pname = opt('profile', 'quick');

const sh = (c, a, o = {}) => {
  const r = spawnSync(c, a, { encoding: 'utf8', maxBuffer: 1 << 28, cwd: root, shell: false, ...o });
  if (r.status !== 0 && !o.allowFail) throw new Error(`${c} ${a.join(' ')} failed (${r.status}): ${(r.stderr || r.stdout || '').slice(-600)}`);
  return (r.stdout ?? '').trim();
};
const tryVer = (c, a) => { try { return sh(c, a, { allowFail: false }).split('\n')[0]; } catch { return 'unavailable'; } };
const sha256 = (f) => (existsSync(f) ? createHash('sha256').update(readFileSync(f)).digest('hex') : null);
const cpuLoad = () => {
  const v = [];
  for (let i = 0; i < 5; i++) { const t = sh('powershell', ['-NoProfile', '-Command', '(Get-CimInstance Win32_Processor).LoadPercentage'], { allowFail: true }); v.push(Number(t.split('\n')[0]) || 0); }
  return Math.round(v.reduce((a, b) => a + b, 0) / v.length);
};

function toolchain() {
  mkdirSync(outDir, { recursive: true });
  const lock = readFileSync(join(root, 'rust/Cargo.lock'), 'utf8');
  const crate = (n) => /^version = "([^"]+)"/u.exec(lock.split(`name = "${n}"\n`)[1] ?? '')?.[1] ?? 'not in lock';
  const braveVer = sh('powershell', ['-NoProfile', '-Command', `(Get-Item '${BRAVE}').VersionInfo.ProductVersion`], { allowFail: true });
  const load = cpuLoad();
  const t = {
    date: new Date().toISOString(),
    node: process.version, v8: process.versions.v8,
    rustc: tryVer('rustc', ['--version']), cargo: tryVer('cargo', ['--version']), wasmBindgenCli: tryVer('wasm-bindgen', ['--version']),
    wasmTargetInstalled: sh('rustup', ['target', 'list', '--installed'], { allowFail: true }).split('\n'),
    crates: { rustfft: crate('rustfft'), wasmBindgen: crate('wasm-bindgen') },
    cargoLockSha256: sha256(join(root, 'rust/Cargo.lock')),
    esbuild: 'esbuild 0.28.2 (node_modules/.pnpm path pinned in bench/build-bench.mjs)',
    tsx: tryVer('node', ['-e', "console.log(require('../../node_modules/tsx/package.json').version)"]),
    brave: braveVer, bravePath: BRAVE,
    cpu: cpus()[0].model, logicalCpus: cpus().length, ramGiB: Math.round(totalmem() / 2 ** 30), os: `${platform()} ${release()}`,
    gitHead: tryVer('git', ['rev-parse', 'HEAD']), gitDirty: sh('git', ['status', '--porcelain', '--', '.'], { allowFail: true }).length > 0,
    fixtureSha256: { 'stream.rfxf': sha256(join(fixDir, 'stream.rfxf')) },
    cpuLoadPercentBeforeRun: load, machineIdle: load < 10,
    note: load < 10 ? 'machine idle (CPU load under 10 percent)' : `machine NOT idle: CPU load ${load} percent before the run`,
  };
  writeFileSync(join(outDir, 'toolchain.json'), JSON.stringify(t, null, 1));
  console.log('toolchain ->', join(outDir, 'toolchain.json'), '|', t.note);
  return t;
}

// Wasm flavours need separate target dirs because RUSTFLAGS differ; build them there and copy into dist/wasm/.
function buildWasm() {
  const fft = opt('fft', 'hand');
  const feat = fft === 'rustfft' ? ['--features', 'rustfft'] : [];
  const featSimd = fft === 'rustfft' ? ['--features', 'rustfft-wasm-simd'] : [];
  mkdirSync(join(root, 'dist/wasm'), { recursive: true });
  const one = (name, td, extra, env) => {
    sh('cargo', ['build', '--release', '--locked', '--target', 'wasm32-unknown-unknown', ...extra], { cwd: join(root, 'rust'), env: { ...process.env, CARGO_TARGET_DIR: join(root, 'rust/target', td), ...env } });
    const src = join(root, 'rust/target', td, 'wasm32-unknown-unknown/release/rftk_dsp.wasm');
    writeFileSync(join(root, 'dist/wasm', name), readFileSync(src));
    console.log(`  ${name} ${readFileSync(src).length} bytes`);
  };
  one('raw-scalar.wasm', 'w-scalar', feat, {});
  one('raw-simd.wasm', 'w-simd', featSimd, { RUSTFLAGS: '-C target-feature=+simd128' });
}

function buildAll() {
  const fft = opt('fft', 'hand');
  console.log('native build, fft =', fft);
  sh('cargo', ['build', '--release', '--locked', ...(fft === 'rustfft' ? ['--features', 'rustfft'] : [])], { cwd: join(root, 'rust') });
  console.log('wasm builds'); buildWasm();
  console.log('esbuild bundle'); sh('node', [join(root, 'build-bench.mjs')]);
}

function fixtures() {
  if (existsSync(join(fixDir, 'stream.rfxf'))) { console.log('fixtures present', fixDir); return; }
  mkdirSync(fixDir, { recursive: true });
  const tsx = ['--import', 'tsx'];
  sh('node', [...tsx, join(here, 'gen-fixtures.ts'), fixDir]);
  sh('node', [...tsx, join(here, 'gen-part2.ts'), fixDir]);
  console.log('fixtures ->', fixDir);
}

function run(dir) {
  mkdirSync(dir, { recursive: true });
  const { seconds, scenarios, rates } = profile;
  console.log(`run profile ${pname} -> ${dir}`);
  // Node matrix: ts, wasm, wasm-simd
  sh('node', ['--import', 'tsx', join(here, 'node-main.ts'), fixDir, join(root, 'dist'), dir, 'matrix', '--impl', 'ts,wasm,wasm-simd', '--rates', rates.join(','), '--scenarios', scenarios.join(','), '--seconds', String(seconds), '--label', 'node-matrix'], { stdio: 'inherit' });
  // Native matrix: native-matrix.mjs iterates all scenarios; pass only the profile's through env
  const res = [];
  for (const rate of rates) for (const sc of scenarios) {
    const r = spawnSyncJson(nativeBin, ['stream', join(fixDir, 'stream.rfxf'), '--scenario', sc, '--rate', String(rate), '--queue', '4', '--seconds', String(seconds)]);
    res.push({ ...r, impl: 'native', scenario: sc });
    console.log('native', sc, rate, 'rtf', r.rtf.toFixed(3));
  }
  writeFileSync(join(dir, 'native-matrix.json'), JSON.stringify({ results: res }, null, 1));
  if (flag('browser')) {
    const jobs = [];
    for (const impl of ['ts', 'wasm', 'wasm-simd']) for (const rate of rates) for (const scenario of scenarios) jobs.push({ type: 'stream', impl, scenario, rate, seconds, queue: 4 });
    const jf = join(dir, 'jobs-browser.json'); writeFileSync(jf, JSON.stringify(jobs));
    sh('node', [join(here, 'serve-browser.mjs'), fixDir, join(root, 'dist'), jf, join(dir, 'browser-matrix.json'), opt('port', '8140')], { stdio: 'inherit' });
  }
}
function spawnSyncJson(bin, a) {
  const r = spawnSync(bin, a, { encoding: 'utf8', maxBuffer: 1 << 28 });
  if (r.status !== 0) throw new Error(`${bin} ${a.join(' ')}: ${r.stderr.slice(0, 300)}`);
  return JSON.parse(r.stdout.trim().split('\n').pop());
}

// ---- cells, baseline, check ----
function cells(dir) {
  const m = new Map();
  const add = (suite, r) => m.set(`${suite}|${r.impl}|${r.scenario}|${r.rateMsps}`, { rtf: r.rtf, p99: r.procMs.p99, lost: r.samplesLost, impl: `${suite}:${r.impl}` });
  const pick = (f, suite, get) => { const p = join(dir, f); if (existsSync(p)) for (const r of get(JSON.parse(readFileSync(p, 'utf8')))) add(suite, r); };
  pick('node-matrix.json', 'node', (j) => j.results);
  pick('native-matrix.json', 'native', (j) => j.results);
  pick('browser-matrix.json', 'brave', (j) => j.results.filter((r) => !r.error).map((r) => r.result));
  return m;
}
const median = (a) => { const s = [...a].sort((x, y) => x - y); return s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2; };

function baseline() {
  const n = Number(opt('repeats', '5'));
  const name = opt('name', 'default');
  const dirs = [];
  for (let i = 0; i < n; i++) { const d = join(outDir, `rep${i + 1}`); run(d); dirs.push(d); }
  const all = dirs.map(cells);
  const out = { name, profile: pname, repeats: n, created: new Date().toISOString(), toolchain: existsSync(join(outDir, 'toolchain.json')) ? JSON.parse(readFileSync(join(outDir, 'toolchain.json'), 'utf8')) : null, cells: {}, noiseBand: {} };
  const spreadsByImpl = {};
  for (const key of all[0].keys()) {
    const vals = all.map((c) => c.get(key)).filter(Boolean);
    const rtfs = vals.map((v) => v.rtf);
    const med = median(rtfs);
    const range = (Math.max(...rtfs) - Math.min(...rtfs)) / med;
    out.cells[key] = { rtfMedian: med, rtfMin: Math.min(...rtfs), rtfMax: Math.max(...rtfs), relRange: range, p99Median: median(vals.map((v) => v.p99)), lostMax: Math.max(...vals.map((v) => v.lost)), n: vals.length };
    (spreadsByImpl[vals[0].impl] ??= []).push(range);
  }
  for (const [impl, v] of Object.entries(spreadsByImpl)) {
    const sorted = [...v].sort((a, b) => a - b);
    out.noiseBand[impl] = { band: Math.max(0.05, Number(sorted[sorted.length - 1].toFixed(3))), maxRelRange: sorted[sorted.length - 1], medianRelRange: median(v), cells: v.length, rule: 'max over cells of (max-min)/median across repeats, floored at 0.05' };
  }
  mkdirSync(join(root, 'baselines'), { recursive: true });
  const f = join(root, 'baselines', `${name}.json`);
  writeFileSync(f, JSON.stringify(out, null, 1));
  console.log('baseline ->', f);
  for (const [i, b] of Object.entries(out.noiseBand)) console.log(`  band ${i}: ${(b.band * 100).toFixed(1)}% (max range ${(b.maxRelRange * 100).toFixed(1)}%, median ${(b.medianRelRange * 100).toFixed(1)}%)`);
}

function check(dir) {
  const bf = resolve(opt('baseline', join(root, 'baselines', `${pname}.json`)));
  const base = JSON.parse(readFileSync(bf, 'utf8'));
  const cur = cells(dir);
  let bad = 0, n = 0;
  const lines = [];
  for (const [key, b] of Object.entries(base.cells)) {
    const c = cur.get(key);
    if (!c) { lines.push(`MISSING ${key}`); continue; }
    n++;
    const impl = [...cur.values()].find((v) => v === c).impl;
    const band = base.noiseBand[impl].band;
    const limit = b.rtfMedian * (1 + band);
    const bits = [];
    if (c.rtf > limit) bits.push(`RTF ${c.rtf.toFixed(3)} > ${limit.toFixed(3)} (baseline ${b.rtfMedian.toFixed(3)} +${(band * 100).toFixed(0)}%)`);
    if (b.lostMax === 0 && c.lost > 0) bits.push(`lost ${c.lost} samples (baseline 0)`);
    if (bits.length) { bad++; lines.push(`REGRESSION ${key}: ${bits.join('; ')}`); }
    else if (c.rtf < b.rtfMedian * (1 - band)) lines.push(`faster ${key}: ${c.rtf.toFixed(3)} vs ${b.rtfMedian.toFixed(3)} (outside band, consider a new baseline)`);
  }
  lines.forEach((l) => console.log(l));
  console.log(`check: ${n} cells, ${bad} regression(s) against ${bf}`);
  return bad;
}

if (cmd === 'toolchain') toolchain();
else if (cmd === 'build') buildAll();
else if (cmd === 'fixtures') fixtures();
else if (cmd === 'run') { toolchain(); run(outDir); }
else if (cmd === 'baseline') { fixtures(); toolchain(); baseline(); }
else if (cmd === 'check') process.exit(check(resolve(opt('run', outDir))) ? 1 : 0);
else if (cmd === 'all') { buildAll(); fixtures(); toolchain(); run(outDir); process.exit(check(outDir) ? 1 : 0); }
else { console.error('usage: node bench/perf.mjs toolchain|build|fixtures|run|baseline|check|all'); process.exit(2); }
