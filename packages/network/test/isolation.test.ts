import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const here = dirname(fileURLToPath(import.meta.url));
const srcDir = resolve(here, '../src');
const repoRoot = resolve(here, '../../..');

/**
 * The only files outside packages/network/src that the package may reach, listed explicitly (repo-relative). A relative
 * import that resolves anywhere else, such as up and out of the rftk repository into application code, fails the test.
 */
const ALLOWED_LIBRARY_FILES: readonly string[] = [
  'src/core/constants.ts',
  'src/core/fundamentals.ts',
  'src/core/transmission-line.ts',
  'src/core/validate.ts',
  'src/link/two-port-sparam.ts',
];

const BANNED_API =
  /\b(?:navigator|serialport|SerialPort|WebSocket|XMLHttpRequest|fetch|require|eval|child_process|process\.env|globalThis\.process|Worker|SharedWorker|importScripts|WebAssembly|node:(?:fs|net|dgram|http|https|child_process|tty|worker_threads))\b|\bnew Function\b|\bnavigator\.(?:usb|serial|hid|bluetooth)\b|\b(?:readFileSync|writeFileSync|createReadStream|createWriteStream)\b|\bimport\s*\(\s*(?!['"])/u;

/** True when a resolved file is inside packages/network/src or is one of the explicitly allowed library files. */
const isAllowedFile = (abs: string): boolean => {
  const rel = relative(repoRoot, abs).replace(/\\/gu, '/');
  return rel.startsWith('packages/network/src/') || ALLOWED_LIBRARY_FILES.includes(rel);
};

const importsOf = (code: string): string[] => {
  const out: string[] = [];
  for (const m of code.matchAll(/(?:^|\n)\s*(?:import|export)\b[^;'"]*?\bfrom\s*['"]([^'"]+)['"]/gu)) out.push(m[1] as string);
  for (const m of code.matchAll(/(?:^|\n)\s*import\s*['"]([^'"]+)['"]/gu)) out.push(m[1] as string);
  for (const m of code.matchAll(/\b(?:import|require)\s*\(\s*['"]([^'"]+)['"]\s*\)/gu)) out.push(m[1] as string);
  return out;
};

const resolveFile = (from: string, spec: string): string => {
  const base = resolve(dirname(from), spec);
  for (const c of [`${base}.ts`, join(base, 'index.ts')]) {
    try {
      readFileSync(c);
      return c;
    } catch {
      /* try next */
    }
  }
  throw new Error(`cannot resolve ${spec} from ${from}`);
};

function graph(): Map<string, string> {
  const files = new Map<string, string>();
  const queue = readdirSync(srcDir)
    .filter((f) => f.endsWith('.ts'))
    .map((f) => join(srcDir, f));
  while (queue.length) {
    const f = queue.pop() as string;
    if (files.has(f)) continue;
    const code = readFileSync(f, 'utf8');
    files.set(f, code);
    for (const spec of importsOf(code)) if (spec.startsWith('.')) queue.push(resolveFile(f, spec));
  }
  return files;
}

describe('isolation: the package reaches no device, file system or network API', () => {
  const files = graph();
  it('walks the package and the rftk core files it imports', () => {
    const rel = [...files.keys()].map((f) => relative(repoRoot, f).replace(/\\/gu, '/'));
    expect(rel).toContain('packages/network/src/touchstone.ts');
    expect(rel).toContain('src/link/two-port-sparam.ts');
    expect(rel.length).toBeGreaterThan(8);
  });
  it('imports only relative files: no node: builtins, serialport, usb, bare packages', () => {
    for (const [f, code] of files) {
      for (const spec of importsOf(code)) {
        expect(spec.startsWith('.'), `${relative(repoRoot, f)} imports ${spec}`).toBe(true);
      }
    }
  });
  it('every file in the graph is inside packages/network/src or on the explicit library list', () => {
    for (const f of files.keys()) expect(isAllowedFile(f), `${relative(repoRoot, f)} is outside the allowed files`).toBe(true);
    const rels = [...files.keys()].map((f) => relative(repoRoot, f).replace(/\\/gu, '/'));
    for (const allowed of ALLOWED_LIBRARY_FILES) expect(rels, `${allowed} is listed but unused`).toContain(allowed);
  });
  it('the check itself rejects a relative path that climbs out of the repository or into other library code', () => {
    expect(isAllowedFile(resolve(repoRoot, '../../../../src/app.ts'))).toBe(false);
    expect(isAllowedFile(resolve(repoRoot, '../signal-range/src/engine.ts'))).toBe(false);
    expect(isAllowedFile(resolve(repoRoot, 'src/link/other-file.ts'))).toBe(false);
    expect(isAllowedFile(resolve(repoRoot, 'packages/other/src/index.ts'))).toBe(false);
    expect(isAllowedFile(resolve(srcDir, 'touchstone.ts'))).toBe(true);
    expect(isAllowedFile(resolve(repoRoot, 'src/core/validate.ts'))).toBe(true);
  });
  it('the banned-API pattern catches Worker, WebAssembly, importScripts and a non-literal dynamic import', () => {
    for (const bad of [
      'new Worker(u)',
      'WebAssembly.instantiate(b)',
      'importScripts(x)',
      'new SharedWorker(u)',
      'import(name)',
      'import( x + y )',
      'fetch(u)',
    ])
      expect(BANNED_API.test(bad), bad).toBe(true);
    for (const ok of ["import('./a')", 'const worker = 1', 'myWorkerless()']) expect(BANNED_API.test(ok), ok).toBe(false);
  });
  it('uses no device, file, socket, process or code-generation API (comments excluded)', () => {
    const banned = BANNED_API;
    for (const [f, code] of files) {
      const stripped = code
        .replace(/\/\*[\s\S]*?\*\//gu, '')
        .replace(/^\s*\/\/.*$/gmu, '')
        .replace(/\s\/\/ .*$/gmu, '');
      expect(banned.test(stripped), `${relative(repoRoot, f)} mentions a banned API`).toBe(false);
    }
  });
});
