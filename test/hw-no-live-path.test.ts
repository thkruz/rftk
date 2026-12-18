// Guards against a new live hardware path under validation/hw. Receive-only and offline scripts that legitimately spawn a program
// are listed by name; adding a file here is a deliberate, reviewed act.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = join(import.meta.dirname, '..', 'validation', 'hw');

/** Files allowed to import node:child_process. drift-loop.ts spawns rtl_sdr (receive only); harness.ts and tone.ts spawn the Python reference on recorded files. */
const CHILD_PROCESS_ALLOW = ['drift-loop.ts', 'harness.ts', 'tone.ts'] as const;

function walk(dir: string): string[] {
  const out: string[] = [];
  for (const e of readdirSync(dir)) {
    if (e === 'out' || e === 'node_modules') continue;
    const p = join(dir, e);
    if (statSync(p).isDirectory()) out.push(...walk(p));
    else if (/\.(ts|mts|js|mjs|cjs)$/u.test(e)) out.push(p);
  }
  return out;
}
const rel = (p: string) => p.slice(ROOT.length + 1).replace(/\\/gu, '/');
const files = walk(ROOT);

const modRe = (names: string) =>
  new RegExp(String.raw`(?:from\s*|import\s*\(\s*|require\s*\(\s*|import\s+)['"](?:node:)?(?:${names})(?:/[^'"]*)?['"]`, 'u');
const CHILD = modRe('child_process');
const NET = modRe(
  'net|dgram|tls|http2?|https|tty|worker_threads|cluster|serialport|@serialport|usb|node-hid|node-usb|webusb|@abandonware/[a-z-]+',
);
const DEVICE_PATH = /\\\\\.\\COM|\\\\\\\\\.\\\\COM|\/dev\/tty|\/dev\/serial|\/dev\/bus\/usb|createReadStream|createWriteStream/u;

describe('validation/hw has no live hardware path', () => {
  it('scans the real files', () => {
    expect(files.length).toBeGreaterThan(15);
    expect(files.map(rel)).toContain('tinysa.ts');
  });
  it('the retired port file and controller are gone', () => {
    expect(files.map(rel)).not.toContain('tinysa-port.ts');
    const tinysa = readFileSync(join(ROOT, 'tinysa.ts'), 'utf8');
    for (const n of ['class TinySa', 'SerialLink', 'PROMPT', 'export const cmd']) expect(tinysa).not.toContain(n);
  });
  it('only the named allow-list imports child_process', () => {
    const importers = files
      .filter((f) => CHILD.test(readFileSync(f, 'utf8')))
      .map(rel)
      .sort();
    expect(importers).toEqual([...CHILD_PROCESS_ALLOW].sort());
  });
  it('the allow-list is exactly the three reviewed receive-only or offline scripts', () => {
    expect([...CHILD_PROCESS_ALLOW]).toEqual(['drift-loop.ts', 'harness.ts', 'tone.ts']);
  });
  it('no file imports a socket, serial, USB or tty module', () => {
    const hits = files.filter((f) => NET.test(readFileSync(f, 'utf8'))).map(rel);
    expect(hits).toEqual([]);
  });
  it('no file names a serial or USB device path or opens a file stream', () => {
    const hits = files.filter((f) => DEVICE_PATH.test(readFileSync(f, 'utf8'))).map(rel);
    expect(hits).toEqual([]);
  });
  it('the plan printer and its library import no process or device module', () => {
    for (const f of ['round2.ts', 'round2-run.ts', 'tinysa.ts']) {
      const src = readFileSync(join(ROOT, f), 'utf8');
      expect(CHILD.test(src)).toBe(false);
      expect(src).not.toMatch(/node:fs|node:net|spawn\(/u);
    }
  });
  it('the detectors detect', () => {
    expect(CHILD.test("import { spawn } from 'node:child_process';")).toBe(true);
    expect(CHILD.test("const c = require('child_process')")).toBe(true);
    expect(NET.test("import net from 'node:net';")).toBe(true);
    expect(NET.test("import { SerialPort } from 'serialport';")).toBe(true);
    expect(DEVICE_PATH.test('\\\\.\\COM3')).toBe(true);
    expect(DEVICE_PATH.test('/dev/ttyUSB0')).toBe(true);
  });
});
