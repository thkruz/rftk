import fs from 'node:fs';
const rd=f=>JSON.parse(fs.readFileSync(f)).results;
const br=rd('run-full/browser-matrix.json').map(r=>r.result);
const nat=rd('run-full/native-matrix.json');
const nd=rd('run-full/node-matrix.json');
const key=(r,i)=>`${i}|${r.scenario}|${r.rateMsps}`;
const M={};for(const r of br)M[key(r,r.impl)]=r;for(const r of nat)M[key(r,'native')]=r;
const N={};for(const r of nd)N[key(r,r.impl)]=r;
const cls=r=>{if(!r)return'-';const late=r.procMs.max>r.blockPeriodMs; // proc time over the block period
 if(r.samplesLost>0||r.rtf>=0.9)return'Unsupported';if(r.rtf<0.5&&!late)return'Supported';if(r.rtf<0.5)return'Experimental';return'Experimental';};
const fmt=r=>r?`${cls(r)} (RTF ${r.rtf.toFixed(3)}, p99 ${r.procMs.p99.toFixed(1)}/${r.blockPeriodMs.toFixed(0)} ms, max ${r.procMs.max.toFixed(1)}, lost ${r.samplesLost})`:'-';
const out=[];
out.push('| Workload | Rate | ts | wasm | wasm-simd | native |\n|---|---|---|---|---|---|');
for(const sc of ['chain_u8','chain_i8','full','wf_chan','ch4','ch8'])for(const rt of [2.4,8,20])
 out.push(`| ${sc} | ${rt} | ${['ts','wasm','wasm-simd','native'].map(i=>fmt(M[`${i}|${sc}|${rt}`])).join(' | ')} |`);
fs.writeFileSync('profile-cells.md',out.join('\n'));
// compact: rtf only + flag
const c=[];c.push('sc rate | ts wasm simd native (RTF, class, node-RTF)');
for(const sc of ['chain_u8','chain_i8','full','wf_chan','ch4','ch8'])for(const rt of [2.4,8,20]){
 c.push(`${sc.padEnd(8)} ${String(rt).padEnd(4)} | `+['ts','wasm','wasm-simd','native'].map(i=>{const r=M[`${i}|${sc}|${rt}`],n=N[`${i}|${sc}|${rt}`];return `${r.rtf.toFixed(3)} ${cls(r)[0]}${r.samplesLost?'L'+(r.samplesLost/1e6).toFixed(0)+'M':''}${r.procMs.max>r.blockPeriodMs?'!':''}${n?'/n'+n.rtf.toFixed(3):''}`}).join(' | '));}
console.log(c.join('\n'));
