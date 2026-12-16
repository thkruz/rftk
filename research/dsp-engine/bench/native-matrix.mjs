// Runs the native stream binary over the scenario x rate matrix, writes one JSON. Usage: node native-matrix.mjs <bin> <fixture> <out.json> <seconds> [queue] [extra args...]
import { spawnSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
const [bin, fx, out, secs, queue = '4', ...extra] = process.argv.slice(2);
const results = [];
for (const rate of [2.4, 8, 20]) for (const sc of ['chain_u8', 'chain_i8', 'full', 'wf_chan', 'ch4', 'ch8']) {
  const r = spawnSync(bin, ['stream', fx, '--scenario', sc, '--rate', String(rate), '--queue', queue, '--seconds', secs, ...extra], { encoding: 'utf8', maxBuffer: 1 << 26 });
  if (r.status !== 0) { console.log('FAIL', sc, rate, r.stderr.slice(0, 300)); continue; }
  const j = { ...JSON.parse(r.stdout.trim().split('\n').pop()), impl: 'native', scenario: sc };
  results.push(j);
  console.log('native', sc, rate, 'rtf', j.rtf.toFixed(3), 'p99', j.procMs.p99.toFixed(1), 'lost', j.samplesLost);
  writeFileSync(out, JSON.stringify({ results }, null, 1));
}
