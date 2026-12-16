import {readFileSync,existsSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
const S=process.env.IDLEBENCH_SCRATCH??join(tmpdir(),'rftk-idlebench-scratch');
const load=(f,pick)=>existsSync(f)?pick(JSON.parse(readFileSync(f,'utf8'))):[];
const rows=[...load(S+'/lat/browser-rf.json',j=>j.results.filter(r=>!r.error).map(r=>r.result??r)).map(r=>({...r,label:'brave '+r.impl})),
 ...load(S+'/lat/native-rf.json',j=>j.results.map(r=>({...r,label:'native rustfft'})))];
const R={};for(const r of rows){(R[r.rateMsps]??=[]).push(r);}
for(const rate of Object.keys(R).sort((a,b)=>a-b)){
 console.log(`\n### ${rate} MS/s wf_chan (queue 4). e2e = ring wait + processing; first-sample latency = e2e + block fill time\n`);
 console.log('| path | block | fill ms | RTF | e2e p50 | e2e p99 | e2e max | first-sample p50 | first-sample p99 | lost |\n|---|---|---|---|---|---|---|---|---|---|');
 for(const r of R[rate].sort((a,b)=>a.label.localeCompare(b.label)||b.block-a.block)){
  const f=r.block/(rate*1e6)*1e3,e=r.endToEndMs;
  console.log(`| ${r.label} | ${r.block} | ${f.toFixed(2)} | ${r.rtf.toFixed(3)} | ${e.p50.toFixed(2)} | ${e.p99.toFixed(2)} | ${e.max.toFixed(2)} | ${(e.p50+f).toFixed(2)} | ${(e.p99+f).toFixed(2)} | ${r.samplesLost} |`);}}
