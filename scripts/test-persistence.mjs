// Isolated regression tests for existing storage/sync behavior.
// No real browser storage, network, credentials or learner data.
// Baseline: 2ae8d865455ef6e6658cdd535fcee8ebb37914ad. Run: TZ=Asia/Tokyo node scripts/test-persistence.mjs
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {webcrypto} from 'node:crypto';
import vm from 'node:vm';

function createHarness(load, memory=new Map()){
  const clock=Date.UTC(2026,11,11,3);let timerId=0;
  const listeners = new Map(), timers = new Map();
  const localStorage={get length(){return memory.size;},key:i=>[...memory.keys()][i] ?? null,
    getItem:k=>memory.has(k)?memory.get(k):null,setItem:(k,v)=>memory.set(k,String(v)),removeItem:k=>memory.delete(k)};
  class FixedDate extends Date {constructor(...args){super(...(args.length?args:[clock]));}static now(){return clock;}}
  const quiet={log(){},info(){},warn(){},error(){}};
  const win={localStorage,Date:FixedDate,console:quiet,TextEncoder,crypto:webcrypto,navigator:{onLine:true,locks:{request:(_key, fn)=>Promise.resolve().then(fn)}},setTimeout(fn) { timers.set(++timerId, fn); return timerId; },
    clearTimeout(id) { timers.delete(id); },
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(fn);
    }};
  win.window=win;
  const run=load(win);
  for(const f of ['fsrs.js','store.js','outbox.js'])run(f);
  return {window:win,memory,run,
    dispatch(type, event) { for (const fn of listeners.get(type) || []) fn(event); },
    fireTimers() { for (const [id, fn] of [...timers]) { if (timers.delete(id)) fn(); } }
  };
}

async function suite(make, assert) {
  const now=Date.UTC(2026,11,11,3), day='2026-12-11', tests=[];
  const copy=x=>JSON.parse(JSON.stringify(x));
  const same=(a,b,msg)=>assert.deepEqual(copy(a),copy(b),msg);
  const test=async(label,fn)=>{await fn();tests.push(label);};
  const card=(t,reps=2,extra={})=>({state:'review',stability:2.4,difficulty:5,due:t+86400000,last_review:t,updated_at_ms:t,reps,lapses:1,...extra});
  const log=(id,t)=>({card_id:id,reviewed_at:t,grade:3,correct:true,elapsed_days:1,format:'mc-ej',duration_ms:3000,s_before:1.2,d_before:5,s_after:2.4,d_after:4.9});
  const backup=d=>({type:'vocaforge-backup',data:d});
  await test('backup round-trip and malformed input',()=>{
    const a=make(), b=make(), S=a.window.Store,T=b.window.Store;
    S.setSettings({wordDataset:'full',requestRetention:.92});
    S.setCard('w-a',card(now));
    S.addLog(log('w-a',now));
    S.addStudyMs(5000,now);
    const data=copy(S.exportData().data);
    assert.equal(T.importData(backup(data),'replace').ok,true);
    same(T.exportData().data,data);
    assert.equal(T.importData({type:'not-backup'},'replace').ok,false);
    same(T.exportData().data,data);
  });
  await test('manual merge of a legacy backup is idempotent', () => {
    const { window: w } = make();
    const S = w.Store;
    const shared = log('w-local', now);
    const old = log('w-old', now - 1000);
    S.importData(backup({
      cards: { 'w-local': card(now) }, logs: [shared],
      daily: { [day]: { studyMs: 7000, review: 1 } },
      seen: { 'w-local': now }, settings: { requestRetention: 0.92 }, reviewCount: 5
    }), 'replace');
    const fixture = backup({
      cards: { 'w-local': card(now - 1000), 'w-old': card(now - 1000) },
      logs: [old, shared], daily: { [day]: { studyMs: 3000, review: 2 } },
      seen: { 'w-local': now - 1000, 'w-old': now - 1000 }, settings: { wordDataset: 'full' }
    });
    assert.equal(S.importData(fixture, 'merge').ok, true);
    const merged = copy(S.exportData().data);
    same(merged.cards, { 'w-local': card(now), 'w-old': card(now - 1000) });
    same(merged.logs, [old, shared]);
    same(merged.seen, { 'w-local': now, 'w-old': now - 1000 });
    assert.equal(merged.daily[day].studyMs, 7000);
    assert.equal(merged.daily[day].review, 2);
    assert.equal(merged.reviewCount, 5);
    assert.equal(merged.settings.wordDataset, 'full');
    assert.equal(merged.settings.requestRetention, 0.92);
    assert.equal(S.importData(fixture, 'merge').ok, true);
    same(S.exportData().data, merged);
  });
  await test('snapshot merge preserves both sides and is idempotent',()=>{
    const {window:w}=make();const S=w.Store;
    const local={cards:{'w-a':card(now),'w-local':card(now)},logs:[log('w-a',now)],daily:{[day]:{studyMs:5000,review:2}},seen:{'w-a':now},settings:{wordDataset:'target1900'},reviewCount:4};
    const remote={cards:{'w-a':card(now-1000),'w-remote':card(now+1000)},logs:[log('w-a',now),log('w-remote',now+1000)],daily:{[day]:{studyMs:8000,review:1}},seen:{'w-remote':now+1000},settings:{wordDataset:'full'},reviewCount:6,updatedAt:now+1000};
    assert.equal(S.importData(backup(local),'replace').ok,true);S.setUpdatedAt(now);
    let dirty=0;S.onDirty(()=>dirty++);
    S.mergeData(remote);const result=copy(S.exportData().data);
    same(Object.keys(result.cards).sort(),['w-a','w-local','w-remote']);
    assert.equal(result.cards['w-a'].last_review,now);
    assert.equal(result.logs.length,2);
    assert.equal(result.reviewCount,6);
    assert.equal(result.daily[day].studyMs,8000);
    assert.equal(result.daily[day].review,2);
    assert.equal(result.settings.wordDataset,'full');
    assert.equal(dirty,0);
    S.mergeData(remote);same(S.exportData().data,result);assert.equal(dirty,0);
  });
  await test('row merge: clock order, local-only, and metadata',()=>{
    const {window:w}=make(),S=w.Store;
    S.setCard('w-a',card(now,2,{deck:'words',group:3,first_day:'2026-12-10'}));
    S.setCard('w-local',card(now+1000));
    S.setCard('w-same',card(now,3));
    let dirty=0;S.onDirty(()=>dirty++);
    const result=S.mergeCardStatesByTime({'w-a':card(now+1000,4),'w-remote':card(now),'w-local':card(now),'w-same':card(now,9)});
    same(result.toPush,['w-local']);
    assert.equal(result.fromServer,1);assert.equal(result.localNewer,1);assert.equal(result.added,1);assert.equal(result.same,1);
    assert.equal(S.getCard('w-a').deck,'words');assert.equal(S.getCard('w-a').group,3);
    assert.equal(S.getCard('w-a').first_day,'2026-12-10');assert.equal(S.getCard('w-a').reps,4);
    assert.equal(S.getCard('w-same').reps,3);assert.equal(dirty,0);
  });
  await test('row logs and daily counters: deduplication and no addition',()=>{
    const {window:w}=make(),S=w.Store;
    S.addLog(log('w-a',now));S.addStudyMs(7000,now);
    const l=log('w-b',now+1000);
    assert.equal(S.appendMissingLogs([log('w-a',now),l,l]).added,1);
    assert.equal(S.getLogs().length,2);same(S.getLogs()[1],l);
    assert.equal(S.appendMissingLogs([l]).added,0);
    const remote={[day]:{studyMs:10000,review:2}};
    S.mergeDailyStatsRows(remote);S.mergeDailyStatsRows(remote);
    assert.equal(S.getStudyMs(now),10000);assert.equal(S.getAllDaily()[day].review,2);
  });
  await test('outbox offline, persisted queue, retry, log fields and deduplication',async()=>{
    const a=make(),w=a.window, O=w.VFOutbox;
    w.navigator.onLine=false;
    const l=log('w-a',now);
    O.enqueueLogs([l,l]);assert.equal(O.pending().total,1);
    const b=make(a.memory),B=b.window.VFOutbox;
    b.window.navigator.onLine=false;
    assert.equal((await B.flush()).reason,'offline');assert.equal(B.pending().total,1);
    b.window.navigator.onLine=true;
    assert.equal((await B.flush()).reason,'not-logged-in');
    let failure=true, inserted=[];
    b.window.VFAuth={current:()=>({uid:'mock-user'}),client:{from(table){
      assert.equal(table,'review_logs');
      const filters = [];
      return {select(){return this;},eq(key,value){filters.push([key,value]);return this;},limit:async limit=>{
        same(filters,[['user_id','mock-user'],['card_id',l.card_id],['reviewed_at',l.reviewed_at]]);
        assert.equal(limit,1);
        return failure?{error:{message:'network timeout'}}:{data:inserted.length?[{card_id:l.card_id}]:[],error:null};
      },
        insert:async(row)=>{inserted.push(copy(row));return {error:null};}};
    }}};
    B.claimGuestQueue('mock-user');
    const failed=await B.flush();assert.equal(failed.failed,1);assert.equal(B.pending().total,1);assert.equal(B.pending().maxTries,1);
    failure=false;
    const good=await B.flush();assert.equal(good.sent,1);assert.equal(B.pending().total,0);
    same(inserted[0],{user_id:'mock-user',...l});
    B.enqueueLogs([l]);await B.flush();assert.equal(inserted.length,1);assert.equal(B.pending().total,0);
  });
  await test('outbox avoids overwriting newer card and uses conditional update',async()=>{
    const {window:w}=make(),O=w.VFOutbox;
    let serverTime=now+1000,updates=[];
    w.VFAuth={current:()=>({uid:'mock-user'}),client:{from(table){
      assert.equal(table,'card_states');
      const filters = [];
      const assertScope = () => same(filters, [['user_id','mock-user'],['card_id','w-a']]);
      const q={select(){return q;},eq(key,value){filters.push([key,value]);return q;},maybeSingle:async()=>{
          assertScope();
          return {data:{updated_at_ms:serverTime},error:null};
        }, update(row){q.row=copy(row);return q;},lt(key,value){
          assertScope();
          updates.push({row:q.row,key,value});
          return Promise.resolve({error:null});
        }};
      return q;
    }}};
    O.enqueueCards([{cardId:'w-a',state:card(now)}]);
    assert.equal((await O.flush()).sent,1);assert.equal(updates.length,0);
    O.enqueueCards([{cardId:'w-a',state:card(now+2000)}]);
    assert.equal((await O.flush()).sent,1);assert.equal(updates.length,1);
    assert.equal(updates[0].key,'updated_at_ms');assert.equal(updates[0].value,now+2000);
    assert.equal(updates[0].row.updated_at_ms,now+2000);
  });
  await test('mocked initial cloud sync, settings-only push and logout backup',async()=>{
    const a=make(),w=a.window,S=w.Store;
    S.setCard('w-local',card(now));
    S.setUpdatedAt(now);
    let user=null, authListener, saved=[], routes=[];
    const cloud={cards:{'w-legacy':card(now-1000)},logs:[log('w-legacy',now-1000)],daily:{[day]:{studyMs:3000}},seen:{'w-legacy':now-1000},reviewCount:1,settings:{wordDataset:'full'}};
    w.VFAuth={current:()=>user,onChange(fn){authListener=fn;fn(user);},loadCloud:async()=>({ok:true,data:copy(cloud),updatedAt:now+1000,settingsVersion:0}),
      saveSettings:async(uid,expected,value)=>{
        saved.push(copy({uid,expected,value}));return {ok:true,applied:true,version:1,settings:value};
      }};
    w.VF={STATE:{route:'browse'}};w.__go=r=>routes.push(r);
    const queued=[];
    w.VFOutbox={remote:{
      fetchCardStates:async()=>({ok:true,cards:{'w-remote':card(now+1000),'w-legacy':card(now-1000)}}),
      fetchReviewLogs:async()=>({ok:true,logs:[log('w-remote',now+1000),...cloud.logs]}),
      fetchDailyStats:async()=>({ok:true,daily:{[day]:{studyMs:6000}}})
    }, mergedDaily:S.mergeDailyRecord, recover:async(items, ack)=>{
      queued.push(...items.map(x=>x.payload.card_id));ack(items.length);return {ok:true};
    },clearStorageError(){},flush:async()=>({ok:true})};
    a.run('cloud-sync.js');assert.ok(S.getCard('w-local'),'initial unauthenticated event must not reset data');
    user={uid:'mock-user'};authListener(user);
    const preview=w.VFSync.recoveryStatus();
    assert.equal(preview.requiresConfirmation,true);
    assert.equal((await w.VFSync.confirmRecovery('mock-user',preview.token)).ok,true);
    for(let i=0;i<100&&w.VFSync._initializing;i++)await Promise.resolve();
    assert.equal(w.VFSync._initializing,false);assert.equal(w.VFSync.enabled,true);
    same(Object.keys(S.getAllCards()).sort(),['w-legacy','w-local','w-remote']);
    assert.equal(S.getStudyMs(now),6000);assert.equal(S.getLogs().length,2);
    same(queued,['w-local']);
    same(routes,['browse']);assert.equal(saved.length,0);
    S.setSettings({wordDataset:'leap'});assert.equal((await w.VFSync.flush()).ok,true);
    assert.equal(saved.length,1);same(saved[0],{
      uid:'mock-user',expected:{version:0,settings:cloud.settings},value:S.getStoredSettings()
    });
    assert.equal(saved[0].value.wordDataset,'leap');
    assert.equal(w.VFSync.legacyStatus().fullPushCount,0);
    const activeData=copy(S.exportData().data);
    user=null;authListener(null);
    assert.equal(w.VFSync.enabled,false);assert.equal(Object.keys(S.getAllCards()).length,0);
    const logout=JSON.parse(a.memory.get('vocaforge:last_logout_backup'));
    same(logout.data,activeData);
    assert.equal(routes[routes.length-1],'home');
  });
  const deferred = () => {
    let resolve, reject;
    const promise = new Promise((a, b) => { resolve = a; reject = b; });
    return { promise, resolve, reject };
  };
  const settle = async () => { for (let i = 0; i < 60; i++) await Promise.resolve(); };
  function scenario(overrides = {}, memory, useRealOutbox = false, initialUid = null) {
    const h = make(memory);
    const w = h.window;
    let user = initialUid ? { uid: initialUid } : null;
    const listeners = [];
    const routes = [], saves = [];
    const auth = {
      current: () => user,
      onChange(fn) { listeners.push(fn); fn(user); },
      loadCloud: async () => ({ ok: true, data: null, settingsVersion: 0 }),
      saveSettings: async (uid, expected, settings) => {
        saves.push({ uid, expected, settings });
        return { ok: true, applied: true, version: expected.version + 1, settings };
      },
      ...overrides
    };
    w.VFAuth = auth;
    w.VF = { STATE: { route: 'browse' } };
    w.__go = route => routes.push(route);
    if (!useRealOutbox) {
      w.VFOutbox = {
        remote: {
          fetchCardStates: async () => ({ ok: true, cards: {} }),
          fetchReviewLogs: async () => ({ ok: true, logs: [] }),
          fetchDailyStats: async () => ({ ok: true, daily: {} })
        },
        mergedDaily: w.Store.mergeDailyRecord,
        recover: async (items, ack) => { ack(items.length); return { ok: true }; },
        clearStorageError() {},
        flush: async () => ({ ok: true })
      };
    } else {
      h.dispatch('vfauth-ready');
    }
    h.run('cloud-sync.js');
    return { ...h, store: w.Store, sync: w.VFSync, outbox: w.VFOutbox, auth, routes, saves,
      change(uid) {
        user = uid ? { uid } : null;
        for (const fn of listeners) fn(user);
      }
    };
  }
  const cloudResult = () => ({ ok: true, data: null, updatedAt: now, settingsVersion: 0 });
  const rowResult = id => ({ ok: true, cards: { [id]: card(now) } });

  await test('QV-04 logout during legacy pull discards late data, clock and rerender', async () => {
    const old = deferred();
    const h = scenario({ loadCloud: () => old.promise });
    h.change('A');
    await settle();
    assert.equal(h.sync._initializing, true);
    h.change(null);
    old.resolve({ ...cloudResult(), data: { cards: { old: card(now) } } });
    await settle();
    assert.equal(h.store.getCard('old'), null);
    assert.equal(h.store.getLastSeenServerTime(), 0);
    same(h.sync.snapshot(), { enabled: false, status: 'idle', lastSavedAt: null, lastError: null, settingsConflict: null });
    same(h.routes, ['home']);
  });

  await test('QV-04 direct switch during row pull fences subsequent requests and merges', async () => {
    const old = deferred();
    const h = scenario();
    const logPulls = [];
    h.outbox.remote.fetchCardStates = () => h.auth.current().uid === 'A' ? old.promise : Promise.resolve(rowResult('B-card'));
    h.outbox.remote.fetchReviewLogs = async () => {
      logPulls.push(h.auth.current().uid);
      return { ok: true, logs: [] };
    };
    h.change('A');
    await settle();
    h.store.setCard('A-local', card(now));
    h.change('B');
    await settle();
    old.resolve(rowResult('A-row'));
    await settle();
    same(Object.keys(h.store.getAllCards()), ['A-local']);
    same(logPulls, []);
    assert.equal(h.sync.lastError, 'local-data-belongs-to-another-account');
    h.change('A');
    await settle();
    same(Object.keys(h.store.getAllCards()).sort(), ['A-local', 'A-row']);
    h.change('B');
    await settle();
    same(Object.keys(h.store.getAllCards()), ['B-card']);
    same(logPulls, ['A', 'B']);
    assert.equal(h.sync.enabled, true);
  });

  await test('QV-04 same UID can relogin before obsolete rejection settles', async () => {
    const old = deferred(), next = deferred();
    let calls = 0;
    const h = scenario({ loadCloud: () => (++calls === 1 ? old : next).promise });
    h.change('A');
    await settle();
    h.change(null);
    h.change('A');
    h.change('A'); // token refresh/duplicate auth notification
    await settle();
    old.reject(new Error('obsolete network failure'));
    await settle();
    assert.equal(calls, 2);
    assert.equal(h.sync._initializing, true);
    assert.equal(h.sync.status, 'syncing');
    h.outbox.remote.fetchCardStates = async () => rowResult('new');
    next.resolve(cloudResult());
    await settle();
    assert.ok(h.store.getCard('new'));
    assert.equal(h.sync._initializing, false);
    assert.equal(h.sync.lastError, null);
  });

  await test('QV-04 online retry and overlapping auth notifications start one pull', async () => {
    const retry = deferred();
    let calls = 0;
    const h = scenario({ loadCloud: async () => ++calls === 1 ? { ok: false, error: 'network' } : retry.promise });
    h.change('A');
    await settle();
    assert.equal(h.sync.status, 'error');
    h.dispatch('online');
    h.dispatch('online');
    h.change('A');
    await settle();
    assert.equal(calls, 2);
    h.outbox.remote.fetchCardStates = async () => rowResult('recovered');
    retry.resolve(cloudResult());
    await settle();
    assert.ok(h.store.getCard('recovered'));
    assert.equal(h.sync.lastError, null);
  });

  await test('QV-04 old settings completion cannot affect B; queued A write is skipped', async () => {
    const inFlight = deferred(), started = deferred();
    let count = 0;
    const h = scenario({ saveSettings: () => { count++; started.resolve(); return inFlight.promise; } });
    h.change('A'); await settle();
    h.store.setSettings({ reviewPerDay: 150 });
    const first = h.sync.flush();
    const queued = h.sync.flush();
    await started.promise;
    h.change('B'); await settle();
    const before = h.sync.snapshot();
    inFlight.resolve({ ok: true, applied: true, version: 1, settings: { reviewPerDay: 150 } });
    assert.equal((await first).skipped, true);
    assert.equal((await queued).skipped, true);
    assert.equal(count, 1);
    same(h.sync.snapshot(), before);
    assert.equal(h.store.getLastSeenServerTime(), 0);
  });

  await test('QV-04 account scoped retries and ownerless queue quarantine', async () => {
    const h = scenario({}, undefined, true);
    const old = deferred(), started = deferred();
    const reads = [], writes = [];
    h.auth.client = { from() {
      const q = {
        filters: [], select() { return q; }, eq(key, value) { q.filters.push([key, value]); return q; },
        order() { return q; },
        range: async () => ({ data: [] }),
        maybeSingle() {
          reads.push(q.filters);
          if (reads.length === 1) { started.resolve(); return old.promise; }
          return Promise.resolve({ data: null });
        },
        insert: async row => { writes.push(row); return {}; }
      };
      return q;
    } };
    const legacy = JSON.stringify([{ id: 'card:old', kind: 'card', payload: { card_id: 'old' } }]);
    h.memory.set('vocaforge:outbox', legacy);
    h.outbox.withAccount('A', () => h.outbox.enqueueCards([{ cardId: 'owned', state: card(now) }]));
    h.change('A');
    await started.promise;
    const aPass = h.outbox.flush();
    h.change('B');
    h.dispatch('online'); h.fireTimers();
    await settle();
    old.resolve({ data: null });
    assert.equal((await aPass).reason, 'account-changed');
    same(writes, []);
    assert.equal(h.memory.get('vocaforge:outbox'), legacy);
    h.change('A'); await settle();
    same(writes.map(r => [r.user_id, r.card_id]), [['A', 'owned']]);
    assert.equal(h.outbox.pending().total, 0);
  });

  await test('QV-04 same-millisecond queue replacement survives completion', async () => {
    const h = scenario({}, undefined, true);
    const inFlight = deferred(), started = deferred();
    const sent = [];
    h.auth.client = { from() {
      const q = { select: () => q, eq: () => q, order: () => q, range: async () => ({ data: [] }),
        maybeSingle: async () => ({ data: null }),
        insert(row) {
          sent.push(row.reps);
          if (sent.length === 1) { started.resolve(); return inFlight.promise; }
          return Promise.resolve({});
        }
      };
      return q;
    } };
    h.change('A'); await settle();
    h.outbox.enqueueCards([{ cardId: 'card', state: card(now, 2) }]);
    const first = h.outbox.flush(); await started.promise;
    h.outbox.enqueueCards([{ cardId: 'card', state: card(now + 1, 3) }]);
    inFlight.resolve({});
    await first;
    assert.equal(h.outbox.pending().total, 1);
    await h.outbox.flush();
    same(sent, [2, 3]);
  });
  await test('QV-04 another tab switching accounts fences the stale tab before reload', async () => {
    const shared = new Map();
    const a = scenario({}, shared);
    a.change('A'); await settle();
    a.store.addLog(log('A-log', now));
    const old = scenario({}, shared, false, 'A');
    let reloads = 0;
    old.window.location = { reload() { reloads++; } };
    old.change('A'); await settle();
    assert.equal(old.store.getLogs()[0].card_id, 'A-log'); // prime the old tab's memory cache
    a.change('B'); await settle();
    a.store.addLog(log('B-log', now));
    assert.equal((await old.sync.flush()).skipped, true);
    old.dispatch('storage', { key: 'vocaforge:outbox:local-owner' });
    old.change('B');
    await settle();
    assert.equal(reloads, 1);
    assert.equal(old.sync.enabled, false);
    const reloaded = scenario({}, shared, false, 'B');
    reloaded.change('B'); await settle();
    same(reloaded.store.getLogs().map(item => item.card_id), ['B-log']);
    assert.equal(reloaded.sync.enabled, true);
  });

  await test('QV-04 explicitly confirms guest queue into the signed-in owner scope', async () => {
    const h = scenario({}, undefined, true);
    h.outbox.withAccount('A', () => h.outbox.enqueueCards([{ cardId: 'account', state: card(now) }]));
    h.outbox.enqueueCards([{ cardId: 'guest', state: card(now) }]);
    h.change('A'); await settle();
    assert.equal(h.sync.recoveryStatus().requiresConfirmation, true);
    assert.equal(h.memory.get('vocaforge:outbox:guest-owner'), undefined);
    assert.equal((await h.sync.confirmRecovery('A', h.sync.recoveryStatus().token)).ok, true);
    assert.equal(h.memory.get('vocaforge:outbox:guest-owner'), 'A');
    same(h.outbox.queueReport().items.map(item => item.payload.card_id), ['account', 'guest']);
    h.change('B'); await settle();
    assert.equal(h.outbox.pending().total, 0);
  });
  await test('QV-04 logout preflight retains settings edited during an unfinished initial pull', async () => {
    const delayed = deferred();
    const h = scenario({ loadCloud: () => delayed.promise });
    h.change('A'); await settle();
    assert.equal((await h.sync.flushBeforeLogout()).ok, true);
    h.store.setSettings({ reviewPerDay: 150 });
    assert.equal((await h.sync.flushBeforeLogout()).error, 'settings-not-synced');
    delayed.resolve({ ok: true, data: null, settingsVersion: 0 });
    await settle();
    assert.equal((await h.sync.flushBeforeLogout()).ok, true);
    assert.equal(h.saves.at(-1).settings.reviewPerDay, 150);
  });
  return tests;
}

const staticRoot = process.env.VF_TEST_STATIC_ROOT;
const make = memory => createHarness(win => {
  const context = vm.createContext(win);
  return file => vm.runInContext(readFileSync(staticRoot ? staticRoot + '/' + file : new URL('../public/static/'+file, import.meta.url),'utf8'),context);
}, memory);
const passed = await suite(make,assert);
for(const label of passed) console.log('PASS '+label);
console.log('Persistence and mocked sync: '+passed.length+' cases passed');
