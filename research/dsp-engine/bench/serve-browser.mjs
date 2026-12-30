// Serves the harness with COOP/COEP (needed for SharedArrayBuffer), launches Brave headless, collects results, exits when done.
// Usage: node serve-browser.mjs <fixtureDir> <distDir> <jobs.json> <out.json> [port]
import http from 'node:http';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve, extname } from 'node:path';
import { tmpdir } from 'node:os';
import { spawn, spawnSync } from 'node:child_process';

// Windows only: the first time Chrome, Edge or Brave opens a profile, it tests whether the Windows password is blank by signing in
// with an empty one. Windows counts that as a wrong password, and enough of them lock the account for a while. The browser
// keeps the answer in "Local State", so it is written there first.
function prepareProfile(dir) {
  mkdirSync(dir, { recursive: true });
  const file = join(dir, 'Local State');
  const state = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : {};
  state.password_manager = { os_password_blank: false, os_password_last_changed: '9000000000000000000', ...state.password_manager };
  writeFileSync(file, JSON.stringify(state));
  return dir;
}
const [fixDir, distDir, jobsFile, outFile, portArg] = process.argv.slice(2);
const port = Number(portArg ?? 8123);
const jobs = JSON.parse(readFileSync(jobsFile, 'utf8'));
const results = [];
let env = null;
const MIME = { '.js': 'text/javascript', '.mjs': 'text/javascript', '.wasm': 'application/wasm', '.html': 'text/html', '.rfxf': 'application/octet-stream' };
let brave;
const finish = (code) => { writeFileSync(outFile, JSON.stringify({ env, results }, null, 1)); if (brave) spawnSync('taskkill', ['/PID', String(brave.pid), '/T', '/F']); server.close(); process.exit(code); };
const server = http.createServer((req, res) => {
  const hdr = { 'Cross-Origin-Opener-Policy': 'same-origin', 'Cross-Origin-Embedder-Policy': 'require-corp', 'Cross-Origin-Resource-Policy': 'same-origin', 'Cache-Control': 'no-store' };
  const url = new URL(req.url, `http://localhost:${port}`);
  if (process.env.VERBOSE) console.log(req.method, url.pathname);
  if (req.method === 'POST') {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      res.writeHead(200, hdr); res.end('ok');
      const m = body ? JSON.parse(body) : {};
      if (url.pathname === '/env') env = m;
      else if (url.pathname === '/result') { results.push(m); writeFileSync(outFile, JSON.stringify({ env, results }, null, 1)); console.log('result', results.length, '/', jobs.length, m.error ? 'ERROR' : m.job.type, m.job.impl, m.job.scenario ?? ''); }
      else if (url.pathname === '/log') console.log('page:', body.slice(0, 500));
      else if (url.pathname === '/done') finish(m.error ? 1 : 0);
    });
    return;
  }
  if (url.pathname === '/jobs') { res.writeHead(200, { ...hdr, 'Content-Type': 'application/json' }); res.end(JSON.stringify(jobs)); return; }
  let file;
  if (url.pathname === '/' || url.pathname === '/index.html') { res.writeHead(200, { ...hdr, 'Content-Type': 'text/html' }); res.end('<!doctype html><title>dsp bench</title><script type="module" src="/dist/browser-main.js"></script>'); return; }
  if (url.pathname.startsWith('/dist/')) file = join(resolve(distDir), url.pathname.slice(6));
  else if (url.pathname.startsWith('/fx/')) file = join(resolve(fixDir), url.pathname.slice(4));
  if (!file || !existsSync(file)) { res.writeHead(404, hdr); res.end('nf'); return; }
  res.writeHead(200, { ...hdr, 'Content-Type': MIME[extname(file)] ?? 'application/octet-stream' });
  res.end(readFileSync(file));
});
server.listen(port, '127.0.0.1', () => {
  const prof = join(tmpdir(), 'rftk-brave-profile-' + port);
  prepareProfile(prof);
  brave = spawn('C:/Program Files/BraveSoftware/Brave-Browser/Application/brave.exe', ['--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check', `--user-data-dir=${prof}`, `http://127.0.0.1:${port}/`], { stdio: 'ignore' });
  console.log('brave pid', brave.pid);
});
