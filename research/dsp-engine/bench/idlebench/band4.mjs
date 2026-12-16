import {readFileSync} from 'node:fs';
const reps=[1,2,3,4,5].map(i=>{const m=new Map();const d=`run-baseline/rep${i}/`;
 for(const [f,s] of [['node-matrix.json','node'],['native-matrix.json','native']])for(const r of JSON.parse(readFileSync(d+f)).results)m.set(`${s}|${r.impl}|${r.scenario}|${r.rateMsps}`,r.rtf);return m;});
const med=a=>{const s=[...a].sort((x,y)=>x-y);return s.length%2?s[(s.length-1)/2]:(s[s.length/2-1]+s[s.length/2])/2};
for(const use of [[0,1,2,3],[0,1,2,3,4]]){const by={};for(const k of reps[0].keys()){const v=use.map(i=>reps[i].get(k));const m=med(v);(by[k.split('|').slice(0,2).join(':')]??=[]).push((Math.max(...v)-Math.min(...v))/m);}
 console.log('reps',use.length);for(const [i,a] of Object.entries(by))console.log(' ',i,'max',(Math.max(...a)*100).toFixed(1)+'%','median',(med(a)*100).toFixed(1)+'%');}
