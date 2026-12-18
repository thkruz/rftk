import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const here = dirname(fileURLToPath(import.meta.url));
const srcDir = resolve(here, '../src');
const repoRoot = resolve(here, '../../..');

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
  it('uses no device, file, socket, process or code-generation API (comments excluded)', () => {
    const banned =
      /\b(?:navigator|serialport|SerialPort|WebSocket|XMLHttpRequest|fetch|require|eval|child_process|process\.env|globalThis\.process|node:(?:fs|net|dgram|http|https|child_process|tty|worker_threads))\b|\bnew Function\b|\bnavigator\.(?:usb|serial|hid|bluetooth)\b|\b(?:readFileSync|writeFileSync|createReadStream|createWriteStream)\b/u;
    for (const [f, code] of files) {
      const stripped = code
        .replace(/\/\*[\s\S]*?\*\//gu, '')
        .replace(/^\s*\/\/.*$/gmu, '')
        .replace(/\s\/\/ .*$/gmu, '');
      expect(banned.test(stripped), `${relative(repoRoot, f)} mentions a banned API`).toBe(false);
    }
  });
});
