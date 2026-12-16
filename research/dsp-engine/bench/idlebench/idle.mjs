// usage: node idle.mjs <label> ; samples 30 s, retries up to 60 min total; writes idle-<label>.json; prints verdict
import { spawnSync } from 'node:child_process'; import { writeFileSync, existsSync, readFileSync } from 'node:fs';
const label = process.argv[2]; const stF = 'idle-start-'+label+'.txt'; const BUD=Number(process.argv[3]??60);
if (!existsSync(stF)) writeFileSync(stF, String(Date.now()));
const start = Number(readFileSync(stF, 'utf8'));
const budget = BUD * 60e3; let tries = [];
for (;;) {
  const r = spawnSync('powershell', ['-NoProfile', '-Command', "(Get-Counter '\\Processor(_Total)\\% Processor Time' -SampleInterval 1 -MaxSamples 30).CounterSamples | % { [math]::Round($_.CookedValue,1) }"], { encoding: 'utf8' });
  const s = r.stdout.trim().split(/\s+/).map(Number).filter((x) => !Number.isNaN(x));
  const mean = s.reduce((a, b) => a + b, 0) / s.length, max = Math.max(...s);
  const idle = mean < 10 && max <= 25; tries.push({ at: new Date().toISOString(), mean: +mean.toFixed(1), max, idle, samples: s });
  console.log(label, 'mean', mean.toFixed(1), 'max', max, idle ? 'IDLE' : 'busy');
  if (!idle && Date.now() - start <= budget) spawnSync("powershell",["-NoProfile","-Command","Start-Sleep 30"]);
  if (idle || Date.now() - start > budget) { writeFileSync(`idle-${label}.json`, JSON.stringify({ label, idle, mean, max, tries }, null, 1)); break; }
}
