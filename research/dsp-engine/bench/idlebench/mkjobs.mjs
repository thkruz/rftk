import {writeFileSync} from 'node:fs';
const ladder={2.4:[131072,32768,8192,4096],8:[524288,131072,32768,8192,4096],20:[1048576,262144,65536,16384,4096]};
const j=[];for(const impl of ['ts','wasm-simd'])for(const [rate,bs] of Object.entries(ladder))for(const block of bs)j.push({type:'stream',impl,scenario:'wf_chan',rate:Number(rate),block,seconds:8,queue:4});
writeFileSync('jobs-lat-browser.json',JSON.stringify(j));
const lines=[];for(const [rate,bs] of Object.entries(ladder))for(const b of bs)lines.push(`${rate} ${b}`);
writeFileSync('lat-native-cells.txt',lines.join('\n'));
