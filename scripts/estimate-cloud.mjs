// Offline capacity planning only. Neither calls a provider nor starts a workload.
import {parseArgs} from 'node:util';
// One isolated PG 17.12 run (test-cloud-ledger-capacity + test-cloud-compact-history).
// 10,000 answers across 2,500 cards and 40 days. Relation deltas include indexes.
// Count all 100 serialized pull pages, since later reviews cost more than page 1.
const sampleAnswers = 10_000;
const storedBytes = 11_018_240 + 4_218_880 + 16_384;
const pullBytes = 8_942_424;
const options = {
  learners:'1', answers:'100', days:'365', usedMB:'0',
  bytesPerAnswer:String(storedBytes/sampleAnswers), megabytes:'500', reserve:'0.30',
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
// A successful signed-in app start also verifies one active Supabase session.
// A push or pull checks it in the ledger transaction, without a preflight.
const sessions=n.sessionsPerDay*n.devices;
console.log(JSON.stringify({inputs:n,
  estimate:{additionalMB:+(n.days*dailyMB).toFixed(2),
    daysBeforeReserve:Math.floor(usableMB/dailyMB),withinStoragePlan:n.days*dailyMB<=usableMB,
    indicativeEdgeCalls30Days:(pulls+pushes+sessions)*30*n.learners,
    pullMB30DaysAtMeasuredMean:+(perDay*(pullBytes/sampleAnswers)*n.devices*30/1e6).toFixed(2)},
  excluded:['settings and timers','retries and recovery','Auth HTTP calls and extra session checks','first install','system DB usage outside usedMB','extra page boundaries','other projects']
},null,2));
