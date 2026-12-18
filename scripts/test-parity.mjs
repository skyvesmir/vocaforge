// Compare the actual baseline and branch grading functions in isolated VMs.
// Load only these three reviewed files. No auth, config, DOM or network code.
import { strict as assert } from 'node:assert';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const base = '95297597ad311b438f9fdc2b83584cfc9fae6350';
const copy = x => JSON.parse(JSON.stringify(x));
let now;
class Clock extends Date {
  constructor(...args) { super(...(args.length ? args : [now])); }
  static now() { return now; }
}
function setup(old) {
  const map = new Map();
  const app = {};
  const w = { Date: Clock, crypto, console, document: { getElementById: () => app },
    localStorage: {getItem: k => map.get(k) ?? null, setItem: (k, v) => map.set(k, v)},
    VF: {STATE:{}, categoryOf: () => '単語:Section 1', rootThemeOf: () => null},
    VFVault: {
      read: (k, v) => copy(map.get(k) ?? v), write: (k,v) => map.set(k,copy(v)),
      batch: f => f(), settled: async () => {}, stop: m => assert.fail(m)
    },
    __VFSession: { nextCard() {} }
  };
  w.window = w;
  vm.createContext(w);
  vm.runInContext('let seed=739; Math.random=() => (seed=seed*16807%2147483647)/2147483647', w);
  for (const name of ['fsrs.js','store.js','session-answer.js']) {
    const path = 'public/static/' + name;
    const text = old ? execFileSync('git',['show',base + ':' + path],{encoding:'utf-8'}) : readFileSync(path,'utf-8');
    vm.runInContext(text, w);
  }
  return async function grade({id,deck,format,grade,correct}) {
    const card = {id,deck:'words',group:1};
    const q = {format,judge:format === 'type-je' ? (correct ? 'ok':'wrong') : null};
    const s = w.VF.STATE.session = { deck, settings:w.Store.getSettings(), startTs:now - 5000,
      current:{card, q, shownAt:now-2000}, idx:0, answered:0, correct:0,
      queue:[card], reAdd:[], againIds:{} };
    await w.__VFSession.applyGrade(card,q,grade,correct);
    const logs = copy(w.Store.getLogs());
    for (const log of logs) delete log.eventId;
    return copy({card:w.Store.getCard(id),daily:w.Store.getDailyRaw(),logs,
      count:w.Store.getReviewCount(), answered:s.answered, correct:s.correct, idx:s.idx,
      queue:s.queue, again:s.againIds, reAdd:s.reAdd});
  };
}
let cases = 0;
for (const fmt of ['type-je','mc-ej','mc-je','cloze']) {
  for (const first of [1,2,3,4]) {
    const old = setup(true), current = setup(false);
    now = new Date(2026,11,17,23,59,30).getTime();
    for (let i = 0; i < 16; i++) {
      const input = {id:'w-1',deck:i%4===3?'weak':'words',format:fmt,
        grade:i ? ((i+first)%4)+1 : first, correct:i%3 !== 0};
      assert.deepEqual(await current(input), await old(input), JSON.stringify(input));
      cases++;
      now += [1000,36000,2000,86400000][i%4];
    }
  }
}
console.log('PASS',cases,'grading transitions match main: cards, logs except new event ID, daily history, queue, objective scores, midnight and weak drills.');
