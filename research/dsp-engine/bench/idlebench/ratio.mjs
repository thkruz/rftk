import {readdirSync,readFileSync} from 'node:fs';
const out=[];
for(const p of ['native','wasmscalar','wasmsimd']){const rows={};
 for(const f of readdirSync('fft').filter(f=>f.startsWith(p+'-'))){const j=JSON.parse(readFileSync('fft/'+f));for(const s of j.sizes)(rows[s.n]??={})[s.backend]=s;}
 out.push(`\n#### ${p}\n\n| N | hand f32 p50 us | rustfft f32 p50 us | speedup f32 | speedup f64 | hand dBc f32 | rustfft dBc f32 | hand dBc f64 | rustfft dBc f64 |\n|---|---|---|---|---|---|---|---|---|`);
 for(const n of Object.keys(rows).map(Number).sort((a,b)=>a-b)){const h=rows[n].hand,r=rows[n].rustfft;
  if(!h?.supported){out.push(`| ${n} | unsupported (not power of two) | ${r.f32.execUs.p50.toFixed(1)} | n/a | n/a | n/a | ${r.accF32.dbcMax} | | |`);continue;}
  out.push(`| ${n} | ${h.f32.execUs.p50.toFixed(1)} | ${r.f32.execUs.p50.toFixed(1)} | ${(h.f32.execUs.p50/r.f32.execUs.p50).toFixed(2)}x | ${(h.f64.execUs.p50/r.f64.execUs.p50).toFixed(2)}x | ${h.accF32.dbcMax} | ${r.accF32.dbcMax} | ${h.accF64.dbcMax} | ${r.accF64.dbcMax} |`);}}
console.log(out.join('\n'));
