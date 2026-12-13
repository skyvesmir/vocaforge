// Synthetic fixtures for account ownership, differential recovery, and outbox interruption.
import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const sources = Object.fromEntries(['fsrs', 'store', 'outbox', 'cloud-sync']
  .map(name => [name, readFileSync(new URL('../public/static/' + name + '.js', import.meta.url), 'utf8')]));
const now = Date.UTC(2026, 11, 10, 3);
const day = '2026-12-10';
const owner = 'vocaforge:outbox:local-owner';
const oldQueue = 'vocaforge:outbox';
const claimKey = oldQueue + ':recovery-owner';
const copy = value => JSON.parse(JSON.stringify(value));
const card = (stamp, reps = 2, suspended = false) => ({
  state: 'review', updated_at_ms: stamp, last_review: now - 60, reps, due: now + 200,
  stability: 2, difficulty: 5, lapses: 0, suspended
});
const log = (id, stamp = now) => ({ card_id: id, reviewed_at: stamp, grade: 3, correct: true });
const qLog = item => ({ id: 'log:' + item.card_id + '@' + item.reviewed_at, kind: 'log', payload: item });
function deferred() {
  let resolve;
  const promise = new Promise(r => { resolve = r; });
  return { promise, resolve };
}

function storage() {
  const values = new Map();
  const byLock = new Map();
  return {
    values, fail: null,
    locks: {
      request(name, run) {
        const result = (byLock.get(name) || Promise.resolve()).then(run);
        byLock.set(name, result.catch(() => {}));
        return result;
      }
    },
    get length() { return values.size; },
    key(index) { return [...values.keys()][index] ?? null; },
    getItem(key) { return values.get(key) ?? null; },
    setItem(key, value) {
      if (this.fail?.(key, value)) throw new Error('fixture quota');
      values.set(key, String(value));
    },
    removeItem(key) { values.delete(key); }
  };
}

function database() {
  const data = { card_states: [], review_logs: [], daily_stats: [] };
  const primary = {
    card_states: ['user_id', 'card_id'], review_logs: ['user_id', 'card_id', 'reviewed_at'],
    daily_stats: ['user_id', 'day']
  };
  const db = {
    data, writes: [], reads: [], batchSizes: [], beforeRead: null, beforeInsert: null, afterInsert: null,
    from(table) {
      assert.ok(data[table], table);
      const filters = [], order = [];
      let changes;
      const rows = () => data[table].filter(row => filters.every(f => f(row)));
      async function read(kind, from, to) {
        db.reads.push([table, kind]);
        const error = await db.beforeRead?.(table, kind);
        if (error) return { error };
        const result = rows().sort((a, b) => {
          for (const field of order) {
            if (a[field] < b[field]) return -1;
            if (a[field] > b[field]) return 1;
          }
          return 0;
        });
        return { data: kind === 'single' ? copy(result[0] ?? null) : copy(result.slice(from, to)) };
      }
      async function insert(input, ignoreDuplicates) {
        const records = Array.isArray(input) ? input : [input];
        const error = await db.beforeInsert?.(table, records);
        if (error) return { error };
        for (const row of records) {
          const exists = data[table].find(other => primary[table].every(k => other[k] === row[k]));
          if (exists && !ignoreDuplicates) return { error: { code: '23505' } };
          if (!exists) {
            data[table].push(copy(row));
            db.writes.push([table, copy(row)]);
          }
        }
        return { error: await db.afterInsert?.(table, records) };
      }
      return {
        select() { return this; },
        eq(field, value) { filters.push(row => row[field] === value); return this; },
        order(field) { order.push(field); return this; },
        or(condition) {
          const stamp = Number(condition.split('.').pop());
          filters.push(row => row.updated_at_ms === null || row.updated_at_ms < stamp);
          return this;
        },
        range: (from, to) => read('range', from, to + 1),
        maybeSingle: () => read('single'),
        limit: limit => read('limit', 0, limit),
        insert: row => insert(row, false),
        upsert(records, options) {
          assert.deepEqual(copy(options), {
            onConflict: 'user_id,card_id,reviewed_at', ignoreDuplicates: true
          });
          db.batchSizes.push(records.length);
          return insert(records, true);
        },
        update(patch) { changes = patch; return this; },
        then(resolve, reject) {
          return Promise.resolve().then(() => {
            for (const row of rows()) {
              Object.assign(row, copy(changes));
              db.writes.push([table, copy(row)]);
            }
            return {};
          }).then(resolve, reject);
        }
      };
    }
  };
  return db;
}

function tab(localStorage, db, initialUser, cloud = null, initialize = () => {}) {
  const listeners = new Map();
  const authListeners = [];
  let user = initialUser ? { uid: initialUser } : null;
  let timers = 0;
  const harness = {
    localStorage, navigator: { onLine: true, locks: localStorage.locks },
    TextEncoder, crypto: webcrypto,
    console: { log() {}, info() {}, warn() {}, error() {} },
    setTimeout() { return ++timers; },
    clearTimeout() {},
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(fn);
    },
    VFAuth: {
      client: db, current: () => user,
      onChange(fn) { authListeners.push(fn); fn(user); },
      async loadCloud(uid) { assert.equal(uid, user.uid); return { ok: true, data: cloud, settingsVersion: 0 }; },
      async saveSettings(uid, expected, settings) {
        assert.equal(uid, user.uid);
        return { ok: true, applied: true, version: expected.version + 1, settings };
      }
    }
  };
  harness.window = harness;
  const context = vm.createContext(harness);
  for (const name of ['fsrs', 'store', 'outbox']) vm.runInContext(sources[name], context);
  initialize(harness);
  vm.runInContext(sources['cloud-sync'], context);
  return Object.assign(harness, {
    change(uid) {
      user = uid ? { uid } : null;
      for (const listener of authListeners) listener(user);
    },
    dispatch(type) { for (const listener of listeners.get(type) || []) listener(); }
  });
}
async function settled(tab) {
  for (let i = 0; i < 100; i++) {
    await new Promise(resolve => setTimeout(resolve, 5));
    if (!tab.VFSync._initializing) return;
  }
  assert.fail('initial sync did not settle');
}

{
  const db = database(), local = storage();
  local.setItem(owner, 'A');
  const raw = JSON.stringify([qLog(log('quarantine'))]);
  local.setItem(oldQueue, raw);
  db.data.card_states.push({ user_id: 'A', card_id: 'server-newer', ...card(now + 1, 4, true) });
  db.data.card_states.push({ user_id: 'A', card_id: 'null-ts', ...card(null) });
  db.data.review_logs.push({ user_id: 'A', ...log('remote') });
  db.data.daily_stats.push({ user_id: 'A', day, stats: { new: 4, review: 10, categories: ['remote'] } });
  const legacy = { cards: { 'server-newer': card(now - 1) }, logs: [log('remote')],
    daily: { [day]: { review: 1 } }, seen: { old: now } };
  const a = tab(local, db, 'A', legacy, ({ Store }) => {
    Store.setCard('server-newer', card(now, 5));
    Store.setCard('null-ts', card(now));
    Store.setCard('offline-card', card(now));
    Store.addLog(log('offline-log'));
    Store.importData({ type: 'vocaforge-backup', data: {
      daily: { [day]: { new: 2, review: 12, categories: ['local'] } }
    } }, 'merge');
  });
  await settled(a);
  assert.equal(a.VFSync.enabled, true);
  assert.equal(a.VFSync.recoveryStatus().pending, 0);
  assert.equal(a.VFSync.recoveryStatus().quarantined, 1);
  assert.equal(local.getItem(oldQueue), raw);
  assert.deepEqual(db.data.review_logs.map(x => x.card_id).sort(), ['offline-log', 'remote']);
  assert.deepEqual(db.data.card_states.map(x => x.card_id).sort(), ['null-ts', 'offline-card', 'server-newer']);
  assert.equal(db.data.card_states.find(x => x.card_id === 'null-ts').updated_at_ms, now);
  assert.equal(a.Store.getCard('server-newer').suspended, true);
  assert.equal(db.data.daily_stats[0].stats.new, 4);
  assert.equal(db.data.daily_stats[0].stats.review, 12);
  assert.deepEqual(db.data.daily_stats[0].stats.categories, ['remote', 'local']);
  assert.equal(a.Store.exportData().data.seen.old, now);
  db.writes.length = 0;
  await settled(tab(local, db, 'A', legacy));
  assert.deepEqual(db.writes, []);
  console.log('Owned differential, card clock/NULL, day max/union, and untouched ownerless and server legacy data');
}

{
  const db = database(), local = storage();
  local.setItem(owner, 'A');
  local.fail = key => key.includes(':entry:');
  db.afterInsert = (table, records) => table === 'review_logs' && records[0].reviewed_at === now + 150
    ? { message: 'network timeout after commit' } : null;
  const a = tab(local, db, 'A', null, ({ Store, VFOutbox }) => {
    const logs = Array.from({ length: 2051 }, (_, i) => log('bulk', now + i));
    assert.equal(Store.importData({ type: 'vocaforge-backup', data: { logs } }, 'replace').ok, true);
    assert.equal(VFOutbox.enqueueLogs([logs[0]]), 0);
  });
  await settled(a);
  assert.equal(db.data.review_logs.length, 200);
  assert.equal(a.Store.getLogs().length, 2051);
  assert.ok(a.VFSync.recoveryStatus().pending > 1800);
  assert.match(a.VFSync.recoveryStatus().error, /network timeout/);
  assert.equal((await a.VFSync.flushBeforeLogout()).ok, false);
  db.afterInsert = null;
  const resumed = tab(local, db, 'A');
  await settled(resumed);
  assert.equal(resumed.VFSync.recoveryStatus().pending, 0);
  assert.equal(resumed.VFSync.recoveryStatus().error, null);
  assert.equal(db.data.review_logs.length, 2051);
  assert.equal(new Set(db.data.review_logs.map(x => x.reviewed_at)).size, 2051);
  assert.ok(db.batchSizes.every(size => size <= 50));
  assert.equal((await resumed.VFSync.flushBeforeLogout()).ok, true);
  console.log('2051 owned logs recover under queue quota and after interrupted acknowledgement');
}

{
  const db = database(), local = storage();
  db.beforeRead = table => table === 'daily_stats' ? { message: 'unavailable' } : null;
  local.setItem(owner, 'A');
  const a = tab(local, db, 'A', null, ({ Store }) => Store.addLog(log('never-discard')));
  await settled(a);
  assert.equal(a.VFSync.status, 'error');
  assert.equal((await a.VFSync.flushBeforeLogout()).ok, false);
  assert.deepEqual(db.writes, []);
  a.change('B');
  assert.equal(local.getItem(owner), 'A');
  assert.equal(a.Store.getLogs()[0].card_id, 'never-discard');
  assert.deepEqual(db.writes, []);
  db.beforeRead = null;
  a.change('A');
  await settled(a);
  assert.deepEqual(db.data.review_logs.map(x => [x.user_id, x.card_id]), [['A', 'never-discard']]);
  console.log('Failed read fences replay and preserves the old Store through a direct account switch');
}

{
  const db = database(), local = storage();
  const raw = JSON.stringify([qLog(log('legacy')), qLog(log('legacy-2', now + 1))]);
  local.setItem(oldQueue, raw);
  const a = tab(local, db, 'A', null, ({ Store }) => Store.addLog(log('unknown-local')));
  await settled(a);
  assert.equal(local.getItem(owner), null);
  assert.equal(a.VFSync.recoveryStatus().requiresConfirmation, true);
  assert.equal(a.VFSync.recoveryStatus().localCounts.log, 1);
  assert.equal(a.VFSync.recoveryExport().legacyQueue, raw);
  assert.deepEqual(db.reads, []);
  const oldToken = a.VFSync.recoveryStatus().token;
  assert.equal((await a.VFSync.confirmRecovery('B', oldToken)).ok, false);
  local.setItem(oldQueue, JSON.stringify([qLog(log('changed-after-preview'))]));
  assert.equal((await a.VFSync.confirmRecovery('A', oldToken)).ok, false);
  assert.equal(local.getItem(owner), null);
  local.setItem(oldQueue, raw);
  db.afterInsert = (table, records) => records.some(x => x.card_id === 'legacy')
    ? { message: 'network timeout after commit' } : null;
  assert.equal((await a.VFSync.confirmRecovery('A', a.VFSync.recoveryStatus().token)).ok, true);
  await settled(a);
  assert.equal(local.getItem(oldQueue), raw);
  assert.equal(JSON.parse(local.getItem(claimKey)).uid, 'A');
  a.change('B');
  assert.equal(local.getItem(owner), 'A');
  assert.ok(db.writes.every(([, row]) => row.user_id === 'A'));
  db.afterInsert = null;
  a.change('A');
  await settled(a);
  assert.equal(local.getItem(oldQueue), null);
  assert.equal(local.getItem(claimKey), null);
  assert.equal(db.data.review_logs.length, 3);
  console.log('Ownerless Store/export, exact raw queue retained until confirmation and all acknowledgements');
}

{
  const db = database(), local = storage();
  local.setItem(owner, 'A');
  const a = tab(local, db, 'A'), b = tab(local, db, 'A');
  await Promise.all([settled(a), settled(b)]);
  const began = deferred(), finish = deferred();
  db.beforeInsert = async (_, records) => {
    if (records[0].card_id === 'from-a') {
      began.resolve();
      await finish.promise;
    }
  };
  assert.equal(a.VFOutbox.enqueueLogs([log('from-a')]), 1);
  const sent = a.VFOutbox.flush();
  await began.promise;
  assert.equal(b.VFOutbox.enqueueLogs([log('from-b')]), 1);
  const next = b.VFOutbox.flush();
  finish.resolve();
  await Promise.all([sent, next]);
  assert.equal(a.VFOutbox.pending().total, 0);
  assert.deepEqual(db.data.review_logs.map(x => x.card_id), ['from-a', 'from-b']);
  console.log('Mutations from two tabs survive in-flight acknowledge and drain once');
}

{
  const db = database(), local = storage();
  local.setItem(owner, 'A');
  local.setItem(oldQueue, '{"not":"a queue"}');
  local.setItem(oldQueue + ':user:A', '[1]');
  const a = tab(local, db, 'A');
  await settled(a);
  assert.equal(a.VFSync.recoveryStatus().quarantineUnreadable, true);
  assert.equal(a.VFSync.recoveryStatus().error, 'outbox-unreadable');
  assert.equal(a.VFSync.recoveryExport().legacyQueue, '{"not":"a queue"}');
  assert.equal((await a.VFSync.flushBeforeLogout()).ok, false);
  assert.equal(local.getItem(oldQueue + ':user:A'), '[1]');
  console.log('Unreadable quarantine and account queue remain intact and visible');
}

for (const legacy of [{ cards: { only: card(now) } }, { logs: [log('only')] }, { daily: { [day]: { review: 8 } } }]) {
  const db = database(), local = storage();
  local.setItem(owner, 'A');
  const a = tab(local, db, 'A', legacy, ({ Store, VFOutbox }) => {
    Store.addLog(log('offline'));
    VFOutbox.enqueueLogs([log('offline')]);
  });
  await settled(a);
  assert.match(a.VFSync.lastError, /移行待ち/);
  assert.equal((await a.VFOutbox.flush()).ok, false);
  assert.equal(a.Store.getLogs().length, 1);
  assert.equal(a.VFOutbox.pending().total, 1);
  assert.deepEqual(db.writes, []);
}
console.log('Unmigrated legacy keys block recovery and queued writes');

{
  const db = database(), local = storage();
  const raw = JSON.stringify({ [day]: { review: 3, themes: { legacy: ['keep'] } } });
  local.setItem(owner, 'A');
  local.setItem('vocaforge:daily', raw);
  const a = tab(local, db, 'A');
  assert.equal(a.Store.setDailyDueTotal(12, now), null);
  await settled(a);
  assert.equal(local.getItem('vocaforge:daily'), raw);
  assert.equal(a.VFSync.recoveryExport().localDailyRaw, raw);
  assert.equal(a.VFSync.lastError, 'daily-record-unreadable');
  assert.equal((await a.VFSync.flushBeforeLogout()).ok, false);
  assert.deepEqual(db.writes, []);
  console.log('Malformed collections survive both normal daily startup and deferred recovery');
}

{
  const db = database(), local = storage();
  local.setItem(owner, 'A');
  const a = tab(local, db, 'A');
  await settled(a);
  db.data.review_logs.push(...Array.from({ length: 20000 }, (_, i) =>
    ({ user_id: 'A', ...log('server', now + i) })));
  const began = deferred(), finish = deferred();
  db.beforeInsert = async (table, records) => {
    if (table === 'review_logs' && records.some(row => row.card_id === 'first-local')) {
      began.resolve();
      await finish.promise;
    }
  };
  a.Store.addLog(log('first-local', now - 2));
  a.VFSync.requestRecovery();
  a.dispatch('online');
  await began.promise;
  a.Store.addLog(log('later-local', now - 1));
  local.fail = key => key.includes(':entry:');
  assert.equal(a.VFOutbox.enqueueLogs([log('later-local', now - 1)]), 0);
  assert.equal((await a.VFSync.flushBeforeLogout()).ok, false);
  finish.resolve();
  await settled(a);
  assert.equal(a.Store.getLogs().some(row => row.card_id === 'later-local'), true);
  assert.equal(db.data.review_logs.some(row => row.card_id === 'later-local'), false);
  a.dispatch('online');
  await settled(a);
  assert.equal(db.data.review_logs.some(row => row.card_id === 'later-local'), true);
  console.log('A failed enqueue during a second pull remains recoverable before the local log cap');
}

{
  const db = database(), local = storage();
  local.setItem(owner, 'A');
  const raw = { [day]: { review: 3, themes: { prior: ['keep'] } } };
  db.beforeRead = table => {
    if (table === 'daily_stats') {
      // A second tab replaces the snapshot after loadCloud but before the row read returns.
      local.setItem('vocaforge:daily', JSON.stringify(raw));
    }
  };
  const a = tab(local, db, 'A');
  await settled(a);
  assert.equal(a.VFSync.lastError, 'daily-record-unreadable');
  assert.deepEqual(JSON.parse(local.getItem('vocaforge:daily')), raw);
  assert.deepEqual(db.writes, []);
  console.log('A malformed snapshot introduced during the row read stays untouched');
}

for (const malformedLocal of [true, false]) {
  const db = database(), local = storage();
  local.setItem(owner, 'A');
  const bad = { [day]: { themes: { old: ['keep'] } } };
  const good = { '2026-12-09': { review: 1 } };
  const before = JSON.stringify(malformedLocal ? bad : good);
  local.setItem('vocaforge:daily', before);
  const a = tab(local, db, 'A');
  const result = a.Store.importData({ type: 'vocaforge-backup',
    data: { cards: { extra: card(now) }, daily: malformedLocal ? good : bad } }, 'merge');
  assert.equal(result.ok, false);
  assert.equal(local.getItem('vocaforge:daily'), before);
  assert.equal(a.Store.getCard('extra'), null);
  await settled(a);
}
console.log('Merge checks both daily sources before any write');
