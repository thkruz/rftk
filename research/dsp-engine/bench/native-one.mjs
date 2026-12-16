// Runs one native stream and writes its JSON line. Usage: node native-one.mjs <bin> <fixture> <out.json> <scenario> <rate> <seconds> [queue]
import { spawnSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
const [bin, fx, out, sc, rate, secs, queue = '4'] = process.argv.slice(2);
const r = spawnSync(bin, ['stream', fx, '--scenario', sc, '--rate', rate, '--queue', queue, '--seconds', secs], { encoding: 'utf8', maxBuffer: 1 << 28 });
writeFileSync(out, r.stdout.trim().split('\n').pop() ?? '');
console.log('status', r.status);
