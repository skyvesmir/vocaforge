// Offline capacity planning only. Neither calls a provider nor starts a workload.
import {parseArgs} from 'node:util';
const options = {
  learners:'1', answers:'100', days:'365', usedMB:'0',
  bytesPerAnswer:'1725.2352', megabytes:'500', reserve:'0.30',
  sessionsPerDay:'1', batch:'1', devices:'1'
};
const {values} = parseArgs({options:Object.fromEntries(Object.entries(options).map(([key,value])=>[key,{type:'string',default:value}]))});
const n=Object.fromEntries(Object.entries(values).map(([k,v])=>[k,Number(v)]));
for(const [k,v] of Object.entries(n)) {
  if (!Number.isFinite(v) || v<0 || (v===0 && k!=='usedMB' && k!=='reserve')) throw Error('Invalid '+k);
}
for(const key of ['learners','answers','days','batch','sessionsPerDay','devices']) {
  if (!Number.isSafeInteger(n[key])) throw Error('Expected integer '+key);
}
if(n.reserve>=1 || n.batch>32) throw Error('Invalid reserve or batch size');
const perDay=n.learners*n.answers;
const dailyMB=perDay*n.bytesPerAnswer/1e6;
const usableMB=Math.max(0,n.megabytes*(1-n.reserve)-n.usedMB);
const pulls=Math.max(n.sessionsPerDay,Math.ceil(n.answers/100))*n.devices;
const pushes=Math.ceil(n.answers/n.batch);
console.log(JSON.stringify({inputs:n,
  estimate:{additionalMB:+(n.days*dailyMB).toFixed(2),
    daysBeforeReserve:Math.floor(usableMB/dailyMB),withinStoragePlan:n.days*dailyMB<=usableMB,
    indicativeEdgeCalls30Days:(pulls+pushes)*30*n.learners,
    pullMB30DaysAtMeasuredMean:+(perDay*732.95*n.devices*30/1e6).toFixed(2)},
  excluded:['settings and timers','retries and recovery','authentication','first install','system DB usage outside usedMB','extra page boundaries','other projects']
},null,2));
