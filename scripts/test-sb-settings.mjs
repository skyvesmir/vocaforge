// SB-04 client regression. Load the real auth bridge with an isolated Supabase double.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';
import vm from 'node:vm';

const source = name => readFileSync(new URL('../public/static/' + name, import.meta.url), 'utf8');
const authSource = source('supabase-auth.js').replace(/^import .*;$/m, 'const createClient = window.createClient;');
const clone = value => JSON.parse(JSON.stringify(value));
const plain = (actual, expected) => assert.deepEqual(clone(actual), expected);
const ownerKey = 'vocaforge:outbox:local-owner';
const rawSettings = 'vocaforge:settings';
const now = Date.UTC(2026, 11, 13);
const settle = async () => { for (let i = 0; i < 120; i++) await Promise.resolve(); };
let nextTab = 0;

function deferred() {
  let resolve;
  const promise = new Promise(done => { resolve = done; });
  return { promise, resolve };
}

function database() {
  const db = {
    rows: new Map(), reads: [], writes: [], schema: true, error: null,
    beforeWrite: null, afterWrite: null, beforeRead: null,
    row(uid, settings, version = 0, extra = {}, updatedAt = now) {
      db.rows.set(uid, { data: { ...extra, settings }, updated_at_ms: updatedAt, settings_version: version });
    },
    client(getUid) {
      return {
        from(table) {
          assert.equal(table, 'user_data');
          let columns, expectedUid;
          return {
            select(cols) { columns = cols; return this; },
            eq(key, value) { assert.equal(key, 'user_id'); expectedUid = value; return this; },
            async maybeSingle() {
              const uid = getUid();
              db.reads.push({ uid, expectedUid, columns });
              if (db.beforeRead) await db.beforeRead(uid);
              assert.equal(expectedUid, uid);
              if (!db.schema && columns.includes('settings_version')) return { error: { code: '42703' } };
              const row = db.rows.get(uid);
              return { data: row ? clone(row) : null };
            }
          };
        },
        async rpc(name, incoming) {
          assert.equal(name, 'vf_save_settings_v1');
          const args = clone(incoming);
          const uid = getUid();
          db.writes.push(args);
          assert.deepEqual(Object.keys(args).sort(), [
            'p_expected_settings', 'p_expected_user', 'p_expected_version', 'p_new_settings'
          ]);
          if (db.beforeWrite) await db.beforeWrite(args);
          if (uid !== args.p_expected_user) return { error: { code: '42501', message: 'account mismatch' } };
          if (!db.schema) return { error: { code: 'PGRST202' } };
          if (db.error) return { error: { message: db.error } };
          const row = db.rows.get(uid);
          const version = row?.settings_version ?? 0;
          const stored = row?.data.settings ?? null;
          let result;
          try {
            assert.equal(args.p_expected_version, version);
            assert.deepEqual(args.p_expected_settings, stored);
            const settings = args.p_new_settings;
            const next = version + (isDeepStrictEqual(stored, settings) ? 0 : 1);
            db.rows.set(uid, { data: { ...row?.data, settings },
              updated_at_ms: row?.updated_at_ms ?? null, settings_version: next });
            result = { applied: true, version: next, settings };
          } catch (error) {
            if (!(error instanceof assert.AssertionError)) throw error;
            result = { applied: false, reason: 'conflict', version, settings: stored };
          }
          if (db.afterWrite) await db.afterWrite(args);
          return { data: clone(result) };
        }
      };
    }
  };
  return db;
}

function browserStorage(entries = [], withLocks = false) {
  const chains = new Map();
  const locks = withLocks ? {
    request(name, fn) {
      const run = (chains.get(name) || Promise.resolve()).then(fn);
      chains.set(name, run.catch(() => {}));
      return run;
    }
  } : undefined;
  return { data: new Map(entries), tabs: new Set(), locks, rejectWrite: () => false };
}

function tab(db, { browser = browserStorage(), uid: initialUid = 'A', start = true } = {}) {
  const tabId = ++nextTab;
  let uid = initialUid, authCallback, nextTimer = 0, ids = 0;
  const timers = new Map(), listeners = new Map(), routes = [];
  const view = {
    listen(type, callback) {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type).add(callback);
    },
    emit(type, event) { for (const callback of listeners.get(type) || []) callback(event); },
    close() { browser.tabs.delete(view); }
  };
  browser.tabs.add(view);
  function storageChange(key, newValue) {
    const oldValue = browser.data.get(key) ?? null;
    if (oldValue === newValue) return;
    if (newValue === null) browser.data.delete(key);
    else browser.data.set(key, newValue);
    for (const peer of browser.tabs) {
      if (peer !== view) queueMicrotask(() => peer.emit('storage', { key, oldValue, newValue }));
    }
  }
  const client = db.client(() => uid);
  function getSession() { return uid ? { user: { id: uid } } : null; }
  client.auth = {
    onAuthStateChange(fn) { authCallback = fn; },
    async getSession() { return { data: { session: getSession() } }; }
  };
  class FixedDate extends Date {
    constructor(...args) { super(...(args.length ? args : [now])); }
    static now() { return now; }
  }
  const quiet = { log() {}, warn() {}, error() {}, info() {} };
  const window = {
    VF_CONFIG: { SUPABASE_URL: 'https://example.invalid', SUPABASE_ANON_KEY: 'fake' },
    createClient: () => client, console: quiet, Date: FixedDate,
    navigator: { locks: browser.locks },
    crypto: { randomUUID: () => 'test-' + tabId + '-' + (++ids) },
    localStorage: {
      getItem: key => browser.data.get(key) ?? null,
      setItem(key, value) {
        if (browser.rejectWrite(key)) throw new Error('synthetic quota exceeded');
        storageChange(key, String(value));
      },
      removeItem: key => storageChange(key, null)
    },
    Event: class { constructor(type) { this.type = type; } },
    addEventListener: view.listen,
    dispatchEvent: event => view.emit(event.type, event),
    setTimeout(fn) { timers.set(++nextTimer, fn); return nextTimer; },
    clearTimeout(id) { timers.delete(id); },
    VF: { STATE: { route: 'settings' } },
    __go: route => routes.push(route),
    VFOutbox: { remote: {
      fetchCardStates: async () => ({ ok: true, cards: {} }),
      fetchReviewLogs: async () => ({ ok: true, logs: [] }),
      fetchDailyStats: async () => ({ ok: true, daily: {} })
    }, claimGuestQueue: () => true, recover: async (items, confirmed) => {
      confirmed(items.length);
      return { ok: true };
    }, clearStorageError() {}, flush: async () => ({ ok: true }) }
  };
  window.window = window;
  const context = vm.createContext(window);
  vm.runInContext(source('store.js'), context, { filename: 'store.js' });
  const init = () => {
    vm.runInContext(source('cloud-sync.js'), context, { filename: 'cloud-sync.js' });
    vm.runInContext(authSource, context, { filename: 'supabase-auth.js' });
    return view.sync;
  };
  Object.assign(view, { store: window.Store, browser, routes, init,
    change(nextUid) { uid = nextUid; authCallback('SIGNED_IN', getSession()); },
    timers() { for (const [id, fn] of [...timers]) if (timers.delete(id)) fn(); }
  });
  Object.defineProperty(view, 'sync', { get: () => window.VFSync });
  if (start) init();
  return view;
}

const cases = [];
async function test(name, fn) {
  await fn();
  cases.push(name);
  console.log('PASS', name);
}

await test('settings-only cloud startup replaces untracked stale settings regardless of learning time', async () => {
  const db = database();
  db.row('A', { reviewPerDay: 250 }, 4, {}, null);
  const browser = browserStorage([[ownerKey, 'A'], [rawSettings, '{"reviewPerDay":150}']]);
  const t = tab(db, { browser, start: false });
  t.store.setUpdatedAt(now + 90000);
  t.init();
  await settle();
  assert.equal(t.store.getSettings().reviewPerDay, 250);
  assert.equal(t.store.getUpdatedAt(), now + 90000);
  assert.ok(t.routes.includes('settings'));
  t.store.setCard('synthetic', { state: 'new' });
  t.timers();
  assert.equal((await t.sync.flush()).ok, true);
  assert.equal(db.writes.length, 0);
});

await test('new account inserts settings only and retains learning timestamp', async () => {
  const db = database();
  const t = tab(db, { uid: null, browser: browserStorage([], true) });
  await settle();
  t.store.setSettings({ reviewPerDay: 150 });
  t.change('A');
  await settle();
  assert.equal(t.sync.recoveryStatus().requiresConfirmation,true);
  assert.equal(db.writes.length,0);
  await t.sync.confirmRecovery('A',t.sync.recoveryStatus().token);
  await settle();
  assert.equal(t.sync.status, 'saved');
  assert.equal(db.writes.length, 1);
  assert.equal(db.writes[0].p_expected_version, 0);
  assert.equal(db.writes[0].p_expected_settings, null);
  assert.deepEqual(Object.keys(db.rows.get('A').data), ['settings']);
  assert.equal(db.rows.get('A').updated_at_ms, null);
  assert.equal(t.store.getUpdatedAt(), 0);
});

await test('quota during guest transfer keeps the draft for retry by the same account only', async () => {
  const db = database(), browser = browserStorage([], true);
  const t = tab(db, { browser, uid: null });
  await settle();
  t.store.setSettings({ reviewPerDay: 150 });
  browser.rejectWrite = key => key === 'vocaforge:settings-sync:user:A';
  t.change('A');
  await settle();
  assert.equal(t.sync.recoveryStatus().requiresConfirmation,true);
  assert.equal(db.writes.length,0);
  await t.sync.confirmRecovery('A',t.sync.recoveryStatus().token);
  await settle();
  assert.equal(t.sync.lastError, 'settings-guest-transfer-failed');
  assert.equal(db.writes.length, 0);
  t.close();
  browser.rejectWrite = () => false;
  const other = tab(db, { browser, uid: 'B' });
  await settle();
  assert.equal(db.writes.length, 0);
  other.change('A');
  await settle();
  assert.equal(db.writes.length, 1);
  assert.equal(db.writes[0].p_expected_user, 'A');
  assert.equal(db.rows.get('A').data.settings.reviewPerDay, 150);
  assert.equal(browser.data.has('vocaforge:settings-sync:guest'), false);
});

await test('settings RPC preserves concurrent backup and legacy keys', async () => {
  const db = database();
  db.row('A', { reviewPerDay: 250 }, 1, { cards: {} });
  const t = tab(db);
  await settle();
  t.store.setSettings({ reviewPerDay: 150 });
  const inFlight = deferred();
  db.beforeWrite = () => inFlight.promise;
  const save = t.sync.flush();
  await settle();
  const changedBackup = { cards: { synthetic: { state: 'new' } }, extraLegacyKey: [1, 2] };
  db.row('A', { reviewPerDay: 250 }, 1, changedBackup, now + 999);
  inFlight.resolve();
  assert.equal((await save).ok, true);
  plain(db.rows.get('A').data, { ...changedBackup, settings: db.writes[0].p_new_settings });
  assert.equal(db.rows.get('A').updated_at_ms, now + 999);
  assert.equal(t.store.getUpdatedAt(), 0);
});

await test('cross-device conflict keeps draft through reload and rejects stale explicit resolution', async () => {
  const db = database();
  db.row('A', { reviewPerDay: 100 }, 1);
  const a = tab(db), b = tab(db);
  await settle();
  a.store.setSettings({ reviewPerDay: 150 });
  b.store.setSettings({ reviewPerDay: 250 });
  assert.equal((await b.sync.flush()).ok, true);
  assert.equal((await a.sync.flush()).error, 'settings-conflict');
  assert.equal(a.sync.status, 'error');
  const conflict = a.sync.snapshot().settingsConflict;
  assert.equal(conflict.local.reviewPerDay, 150);
  assert.equal(conflict.remote.reviewPerDay, 250);
  const n = db.writes.length;
  assert.equal((await a.sync.flushBeforeLogout()).ok, false);
  assert.equal(db.writes.length, n);
  a.close();
  const reload = tab(db, { browser: a.browser });
  await settle();
  assert.equal(reload.store.getSettings().reviewPerDay, 150);
  assert.equal(reload.sync.snapshot().settingsConflict.token, conflict.token);
  b.store.setSettings({ reviewPerDay: 300 });
  assert.equal((await b.sync.flush()).ok, true);
  assert.equal((await reload.sync.resolveSettingsConflict('local', conflict.token)).error, 'settings-conflict');
  assert.equal(db.rows.get('A').data.settings.reviewPerDay, 300);
  const updated = reload.sync.snapshot().settingsConflict;
  assert.notEqual(conflict.token, updated.token);
  assert.equal((await reload.sync.resolveSettingsConflict('cloud', conflict.token)).error, 'settings-conflict-changed');
  assert.equal(reload.store.getSettings().reviewPerDay, 150);
  assert.equal((await reload.sync.resolveSettingsConflict('local', updated.token)).ok, true);
  assert.equal(db.rows.get('A').data.settings.reviewPerDay, 150);
  assert.equal(reload.sync.snapshot().settingsConflict, null);
});

await test('legacy same-version settings change is detected and cloud acceptance rechecks server', async () => {
  const db = database();
  db.row('A', { reviewPerDay: 100 }, 2);
  const t = tab(db);
  await settle();
  t.store.setSettings({ reviewPerDay: 150 });
  db.row('A', { reviewPerDay: 250 }, 2);
  assert.equal((await t.sync.flush()).error, 'settings-conflict');
  const conflict = t.sync.snapshot().settingsConflict;
  db.row('A', { reviewPerDay: 300 }, 2);
  assert.equal((await t.sync.resolveSettingsConflict('cloud', conflict.token)).error, 'settings-conflict-changed');
  assert.equal(t.store.getSettings().reviewPerDay, 150);
  const updated = t.sync.snapshot().settingsConflict;
  const writes = db.writes.length;
  assert.equal((await t.sync.resolveSettingsConflict('cloud', updated.token)).ok, true);
  assert.equal(t.store.getSettings().reviewPerDay, 300);
  assert.equal(db.writes.length, writes);
});

await test('same-browser tab edit during an in-flight save remains pending and exports correctly', async () => {
  const db = database();
  db.row('A', { reviewPerDay: 100 }, 1);
  const a = tab(db), b = tab(db, { browser: a.browser });
  await settle();
  a.store.setSettings({ reviewPerDay: 150 });
  const network = deferred();
  db.afterWrite = () => network.promise;
  const first = a.sync.flush();
  await settle();
  b.store.setSettings({ reviewPerDay: 250 });
  network.resolve();
  const result = await first;
  assert.equal(result.pending, true);
  assert.equal(a.store.exportData().data.settings.reviewPerDay, 250);
  assert.equal((await b.sync.flush()).ok, true);
  assert.equal(db.writes[1].p_expected_version, 2);
  assert.equal(db.rows.get('A').data.settings.reviewPerDay, 250);
  assert.equal(a.store.getSettings().reviewPerDay, 250);
});

await test('two live tabs use a shared lock and submit a shared edit once', async () => {
  const db = database(), browser = browserStorage([], true);
  db.row('A', { reviewPerDay: 100 }, 1);
  const a = tab(db, { browser }), b = tab(db, { browser });
  await settle();
  a.store.setSettings({ reviewPerDay: 150 });
  const results = await Promise.all([a.sync.flush(), b.sync.flush()]);
  assert.ok(results.every(result => result.ok));
  assert.equal(db.writes.length, 1);
  assert.equal(db.rows.get('A').data.settings.reviewPerDay, 150);
  assert.equal(b.sync.snapshot().settingsConflict, null);

  a.store.setSettings({ reviewPerDay: 160 });
  a.close();
  await settle();
  b.timers();
  await settle();
  assert.equal(db.writes.length, 2);
  assert.equal(db.rows.get('A').data.settings.reviewPerDay, 160);
});

await test('a lost success response is confirmed by a separate read on retry', async () => {
  const db = database();
  db.row('A', { reviewPerDay: 100 }, 1);
  const t = tab(db);
  await settle();
  t.store.setSettings({ reviewPerDay: 150 });
  db.afterWrite = () => { throw new Error('lost response'); };
  assert.match((await t.sync.flush()).error, /lost response/);
  assert.equal(db.rows.get('A').data.settings.reviewPerDay, 150);
  assert.equal(t.sync.status, 'error');
  db.afterWrite = null;
  assert.equal((await t.sync.flush()).ok, true);
  assert.equal(db.reads.length, 2);
  assert.equal(db.writes.length, 2);
  assert.equal(db.rows.get('A').settings_version, 2);
  assert.equal(t.sync.snapshot().settingsConflict, null);
});

await test('pending edit survives account switch and old save result cannot affect the next account', async () => {
  const db = database();
  db.row('A', { reviewPerDay: 100 }, 1);
  db.row('B', { reviewPerDay: 250 }, 8);
  const a = tab(db);
  await settle();
  a.store.setSettings({ reviewPerDay: 150 });
  const network = deferred();
  db.afterWrite = () => network.promise;
  const savingA = a.sync.flush();
  await settle();
  a.store.setSettings({ reviewPerDay: 160 });
  a.change('B');
  await settle();
  network.resolve();
  assert.equal((await savingA).skipped, true);
  assert.equal(a.store.getSettings().reviewPerDay, 250);
  assert.equal(db.writes.filter(call => call.p_expected_user === 'B').length, 0);
  a.change('A');
  await settle();
  assert.equal(a.store.getSettings().reviewPerDay, 160);
  assert.equal(a.sync.snapshot().settingsConflict.remote.reviewPerDay, 150);
});

await test('SQL rollback fallback keeps learning reads and a failed edit stays pending', async () => {
  const db = database();
  db.schema = false;
  db.row('A', { reviewPerDay: 100 }, 0);
  const t = tab(db);
  await settle();
  assert.equal(t.sync.enabled, true);
  assert.equal(t.store.getSettings().reviewPerDay, 100);
  assert.equal(db.reads.length, 2);
  t.store.setSettings({ reviewPerDay: 150 });
  assert.equal((await t.sync.flush()).error, 'settings-cas-unavailable');
  assert.equal(db.writes.length, 0);
  db.schema = true;
  t.emit('online');
  await settle();
  const conflict = t.sync.snapshot().settingsConflict;
  assert.equal(conflict.local.reviewPerDay, 150);
  db.error = 'synthetic network error';
  assert.equal((await t.sync.resolveSettingsConflict('local', conflict.token)).error, db.error);
  assert.equal(t.sync.snapshot().settingsConflict.token, conflict.token);
  db.error = null;
  assert.equal((await t.sync.resolveSettingsConflict('local', conflict.token)).ok, true);
});

await test('startup session fallback cannot replace a newer authentication event', async () => {
  const db = database();
  const t = tab(db, { uid: 'A' });
  t.change('B');
  await settle();
  assert.equal(t.browser.data.get(ownerKey), 'B');
  assert.equal(t.sync.enabled, true);
});

console.log('SB-04 settings:', cases.length, 'passed');
