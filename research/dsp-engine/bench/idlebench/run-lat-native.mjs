import {spawnSync} from 'node:child_process';
import {readFileSync,writeFileSync} from 'node:fs';
const [bin,fx,out,secs]=process.argv.slice(2);
const res=[];
for(const line of readFileSync('lat-native-cells.txt','utf8').split('\n')){
  const [rate,block]=line.split(' ');
  const r=spawnSync(bin,['stream',fx,'--scenario','wf_chan','--rate',rate,'--queue','4','--seconds',secs,'--block',block],{encoding:'utf8',maxBuffer:1<<28});
  if(r.status!==0){console.log('FAIL',line,r.stderr.slice(0,200));continue;}
  const j=JSON.parse(r.stdout.trim().split('\n').pop());
  res.push({...j,impl:'native',scenario:'wf_chan'});
  console.log('native',rate,block,'rtf',j.rtf.toFixed(3),'e2e p50',j.endToEndMs.p50.toFixed(3),'lost',j.samplesLost);
  writeFileSync(out,JSON.stringify({results:res},null,1));
}
