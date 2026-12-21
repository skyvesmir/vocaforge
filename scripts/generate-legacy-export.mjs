// Reproduction only: read the original, pinned release from the local Git object store.
// No configuration, network, browser data or external files are read.
import {execFileSync} from 'node:child_process';
import vm from 'node:vm';
const sources = ['store', 'fsrs', 'session-answer'].map(name =>
  execFileSync('git', ['show', '95297597ad311b438f9fdc2b83584cfc9fae6350:public/static/'+name+'.js'], {encoding:'utf8'}));
const context = vm.createContext({});
vm.runInContext(`
  globalThis.window = globalThis;
  const mem = new Map();
  globalThis.localStorage = { setItem:(k,v)=>mem.set(k,v), getItem:k=>mem.get(k)??null };
  globalThis.VF = {STATE:{},categoryOf:c=>'単語:Section '+c.group};
  globalThis.__VFSession = {nextCard(){}};
  let now = Date.parse('2026-10-11T09:00:00Z');
  Date.now = () => now;
  Math.random = () => 0.5;
`,context);
for (const js of sources) vm.runInContext(js,context);
process.stdout.write(vm.runInContext(`
  const weights = FSRS.defaultWeights.slice();
  weights[0] += .01;
  // Carried forward from the 877a10d settings screen, even after the toggle was retired.
  Store.setSettings({strictInput:false});
  Store.setSettings({newPerDay:31, requestRetention:.92, fsrsWeights:weights, fsrsWeightsEngine:FSRS.version,
    fsrsOptimizedAt:now, fsrsOptimizedReviews:500});
  FSRS.setWeights(weights);
  const s = VF.STATE.session = {deck:'words',current:{},settings:Store.getSettings(),againIds:{},reAdd:[],
    idx:0,answered:0,correct:0,startTs:now};
  for (const [id,grade,format] of [['w-1',3,'mc-je'],['w-2',1,'mc-ej'],['w-1',2,'type-je'],['w-3',4,'cloze']]) {
    now+=86400000;
    s.startTs=now-10000;
    s.current.shownAt=now-1234;
    Store.markSeen(id);
    __VFSession.applyGrade({id,deck:'words',group:1},{format,judge:format==='type-je'?'close':null},grade,grade>1);
    Store.addStudyMs(1234,now);
  }
  JSON.stringify(Store.exportData(), null, 2)
`,context));
