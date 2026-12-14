// Run via test-sb-rest.sh. Fake only OAuth and browser storage. Use the real PostgREST client and DB.
import { PostgrestClient } from '@supabase/postgrest-js';
import assert from 'node:assert/strict';
import { createHmac, webcrypto } from 'node:crypto';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { setTimeout as delay } from 'node:timers/promises';

const uid = '00000000-0000-0000-0000-000000000004';
const day = '2026-12-03';
const base = 'http://127.0.0.1:3000';
const encode = value => Buffer.from(JSON.stringify(value)).toString('base64url');
const claims = encode({ alg: 'HS256', typ: 'JWT' }) + '.' + encode({ sub: uid, role: 'authenticated' });
const token = claims + '.' + createHmac('sha256', 'synthetic-loopback-only-key-for-vocaforge').update(claims).digest('base64url');
for (let i = 0; i < 50; i++) {
  try { if ((await fetch(base)).ok) break; } catch {}
  await delay(100);
}

async function device(stamp, stats, correct) {
  const client = new PostgrestClient(base, { headers: { Authorization: 'Bearer ' + token } });
  client.auth = { onAuthStateChange() {}, getSession: async () => ({ data: { session: { user: { id: uid } } } }) };
  const memory = new Map([['vocaforge:outbox:local-owner', uid]]);
  const localStorage = {
    getItem: k => memory.get(k) ?? null, setItem: (k, v) => memory.set(k, String(v)),
    removeItem: k => memory.delete(k), key: i => [...memory.keys()][i], get length() { return memory.size; }
  };
  const w = { localStorage, console, crypto: webcrypto, TextEncoder, navigator: { onLine: true },
    createClient: () => client, VF_CONFIG: { SUPABASE_URL: base, SUPABASE_ANON_KEY: 'fixture' },
    addEventListener() {}, setTimeout() {}, clearTimeout() {} };
  w.window = w;
  const context = vm.createContext(w);
  function load(name) {
    vm.runInContext(readFileSync(name + '.js', 'utf8').replace(/^import .*$/m, ''), context, { filename: name });
  }
  for (const name of ['fsrs', 'store', 'supabase-auth', 'outbox']) load(name);
  await delay(0);
  const state = { state: 'review', last_review: stamp, updated_at_ms: stamp, reps: stamp / 100,
    difficulty: 4, stability: 2, due: stamp + 100, lapses: 0, suspended: false };
  const log = { card_id: 'offline', reviewed_at: stamp, grade: 3, correct };
  localStorage.setItem('vocaforge:cards', JSON.stringify({ offline: state }));
  localStorage.setItem('vocaforge:logs', JSON.stringify([log]));
  localStorage.setItem('vocaforge:daily', JSON.stringify({ [day]: stats }));
  localStorage.setItem('vocaforge:updated_at', stamp);
  assert.equal(w.VFOutbox.enqueueAnswer({ cardId: 'offline', state, touchedAt: stamp, log, day, stats }), 3);
  assert.equal(w.VFOutbox.queueReport().items.find(i => i.kind === 'log').payload.correct, correct ?? null);
  return { w, start: async () => {
    load('cloud-sync');
    for (let n = 0; n < 250 && (w.VFSync._initializing || !w.VFSync.enabled); n++) await delay(20);
    console.log('sync', stamp, w.VFSync.snapshot());
    assert.equal(w.VFSync.enabled, true);
    assert.equal((await w.VFOutbox.flush()).ok, true);
    assert.equal(w.VFOutbox.pending().total, 0);
  } };
}

const a = await device(200, { review: 12, new: 2, extension: { a: 1 } });
const b = await device(100, { review: 10, new: 5, extension: { b: 1 } }, false);
await b.start();
await a.start();
for (const { w } of [a, b]) {
  const { fetchCardStates, fetchReviewLogs, fetchDailyStats } = w.VFOutbox.remote;
  const card = (await fetchCardStates()).cards.offline;
  const logs = (await fetchReviewLogs()).logs.sort((x,y) => x.reviewed_at - y.reviewed_at);
  const stats = (await fetchDailyStats()).daily[day];
  console.log(JSON.stringify({ card, logs, stats }));
  assert.equal(card.updated_at_ms, 200);
  assert.equal(card.reps, 2);
  assert.equal(logs.length, 2);
  assert.equal(logs[0].correct, false);
  assert.equal(logs[1].correct, null);
  assert.equal(logs[1].elapsed_days, null);
  assert.equal(stats.review, 12);
  assert.equal(stats.new, 5);
  assert.equal(stats.extension.a, 1);
  assert.equal(stats.extension.b, 1);
}
for (const stamp of [200, 400]) {
  const box = b.w.VFOutbox;
  box.enqueueCards([{ cardId: 'legacy-null', state: {
    state: 'review', updated_at_ms: stamp, last_review: stamp, reps: stamp / 100
  } }]);
  assert.equal((await box.flush()).ok, true);
  const state = (await a.w.VFOutbox.remote.fetchCardStates()).cards['legacy-null'];
  assert.equal(state.last_review, Math.max(300, stamp));
}
console.log('PASS nullable timestamp fallback, stale refusal and conditional update');
// More than the former bulk queue limit, with two full PostgREST pages.
const bulk = Array.from({ length: 2017 }, (_, i) => ({
  kind: 'log', payload: { card_id: 'rest-pages', grade: 3, reviewed_at: i + 1, correct: i === 0 ? true : null }
}));
let acknowledged = 0;
for (let attempt = 0; attempt < 2; attempt++) {
  const result = await a.w.VFOutbox.recover(bulk, n => { acknowledged += n; }, () => true);
  assert.equal(result.ok, true, JSON.stringify(result));
}
const reread = await b.w.VFOutbox.remote.fetchReviewLogs();
assert.equal(acknowledged, bulk.length * 2);
assert.equal(reread.logs.length, bulk.length + 2);
assert.equal(new Set(reread.logs.map(log => log.card_id + '@' + log.reviewed_at)).size, bulk.length + 2);
assert.equal(reread.logs.filter(log => log.correct === true).length, 1);
b.w.Store.appendMissingLogs(reread.logs);
const exported = b.w.Store.exportData().data.logs;
assert.equal(exported.filter(log => log.correct === false).length, 1);
assert.equal(exported.filter(log => log.correct === true).length, 1);
assert.equal(exported.filter(log => log.correct == null).length, bulk.length);
console.log('PASS three pages, retry, tri-state Store export', exported.length);
const expected = { version: 0, settings: null };
const winner = await b.w.VFAuth.saveSettings(uid, expected, { limit: 250 });
const loser = await a.w.VFAuth.saveSettings(uid, expected, { limit: 150 });
console.log({ winner, loser });
assert.equal(winner.applied, true);
assert.equal(loser.applied, false);
assert.equal((await a.w.VFAuth.loadCloud()).data.settings.limit, 250);
console.log('PASS offline A → stale B → A → both re-read, nullable correctness and settings CAS');
