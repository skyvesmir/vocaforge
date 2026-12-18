/* Local durability boundary. One origin-wide writer, one atomic IndexedDB record per
 * identity. No lookup of legacy keys on startup, no write-through to localStorage. */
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
    document.getElementById('app').inert = true;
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
  function transaction(mode, fn) {
    return new Promise((resolve, reject) => {
      const tx = db.transaction('profiles', mode, { durability: 'strict' });
      let req;
      tx.oncomplete = () => resolve(req?.result);
      tx.onabort = () => reject(tx.error || new Error('保存を中断しました。'));
      try { req = fn(tx.objectStore('profiles')); }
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

  async function open(user) {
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
    db = await new Promise((ok, fail) => {
      const req = indexedDB.open(prefix, 1);
      req.onupgradeneeded = () => req.result.createObjectStore('profiles');
      req.onsuccess = () => ok(req.result);
      req.onerror = () => fail(req.error);
      req.onblocked = () => fail(new Error('古い画面を閉じてください。'));
    });
    db.onversionchange = () => { db.close(); stop('データ形式の変更を検出しました。'); };
    const saved = await transaction('readonly', store => store.get(owner));
    record = saved === undefined ? { format: 1, owner, revision: 0, dirty: false,
      mode: 'merge', op: crypto.randomUUID(), data: empty() } : checked(saved, owner);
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
    if (!pending) return;
    pending = null;
    record.op = crypto.randomUUID();
    record.dirty = authenticated;
    persist();
  }
  function write(key, value, touch, changed = []) {
    assertOpen();
    const name = field(key);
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
    if (insideBatch) throw new Error('処理が重なりました。');
    commit();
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
  function snapshot() { assertOpen(); commit(); return clone(record); }

  // The op is also a local compare-and-swap fence for slow replies and file reads.
  // Neither reconciliation nor a late acknowledgement may clear a newer edit.
  function reconcile(op, data, revision, dirty, mode = 'merge', undo = false, extra = record.extra) {
    assertOpen(); commit();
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
    const { owner } = snapshot();
    const old = await transaction('readonly', store => store.get('undo:' + owner));
    if (!old) throw new Error('復元前の記録はありません。');
    return packet(checked(old, owner));
  }
  function nearLimit() {
    assertOpen();
    return new Blob([JSON.stringify(record.data)]).size >= 24 * 1024 * 1024;
  }
  g.VFVault = Object.freeze({ open, stop, read, write, batch, settled, snapshot, reconcile,
    acknowledge, witness, checkpoint, nearLimit, backup: () => packet(snapshot()), empty });
})(window);
