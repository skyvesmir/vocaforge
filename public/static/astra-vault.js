/* Local durability boundary. One origin-wide writer, with separate IndexedDB
 * namespaces for cloud and legacy accounts. No automatic legacy import. */
(function (g) {
  'use strict';
  const empty = () => ({ cards: {}, logs: [], daily: {}, settings: {}, settingsAt: 0, seen: {}, reviewCount: 0 });
  const prefix = 'vf-astra-' + (VF_CONFIG.TESTER ? 'tester' : 'study') + '-1';
  let db, record, authenticated, stopped = false, release, pending, insideBatch = false;
  let tail = Promise.resolve();
  let error = null;
  const clone = x => structuredClone(x);
  const assertOpen = () => {
    if (!record || stopped) throw new Error('学習データを現在開けません。');
  };

  function stop(text) {
    if (stopped) return;
    stopped = true;
    g.VFDialogs?.closeAll();
    document.getElementById('app').inert = true;
    if (g.VFUI?.stop) return g.VFUI.stop(text);
    const main = document.createElement('main');
    main.className = 'mx-auto max-w-lg p-8 leading-relaxed';
    main.setAttribute('role', 'alert');
    const message = document.createElement('p');
    message.textContent = text;
    const reload = document.createElement('button');
    reload.className = 'vf-btn-secondary w-full mt-5';
    reload.textContent = '再読み込み';
    reload.onclick = () => location.reload();
    main.append(message, reload);
    document.body.replaceChildren(main);
  }

  // Resolve at transaction completion, not at request success. A synchronous
  // exception on the second put must also abort the first (e.g. DataCloneError).
  function transaction(mode, fn, storeName = 'profiles') {
    return new Promise((resolve, reject) => {
      const tx = db.transaction(storeName, mode, { durability: 'strict' });
      let req;
      tx.oncomplete = () => resolve(req?.result);
      tx.onabort = () => reject(tx.error || new Error('保存を中断しました。'));
      try { req = fn(tx.objectStore(storeName)); }
      catch (e) { tx.abort(); reject(e); }
    });
  }
  function packet(row) {
    const result = { app: 'vocaforge', type: 'vocaforge-backup', version: 2,
      owner: row.owner, exportedAt: new Date().toISOString(), data: row.data };
    if (row.extra) result.reviewExtra = row.extra;
    VFSchema.readBackup(result, row.owner);
    return result;
  }
  function checked(row, owner) {
    const opId = id => typeof id === 'string' && /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(id);
    if (!row || (row.attempts !== undefined && (!Array.isArray(row.attempts) || !row.attempts.every(opId))) ||
        (row.clock !== undefined && (!Number.isSafeInteger(row.clock) || row.clock < 0)) ||
        row.format !== 1 || row.owner !== owner || typeof row.dirty !== 'boolean' ||
        !Number.isSafeInteger(row.revision) || row.revision < 0 ||
        !['merge', 'replace'].includes(row.mode) ||
        !opId(row.op)) throw new Error('保存形式が異なります。');
    packet(row);
    return row;
  }

  async function open(user, useCloud = false) {
    if (db || stopped) throw new Error('この画面では開き直せません。');
    if (!navigator.locks || !g.indexedDB || !g.crypto?.randomUUID || !g.VFSchema)
      throw new Error('端末保存に必要な機能を利用できません。ブラウザの設定を確認してください。');
    await new Promise((ok, fail) => {
      navigator.locks.request(prefix, { ifAvailable: true }, lock => {
        if (!lock) return fail(new Error('別のタブで学習中です。そのタブを閉じてから再読み込みしてください。'));
        return new Promise(done => { release = done; ok(); });
      }).catch(fail);
    });
    authenticated = Boolean(user);
    const owner = user?.uid ?? (VF_CONFIG.TESTER ? 'tester' : 'guest');
    if (user && (!user.uid || ['tester','guest'].includes(user.uid))) throw new Error('利用者を確認できません。');
    cloud = Boolean(useCloud && user);
    if (cloud && !uuid(owner)) throw new Error('利用者を確認できません。');
    db = await new Promise((ok, fail) => {
      const req = indexedDB.open(cloud ? prefix + '-cloud' : prefix, 1);
      req.onupgradeneeded = () => req.result.createObjectStore(cloud ? 'rows' : 'profiles');
      req.onsuccess = () => ok(req.result);
      req.onerror = () => fail(req.error);
      req.onblocked = () => fail(new Error('古い画面を閉じてください。'));
    });
    db.onversionchange = () => { db.close(); stop('データ形式の変更を検出しました。'); };
    record = { format: 1, owner, revision: 0, dirty: false, mode: 'merge',
      op: crypto.randomUUID(), data: empty() };
    if (cloud) {
      Object.assign(record, { epoch: 0, sequence: 0 });
      await openCloud(owner);
    } else {
      const saved = await transaction('readonly', store => store.get(owner));
      if (saved !== undefined) record = checked(saved, owner);
    }
    const leave = e => {
      // Synthetic study-timer notifications do not end the document's lifetime.
      if (!e.isTrusted) return;
      commit();
      stopped = true;
      // Do not release the writer while a transaction still owns the old state.
      tail.finally(() => { db.close(); release(); });
    };
    addEventListener('pagehide', leave);
    addEventListener('pageshow', e => { if (e.isTrusted && e.persisted) location.reload(); });
  }
  function persist(previous) {
    assertOpen();
    const image = clone(record);
    tail = tail.then(async () => {
      if (error) return;
      checked(image, image.owner);
      await transaction('readwrite', store => {
        if (previous) store.put(previous, 'undo:' + image.owner);
        return store.put(image, image.owner);
      });
      if (image.dirty && !stopped) g.VFSync?.schedule();
    }).catch(e => {
      error = e;
      stop('端末に保存できません。空き容量を確認してください。直前に確定した状態から再開できます。');
    });
  }

  function field(key) {
    const name = Object.keys(Store.K).find(k => Store.K[k] === key);
    if (!name) throw new Error('不明な保存項目です。');
    return name;
  }
  function read(key, fallback) {
    assertOpen();
    const name = field(key);
    if (name === 'lastSeenServerTime') return Math.max(record.clock || 0, record.data.lastSeenServerTime || 0);
    const value = name === 'reviewExtra' ? record.extra : record.data[name];
    if (value === undefined) return fallback;
    // Immutable log entries are copied only when the collection is edited.
    return name === 'logs' ? value : clone(value);
  }
  function commit() {
    if (cloud) return cloudCommit();
    if (!pending) return;
    pending = null;
    record.op = crypto.randomUUID();
    record.dirty = authenticated;
    persist();
  }
  function write(key, value, touch, changed = []) {
    assertOpen();
    const name = field(key);
    if (cloud) return cloudWrite(name, value, touch, changed);
    // Advancing the reference clock or local quota must not mutate the bytes
    // of an operation that might already be acknowledged by the server.
    if (name === 'settings' && !record.data.settingTimes) {
      const at = record.data.settingsAt ?? record.data.updatedAt ?? 0;
      record.data.settingTimes = Object.fromEntries(Object.keys(record.data.settings).map(k => [k, at]));
    }
    if (name === 'lastSeenServerTime' || name === 'reviewExtra') {
      if (name === 'lastSeenServerTime') record.clock = value;
      else record.extra = clone(value);
      if (!pending) persist();
      return;
    }
    if (name === 'logs') record.data.logs = value;
    else record.data[name] = JSON.parse(JSON.stringify(value)); // omit legacy undefined fields
    if (touch) record.data.updatedAt = Date.now();
    if (name === 'settings') {
      const times = { ...record.data.settingTimes };
      const at = Math.max(record.data.updatedAt, (record.data.settingsAt || 0) + 1);
      for (const k of changed) times[k] = at;
      record.data.settingsAt = at;
      record.data.settingTimes = times;
    }
    if (!pending) {
      pending = true;
      if (!insideBatch) queueMicrotask(commit);
    }
  }
  function batch(fn) {
    assertOpen();
    if (insideBatch || activeCloudBatch) throw new Error('処理が重なりました。');
    commit();
    if (cloud) {
      activeCloudBatch = true;
      try { fn(); cloudCommit(); }
      catch (e) { rollbackCloud(); throw e; }
      finally { activeCloudBatch = false; }
      return;
    }
    const original = record;
    record = { ...record, data: { ...record.data } };
    insideBatch = true;
    try { fn(); commit(); }
    catch (e) { pending = null; record = original; throw e; }
    finally { insideBatch = false; }
  }
  async function settled() {
    commit();
    let last;
    do { last = tail; await last; } while (last !== tail);
    if (error) throw error;
    assertOpen();
  }
  function snapshot() {
    assertOpen();
    commit();
    if (!cloud) return clone(record);
    return clone({ ...record, dirty: outbox.size > 0,
      mode: [...outbox.values()].some(entry => entry.op.kind === 'restore') ? 'replace' : 'merge' });
  }

  // The op is also a local compare-and-swap fence for slow replies and file reads.
  // Neither reconciliation nor a late acknowledgement may clear a newer edit.
  function reconcile(op, data, revision, dirty, mode = 'merge', undo = false, extra = record.extra) {
    assertOpen(); commit();
    if (cloud) return restoreCloud(op, data, revision, dirty, undo, extra);
    if (record.op !== op || revision < record.revision) throw new Error('処理中に学習記録が更新されました。');
    const next = checked({ ...record, data: clone(data), revision, dirty: authenticated && dirty,
      mode, extra: clone(extra), op: crypto.randomUUID() }, record.owner);
    // This witness survives later local edits even if the reply to replacement
    // was lost. lastReplaceOp remains in the server history after later merges.
    delete next.attempts;
    const before = record;
    record = next;
    persist(undo ? before : null);
  }
  async function witness(sent) {
    assertOpen(); commit();
    if (record.owner !== sent.owner || record.revision !== sent.revision || sent.op !== record.op)
      throw new Error('送信前に端末の状態が変わりました。');
    if (sent.mode !== 'replace' || record.attempts?.includes(sent.op)) return;
    // Retain every uncertain receipt until an ACK or an authoritative GET.
    record.attempts = [...(record.attempts || []), sent.op];
    persist();
    await settled();
  }
  function acknowledge(sent, revision) {
    assertOpen(); commit();
    if (record.owner !== sent.owner || record.revision !== sent.revision || revision !== sent.revision + 1)
      throw new Error('同期結果を確認できません。');
    record.revision = revision;
    record.dirty = record.op !== sent.op;
    record.mode = 'merge';
    delete record.attempts;
    persist();
  }
  async function checkpoint() {
    await settled();
    const { owner } = record;
    const old = cloud ? await cloudTransaction('readonly', store => store.get(rowKey('meta', 'undo')))
      : await transaction('readonly', store => store.get('undo:' + owner));
    if (!old) throw new Error('復元前の記録はありません。');
    return packet(checked(old, owner));
  }
  function nearLimit() {
    assertOpen();
    return new Blob([JSON.stringify(record.data)]).size >= 24 * 1024 * 1024;
  }
  // Cloud profiles use a separate database. Each commit writes only its
  // changed rows, outbox entries and metadata in one strict transaction.
  const cloudMaps = ['cards', 'daily', 'seen', 'dailyFixed'];
  const cloudValues = ['settings', 'settingsAt', 'settingTimes', 'reviewCount', 'updatedAt', 'lastSeenServerTime'];
  const patchFields = new Set([...cloudMaps, ...cloudValues, 'log', 'replace']);
  const uuid = value => typeof value === 'string' && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(value);
  const amount = value => Number.isSafeInteger(value) && value >= 0;
  const owns = (object, key) => Object.hasOwn(object, key);
  const clean = value => JSON.parse(JSON.stringify(value));
  const logOrder = (a, b) => a.reviewed_at - b.reviewed_at ||
    (a.eventId || '').localeCompare(b.eventId || '');
  const conflict = () => Object.assign(new Error('未確定の端末記録または別端末の更新があります。'), { status: 409 });
  let cloud = false, confirmed, outbox, journal, activeCloudBatch = false;

  const profileRange = (owner, section) => IDBKeyRange.bound([owner, section], [owner, section, []]);
  const rowKey = (section, name, id = '') => [record.owner, section, name, id];
  const cloudTransaction = (mode, fn) => transaction(mode, fn, 'rows');
  function cloudMeta() {
    const { owner, epoch, revision, op, clock, extra, sequence, offlineNonce } = record;
    return { owner, epoch, revision, op, clock, extra, sequence, offlineNonce };
  }
  // The localStorage hint alone cannot open an evicted database offline.
  async function bindDevice(nonce) {
    await settled();
    if (!cloud || !uuid(nonce)) throw new Error('端末を確認できません。');
    record.offlineNonce = nonce;
    const meta = cloudMeta();
    cloudQueue(s => s.put(meta,rowKey('meta','state')));
    await settled();
  }
  function deviceBinding() { assertOpen(); return record.offlineNonce; }
  function restoreFromRows(rows) {
    const data = empty();
    for (const { name, id, value } of rows) {
      if (name === 'logs') data.logs.push(value);
      else if (cloudMaps.includes(name)) {
        if (!data[name]) data[name] = {};
        Object.defineProperty(data[name], id, { value, enumerable: true, writable: true, configurable: true });
      } else if (cloudValues.includes(name)) data[name] = value;
      else throw new Error('保存形式が異なります。');
    }
    // Reconstructed app order is chronological, even with late offline events.
    data.logs.sort(logOrder);
    VFSchema.validate(data);
    return data;
  }
  async function openCloud(owner) {
    const [meta, live, base, queued] = await Promise.all([
      cloudTransaction('readonly', s => s.get(rowKey('meta', 'state'))),
      cloudTransaction('readonly', s => s.getAll(profileRange(owner, 'live'))),
      cloudTransaction('readonly', s => s.getAll(profileRange(owner, 'base'))),
      cloudTransaction('readonly', s => s.getAll(profileRange(owner, 'outbox')))
    ]);
    if (meta) {
      if (meta.owner !== owner || ![meta.epoch, meta.revision, meta.sequence].every(amount) || !uuid(meta.op))
        throw new Error('保存形式が異なります。');
      Object.assign(record, meta);
    } else if (live.length || base.length || queued.length) throw new Error('保存形式が異なります。');
    record.data = restoreFromRows(live);
    confirmed = restoreFromRows(base);
    outbox = new Map();
    for (const entry of queued) {
      if (!uuid(entry.op?.id) || typeof entry.sent !== 'boolean' ||
          !amount(entry.sequence) || entry.sequence >= record.sequence || outbox.has(entry.op.id) ||
          !Array.isArray(entry.writes))
        throw new Error('送信記録の形式が異なります。');
      outbox.set(entry.op.id, entry);
    }
  }
  function cloudQueue(fn, schedule = false) {
    tail = tail.then(async () => {
      if (error) return;
      await cloudTransaction('readwrite', fn);
      if (schedule && !stopped) g.VFSync?.schedule();
    }).catch(e => {
      error = e;
      stop('端末に保存できません。空き容量を確認してください。直前に確定した状態から再開できます。');
    });
    return tail;
  }
  function work() {
    if (!journal) {
      journal = { rows: new Map(), undo: [], ops: [] };
      if (!activeCloudBatch) queueMicrotask(() => {
        try { cloudCommit(); }
        catch (e) {
          error = e;
          stop('端末の変更を保存できません。再読み込みして確認してください。');
        }
      });
    }
    return journal;
  }
  function update(object, key, value) {
    const job = work();
    const exists = owns(object, key);
    const previous = object[key];
    job.undo.push(() => {
      if (exists) object[key] = previous;
      else delete object[key];
    });
    Object.defineProperty(object, key, { value, enumerable: true, writable: true, configurable: true });
  }
  function stage(name, id, value) {
    work().rows.set(JSON.stringify([name, id]), { name, id, value });
  }
  function storeRow(store, section, row) {
    store.put(row, rowKey(section, row.name, row.id));
  }
  function putSnapshot(store, section, data) {
    store.delete(profileRange(record.owner, section));
    for (const name of cloudMaps) {
      for (const [id, value] of Object.entries(data[name] || {})) storeRow(store, section, { name, id, value });
    }
    for (const name of cloudValues) {
      if (owns(data, name)) storeRow(store, section, { name, id: '', value: data[name] });
    }
    data.logs.forEach((value, id) => storeRow(store, section, { name: 'logs', id, value }));
  }
  function rollbackCloud() {
    if (!journal) return;
    for (const revert of journal.undo.reverse()) revert();
    journal = null;
  }
  function cloudCommit() {
    const job = journal;
    if (!job) return;
    // Validate bounded changes before allowing the answer and its command to
    // become visible to synchronization. Whole backups are checked separately.
    const changed = empty();
    for (const { name, id, value } of job.rows.values()) {
      if (name === 'logs') changed.logs.push(value);
      else if (cloudMaps.includes(name)) {
        if (!changed[name]) changed[name] = {};
        Object.defineProperty(changed[name], id, { value, enumerable: true });
      } else changed[name] = value;
    }
    if (owns(changed, 'settingTimes') && !job.rows.has(JSON.stringify(['settings', ''])))
      changed.settings = record.data.settings;
    changed.reviewCount = Math.max(changed.reviewCount, changed.logs.length);
    try { VFSchema.validate(changed); }
    catch (e) { rollbackCloud(); throw e; }
    journal = null;
    if (job.rows.size || job.ops.length) record.op = crypto.randomUUID();
    const writes = [...job.rows.values()].map(({ name, id }) => ({ name, id }));
    // A commit can contain several commands. The first carries the list of
    // optimistic rows so a later pull can replace even rows omitted by patches.
    const entries = job.ops.map((op, index) => ({
      op, sent: false, sequence: record.sequence++, writes: index ? [] : writes
    }));
    for (const entry of entries) outbox.set(entry.op.id, entry);
    const meta = cloudMeta();
    cloudQueue(store => {
      for (const row of job.rows.values()) storeRow(store, 'live', row);
      for (const entry of entries) store.put(entry, rowKey('outbox', entry.sequence));
      store.put(meta, rowKey('meta', 'state'));
    }, Boolean(entries.length));
  }
  function command(op) {
    assertOpen();
    const value = { ...op, id: op.id ?? crypto.randomUUID(), at: op.at ?? Date.now() };
    if (!cloud) return value.id;
    if (outbox.values().next().value?.op.kind === 'restore') throw conflict();
    if (!uuid(value.id) || !amount(value.at) || !['answer', 'settings', 'study', 'seen', 'baseline'].includes(value.kind) ||
        (value.kind === 'answer' && !activeCloudBatch) ||
        outbox.has(value.id) || journal?.ops.some(item => item.id === value.id))
      throw new Error('学習操作の形式が異なります。');
    work().ops.push(clean(value));
    return value.id;
  }
  function readRow(key, id) {
    assertOpen();
    const value = record.data[field(key)]?.[id];
    return value === undefined ? undefined : clone(value);
  }
  function writeRow(key, id, value, touch = true) {
    assertOpen();
    const name = field(key);
    if (!cloud || !cloudMaps.includes(name)) throw new Error('不明な保存項目です。');
    const safe = clean(value);
    if (!record.data[name]) update(record.data, name, {});
    update(record.data[name], id, safe);
    stage(name, id, safe);
    if (touch) cloudTouch();
  }
  function cloudTouch() {
    const value = Date.now();
    update(record.data, 'updatedAt', value);
    stage('updatedAt', '', value);
  }
  function appendLog(entry, id) {
    assertOpen();
    if (!cloud || !id || !journal?.ops.some(op => op.kind === 'answer' && op.id === id) ||
        journal.rows.has(JSON.stringify(['logs', id])))
      throw new Error('復習記録に対応する解答を確認できません。');
    const logs = record.data.logs;
    const value = clean({ ...entry, eventId: id });
    const length = logs.length;
    work().undo.push(() => { logs.length = length; });
    logs.push(value);
    stage('logs', id, value);
    const count = Math.max(record.data.reviewCount, length) + 1;
    update(record.data, 'reviewCount', count);
    stage('reviewCount', '', count);
    cloudTouch();
  }
  function cloudWrite(name, value, touch, keys) {
    if (name === 'lastSeenServerTime' || name === 'reviewExtra') {
      update(record, name === 'lastSeenServerTime' ? 'clock' : 'extra', clone(value));
      return;
    }
    if (name !== 'settings') throw new Error('同期できる操作に対応していません。');
    const previous = record.data.settings;
    const patch = Object.fromEntries(keys.map(key => [key, value[key]]));
    if (!keys.length) return;
    const prior = Object.fromEntries(keys.map(key => [key, owns(previous, key) ? previous[key] : null]));
    const at = Date.now();
    command({ kind: 'settings', at, patch, prior });
    const next = { ...previous, ...clean(patch) };
    const timestamp = Math.max(at, (record.data.settingsAt || 0) + 1);
    const times = { ...record.data.settingTimes, ...Object.fromEntries(keys.map(key => [key, timestamp])) };
    for (const [key, entry] of Object.entries({ settings: next, settingsAt: timestamp, settingTimes: times })) {
      update(record.data, key, entry);
      stage(key, '', entry);
    }
    if (touch) cloudTouch();
  }
  async function cloudState() {
    await settled();
    if (!cloud) throw new Error('クラウド同期を利用できません。');
    const { owner, epoch, revision, op } = record;
    const ops = [...outbox.values()].filter(entry => !entry.sent).map(entry => clone(entry.op));
    return { owner, epoch, revision, op, ops, pending: outbox.size, dirty: outbox.size > 0,
      restoring: outbox.values().next().value?.op.kind === 'restore' };
  }
  async function markSent(ids) {
    await settled();
    if (!cloud || !Array.isArray(ids) || !ids.every(uuid)) throw new Error('同期結果を確認できません。');
    const entries = ids.map(id => outbox.get(id)).filter(entry => entry && !entry.sent);
    if (!entries.length) return;
    const sent = entries.map(entry => ({ ...entry, sent: true }));
    for (const entry of sent) outbox.set(entry.op.id, entry);
    cloudQueue(store => {
      for (const entry of sent) store.put(entry, rowKey('outbox', entry.sequence));
    });
    await settled();
  }
  function copyForPull(data) {
    return { ...data, cards: { ...data.cards }, daily: { ...data.daily }, seen: { ...data.seen },
      logs: data.logs.slice(), ...(data.dailyFixed && { dailyFixed: { ...data.dailyFixed } }) };
  }
  function patchData(data, patch, rows, logIds, changeId) {
    if (!patch || typeof patch !== 'object' || Array.isArray(patch) ||
        Object.keys(patch).some(key => !patchFields.has(key))) throw conflict();
    const sample = empty();
    for (const [name, value] of Object.entries(patch)) {
      if (name === 'log') { sample.logs = [value]; continue; }
      if (name !== 'replace') sample[name] = value;
    }
    if (patch.settingTimes && !owns(patch, 'settings')) sample.settings = data.settings;
    if (!owns(patch, 'reviewCount')) sample.reviewCount = sample.logs.length;
    VFSchema.validate(sample);
    if (patch.log && (patch.log.eventId !== changeId || logIds.has(changeId))) throw conflict();
    const keep = (name, id, value) => rows.set(JSON.stringify([name, id]), { name, id, value });
    for (const [name, value] of Object.entries(patch)) {
      if (name === 'log') {
        data.logs.push(value);
        logIds.add(changeId);
        keep('logs', changeId, value);
      } else if (cloudMaps.includes(name)) {
        if (!data[name]) data[name] = {};
        for (const [id, fieldValue] of Object.entries(value)) {
          Object.defineProperty(data[name], id, { value: fieldValue, enumerable: true, writable: true, configurable: true });
          keep(name, id, fieldValue);
        }
      } else {
        data[name] = value;
        keep(name, '', value);
      }
    }
    if (data.reviewCount < data.logs.length) throw conflict();
  }
  async function applyCloud({ epoch, revision, changes }, expectedOp, discard = false) {
    await settled();
    if (!cloud || !amount(epoch) || !amount(revision) || !Array.isArray(changes) ||
        epoch < record.epoch || revision !== record.revision + changes.length || record.op !== expectedOp)
      throw conflict();
    const included = new Set();
    let replacements = 0;
    for (const [index, change] of changes.entries()) {
      if (!change || !uuid(change.id) || included.has(change.id) ||
          change.revision !== record.revision + index + 1 || !change.patch) throw conflict();
      included.add(change.id);
      if (owns(change.patch, 'replace')) replacements++;
    }
    if (epoch !== record.epoch + replacements) throw conflict();
    const omitted = [...outbox.values()].filter(entry => !included.has(entry.op.id));
    if (omitted.length && !discard) throw conflict();
    if (!changes.length && !omitted.length) return;

    const rows = new Map();
    let data = copyForPull(confirmed);
    const ids = rows => new Set(rows.map(log => log.eventId).filter(Boolean));
    let logIds = ids(data.logs);
    for (const { id, patch } of changes) {
      if (owns(patch, 'replace')) {
        if (Object.keys(patch).length !== 1) throw conflict();
        data = clone(VFSchema.validate(patch.replace));
        logIds = ids(data.logs);
        rows.clear();
      } else patchData(data, patch, rows, logIds, id);
    }
    data.logs.sort(logOrder);
    const undo = omitted.length ? { ...snapshot(), outbox: omitted } : null;
    const entries = [...outbox.values()];
    const live = copyForPull(data);
    const recheck = [];
    if (!replacements && !omitted.length) {
      for (const entry of entries) {
        for (const row of entry.writes) {
          const key = JSON.stringify([row.name, row.id]);
          if (!rows.has(key)) {
            const value = row.name === 'logs' ? undefined :
              cloudMaps.includes(row.name) ? data[row.name]?.[row.id] : data[row.name];
            recheck.push({ ...row, value });
          }
        }
      }
    }
    confirmed = data;
    record = { ...record, data: live, epoch, revision, op: crypto.randomUUID() };
    outbox.clear();
    const meta = cloudMeta();
    cloudQueue(store => {
      if (undo) store.put(undo, rowKey('meta', 'undo'));
      if (replacements) putSnapshot(store, 'base', data);
      if (replacements || omitted.length) putSnapshot(store, 'live', data);
      for (const row of rows.values()) {
        if (!replacements) storeRow(store, 'base', row);
        if (!replacements && !omitted.length) storeRow(store, 'live', row);
      }
      for (const row of recheck) {
        if (row.value === undefined) store.delete(rowKey('live', row.name, row.id));
        else storeRow(store, 'live', row);
      }
      for (const { sequence } of entries) store.delete(rowKey('outbox', sequence));
      store.put(meta, rowKey('meta', 'state'));
    });
    await settled();
  }
  function restoreCloud(op, data, revision, dirty, undo, extra) {
    if (!undo || !dirty || op !== record.op || revision !== record.revision || outbox.size) throw conflict();
    const before = snapshot();
    const next = Store.canonicalCloudBackup(data);
    packet({ ...record, data: next, extra });
    const entry = { op: { id: crypto.randomUUID(), kind: 'restore', at: Date.now(), base: revision, data: next },
      sent: false, sequence: record.sequence++, writes: [] };
    outbox.set(entry.op.id, entry);
    record = { ...record, data: copyForPull(next), extra: clone(extra), op: crypto.randomUUID() };
    const meta = cloudMeta();
    cloudQueue(store => {
      store.put(before, rowKey('meta', 'undo'));
      putSnapshot(store, 'live', next);
      store.put(entry, rowKey('outbox', entry.sequence));
      store.put(meta, rowKey('meta', 'state'));
    }, true);
  }

  g.VFVault = Object.freeze({ open, stop, read, write, batch, settled, snapshot, reconcile,
    acknowledge, witness, checkpoint, nearLimit, backup: () => packet(snapshot()), empty,
    bindDevice, deviceBinding, command, readRow, writeRow, appendLog, cloudState, markSent, applyCloud, get cloud() { return cloud; } });
})(window);
