// Drives the harness in the installed Brave (never a downloaded browser): conformance of both WASM builds inside a dedicated
// Worker, and the transport scenarios in an isolated page (SharedArrayBuffer ring + transfer pool) and a non-isolated page
// (transfer pool only; the ring must refuse). Usage: node run-browser.mjs <out-dir> <native-result.json>
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { serve } from './server.mjs';

const [outDir = 'out', nativePath] = process.argv.slice(2);
const require = createRequire(import.meta.url);
const puppeteer = require('puppeteer-core');
const BRAVE = process.env.BRAVE_PATH ?? 'C:/Program Files/BraveSoftware/Brave-Browser/Application/brave.exe';
mkdirSync(outDir, { recursive: true });
const native = nativePath ? JSON.parse(readFileSync(nativePath, 'utf8')) : null;
const id = (c) => `${c.case}|${c.plan}|${c.name}`;

const browser = await puppeteer.launch({
  executablePath: BRAVE,
  headless: true,
  args: ['--no-first-run', '--disable-gpu', '--no-sandbox'],
});
const version = await browser.version();
const summary = { browser: version, brave: BRAVE, conformance: {}, transport: {}, env: {} };
let failures = 0;
const { srv: s1, url: isoUrl } = await serve(true);
const { srv: s2, url: plainUrl } = await serve(false);
try {
  for (const [label, url] of [
    ['isolated', isoUrl],
    ['non-isolated', plainUrl],
  ]) {
    const page = await browser.newPage();
    page.on('pageerror', (e) => console.error(`[${label}] pageerror`, e.message));
    page.on('console', (m) => {
      if (m.type() === 'error') console.error(`[${label}] console`, m.text());
    });
    await page.goto(url, { waitUntil: 'load' });
    await page.waitForFunction(() => !!window.rftk);
    const env = await page.evaluate(() => window.rftk.env());
    summary.env[label] = env;
    console.log(label, JSON.stringify(env));

    for (const variant of ['wasm', 'wasm-simd']) {
      const r = await page.evaluate((v) => window.rftk.conformanceInWorker(v), variant);
      if (!r.ok) {
        console.error(`conformance ${variant} ${label} failed to run: ${r.code} ${r.message}`);
        failures++;
        continue;
      }
      const res = { ...r.result, runtime: `${version} dedicated Worker (${label})`, workerEnv: r.env };
      let cmp = { passed: res.passed, failed: res.failed, missing: 0, total: res.total };
      if (native) {
        const have = new Map(res.checks.map((c) => [id(c), c.pass]));
        const ref = native.checks.map(id);
        cmp = {
          passed: ref.filter((i) => have.get(i) === true).length,
          failed: ref.filter((i) => have.get(i) === false).length,
          missing: ref.filter((i) => !have.has(i)).length,
          total: ref.length,
        };
      }
      res.comparison = cmp;
      writeFileSync(`${outDir}/wasm-brave-${variant}-${label}.json`, `${JSON.stringify(res)}\n`);
      summary.conformance[`${variant}/${label}`] = { ...cmp, sha256: r.sha256, inWorker: r.env.inWorker, ms: Math.round(r.ms) };
      console.log(
        `conformance ${variant} ${label}: passed ${cmp.passed} failed ${cmp.failed} missing ${cmp.missing} total ${cmp.total} (worker=${r.env.inWorker}, ${Math.round(r.ms)} ms)`,
      );
      if (cmp.failed || cmp.missing || !r.env.inWorker) failures++;
    }

    const modes = label === 'isolated' ? ['sab', 'transfer'] : ['transfer'];
    for (const mode of modes)
      for (const variant of ['wasm', 'wasm-simd']) {
        const rows = await page.evaluate((m, v) => window.rftk.runTransport(m, v), mode, variant);
        const bad = rows.filter((x) => !x.pass);
        summary.transport[`${label}/${mode}/${variant}`] = { checks: rows.length, failed: bad.length, rows };
        console.log(`transport ${label}/${mode}/${variant}: ${rows.length - bad.length}/${rows.length} passed`);
        for (const b of bad) console.error(`  FAIL [${b.scenario}] ${b.name}: ${b.detail}`);
        failures += bad.length;
      }
    if (label === 'non-isolated') {
      const r = await page.evaluate(() => window.rftk.sabInNonIsolatedPage());
      summary.transport['non-isolated/sab-refused'] = r;
      console.log(`non-isolated sab request: threw=${r.threw} ${r.message}`);
      if (!r.threw || env.crossOriginIsolated || env.sab) failures++;
    } else if (!env.crossOriginIsolated || !env.sab) {
      console.error('isolated page is not isolated');
      failures++;
    }
    await page.close();
  }
} finally {
  await browser.close();
  s1.close();
  s2.close();
}
writeFileSync(`${outDir}/browser-summary.json`, `${JSON.stringify(summary, null, 1)}\n`);
console.log(failures ? `FAILURES: ${failures}` : 'ALL PASSED');
process.exit(failures ? 1 : 0);
