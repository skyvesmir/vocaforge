/* クラウド同期マネージャ（非module IIFE）
 * - ログイン時に行単位データと旧バックアップを読み込み、学習記録を合体する。
 * - 設定の編集は、最後に確認したクラウドの版と設定内容を使って保存する。
 * window.VFSync 経由で状態を公開する。
 */
(function (global) {
  'use strict';

  const Store = global.Store;

  const VFSync = {
    enabled: false,     // クラウド同期が有効（ログイン済み＆初期同期完了）
    status: 'idle',     // 'idle' | 'syncing' | 'saved' | 'error'
    lastError: null,
    lastSavedAt: null,
    _listeners: [],
    _initializing: false,
    onChange(fn) {
      if (typeof fn === 'function') {
        this._listeners.push(fn);
        fn(this.snapshot());
      }
    },
    snapshot() {
      const recovery = this.status === 'saved' && this.recoveryStatus?.();
      const blocked = recovery && (recovery.pending || recovery.quarantined || recovery.requiresConfirmation ||
        recovery.quarantineUnreadable || recovery.error || recovery.settingsPending || recovery.recovering || recovery.checkPending);
      return { enabled: this.enabled, status: blocked ? 'pending' : this.status, lastSavedAt: this.lastSavedAt, lastError: this.lastError,
        settingsConflict: this.getSettingsConflict?.() || null };
    },
    _emit() {
      const s = this.snapshot();
      this._listeners.forEach(fn => { try { fn(s); } catch (e) {} });
    }
  };

  global.VFSync = VFSync;

  // VFAuth は module スクリプトで定義されるため cloud-sync.js より後に用意される。
  // 既に在ればすぐ、無ければ 'vfauth-ready' を待って初期化する。
  if (global.VFAuth) {
    setup(global.VFAuth);
  } else {
    global.addEventListener('vfauth-ready', function () {
      if (global.VFAuth) setup(global.VFAuth);
    }, { once: true });
  }

  // ===== ここから先は VFAuth 確定後に動く =====
  function setup(Auth) {

  let _settingsPushCount = 0;
  let _skipCount = 0;
  let _lastPayloadBytes = 0;
  const emptySettingsBase = Object.freeze({ version: 0, settings: null });

  // JSONB はオブジェクトのキー順を比較しない。
  function stableJSON(v) {
    if (v === null || typeof v !== 'object') return JSON.stringify(v);
    if (Array.isArray(v)) return '[' + v.map(stableJSON).join(',') + ']';
    return '{' + Object.keys(v).sort().map(k => JSON.stringify(k) + ':' + stableJSON(v[k])).join(',') + '}';
  }
  function equal(a, b) { return stableJSON(a) === stableJSON(b); }
  function isObject(value) { return !!value && typeof value === 'object' && !Array.isArray(value); }
  function versionValid(version) { return Number.isSafeInteger(version) && version >= 0; }
  function readSettings(result) {
    const settings = result.data?.settings;
    return { version: result.settingsVersion, settings: isObject(settings) ? settings : null };
  }
  function cleanSettings(remote, value = remote.settings || {}) {
    return { value, base: versionValid(remote.version) ? remote : null, edit: null, conflict: null };
  }
  function acceptSettingsRead(remote, started) {
    const current = Store.getSettingsSyncState();
    // 別タブで読み込み中に確定済みの版が変わったら、そのタブの結果を維持する。
    if (!equal(current.base, started.base) || !equal(current.conflict, started.conflict)) return;
    if (!versionValid(remote.version)) {
      if (!current.edit && !current.base && remote.settings) Store.setSettingsSyncState(cleanSettings(remote));
      return;
    }
    if (current.conflict) {
      if (equal(current.value, remote.settings)) Store.setSettingsSyncState(cleanSettings(remote));
      else if (!equal(current.conflict, remote)) Store.setSettingsSyncState({ ...current, conflict: remote });
      return;
    }
    if (current.edit) {
      if (equal(current.value, remote.settings)) Store.setSettingsSyncState(cleanSettings(remote));
      else if (equal(current.base || emptySettingsBase, remote)) {
        if (!current.base) Store.setSettingsSyncState({ ...current, base: remote });
      } else Store.setSettingsSyncState({ ...current, conflict: remote });
    } else if (!equal(current.base, remote)) {
      // 旧版のこの端末だけにある設定も、次に利用者が編集するまで維持する。
      const value = !current.base && equal(remote, emptySettingsBase) ? current.value : undefined;
      Store.setSettingsSyncState(cleanSettings(remote, value));
    }
  }
  function settingsConflict(state) {
    if (!state.conflict || !state.edit) return null;
    return { local: state.value, remote: state.conflict.settings,
      token: stableJSON([state.edit, state.conflict]) };
  }

  VFSync.legacyStatus = function () {
    return { legacyFullPush: false, fullPushCount: 0,
      settingsPushCount: _settingsPushCount, skippedCount: _skipCount,
      lastPayloadKind: _lastPayloadBytes ? 'settings' : null, lastPayloadBytes: _lastPayloadBytes };
  };

  // ---- 自動保存（デバウンス）----
  let saveTimer = null;
  let session = null;
  let heldOwner = null;
  const stale = Object.freeze({ ok: false, skipped: true });
  function ownsLocalData(uid) {
    const owner = localOwner();
    return owner !== undefined && owner === uid;
  }
  function isCurrent(scope) {
    return !!scope && session === scope && Auth.current()?.uid === scope.uid && ownsLocalData(scope.uid);
  }
  VFSync.ownsLocalData = ownsLocalData;

  // FileReader と確認ダイアログをまたぐ操作は、同一 UID の再ログインでも無効。
  let authGeneration = 0;
  const importScopes = new WeakMap();
  const generationKey = 'vocaforge:owner-generation';
  function importContext() {
    const uid = Auth.current()?.uid || null;
    if (!authResolved || reloading || heldOwner || !ownsLocalData(uid) ||
        (uid ? !isCurrent(session) : session)) return null;
    try { return { authGeneration, uid, generation: localStorage.getItem(generationKey) }; }
    catch (e) { return null; }
  }
  VFSync.captureImportScope = function () {
    const context = importContext();
    if (!context) return null;
    const token = {};
    importScopes.set(token, context);
    return token;
  };
  VFSync.isImportScopeCurrent = token => importScopes.has(token) && equal(importScopes.get(token), importContext());


  VFSync.getSettingsConflict = function () {
    return isCurrent(session) ? settingsConflict(Store.getSettingsSyncState()) : null;
  };

  function scheduleSave() {
    const scope = session;
    if (!isCurrent(scope) || !VFSync.enabled) return;
    clearTimeout(saveTimer);
    saveTimer = setTimeout(function () {
      if (!isCurrent(scope)) return;
      saveTimer = null;
      pushNow(scope);
    }, 1500);
  }

  // 同じアカウントへの送信と競合解決を直列に流し、別のログインの応答は適用しない。
  const pushChains = new Map();
  function queueSettings(scope, operation) {
    if (!isCurrent(scope) || !VFSync.enabled) return Promise.resolve(stale);
    const previous = pushChains.get(scope.uid) || Promise.resolve();
    const run = previous.then(async () => {
      if (!isCurrent(scope) || !VFSync.enabled) return stale;
      const perform = () => isCurrent(scope) && VFSync.enabled ? operation() : stale;
      const locks = global.navigator?.locks;
      try { return await (locks ? locks.request(Store.settingsSyncKey(), perform) : perform()); }
      catch (e) { return isCurrent(scope) ? settingsFailed(e?.message || String(e)) : stale; }
    });
    const tail = run.catch(() => {});
    pushChains.set(scope.uid, tail);
    tail.then(() => {
      if (pushChains.get(scope.uid) === tail) pushChains.delete(scope.uid);
    });
    return run;
  }
  function settingsFailed(error) {
    VFSync.status = 'error';
    VFSync.lastError = error;
    VFSync._emit();
    return { ok: false, error };
  }
  function settingsSaved() {
    VFSync.status = 'saved';
    VFSync.lastSavedAt = Date.now();
    VFSync.lastError = null;
    VFSync._emit();
    return { ok: true };
  }

  function pushNow(scope = session) {
    return queueSettings(scope, () => doPush(scope));
  }
  async function doPush(scope, resolutionToken) {
    const state = Store.getSettingsSyncState();
    if (resolutionToken !== undefined && resolutionToken !== settingsConflict(state)?.token) {
      return { ok: false, error: 'settings-conflict-changed' };
    }
    if (!state.edit) {
      _skipCount++;
      return { ok: true, skipped: 'settings-clean' };
    }
    if (state.conflict && resolutionToken === undefined) return settingsFailed('settings-conflict');
    if (!scope.settingsAvailable) return settingsFailed('settings-cas-unavailable');
    const expected = state.conflict || state.base;
    if (!expected) return settingsFailed('settings-base-unavailable');

    VFSync.status = 'syncing';
    VFSync._emit();
    if (!isCurrent(scope)) return stale;
    if (!equal(state, Store.getSettingsSyncState())) return { ok: false, error: 'settings-edit-changed' };
    _lastPayloadBytes = JSON.stringify(state.value).length;
    const res = await Auth.saveSettings(scope.uid, expected, state.value);
    if (!isCurrent(scope)) return stale;
    if (!res.ok) {
      if (res.error === 'settings-cas-unavailable') scope.settingsAvailable = false;
      return settingsFailed(res.error);
    }

    const remote = { version: res.version, settings: res.settings };
    if (!versionValid(remote.version) || (remote.settings !== null && !isObject(remote.settings))) {
      return settingsFailed('settings-invalid-response');
    }
    const latest = Store.getSettingsSyncState();
    // 別タブで先に保存・解決済みなら、その結果を書き換えない。
    const sameLineage = latest.edit && equal(latest.base, state.base) && equal(latest.conflict, state.conflict);
    if (res.applied === false && res.reason === 'conflict') {
      if (sameLineage) {
        // 前回の応答だけが失われた場合は、改めて読み取り、反映済みか確認する。
        if (equal(latest.value, remote.settings)) {
          const read = await Auth.loadCloud(scope.uid);
          if (!isCurrent(scope)) return stale;
          if (!equal(latest, Store.getSettingsSyncState())) return { ok: false, error: 'settings-edit-changed' };
          const verified = read.ok && readSettings(read);
          if (verified && versionValid(verified.version)) {
            if (equal(latest.value, verified.settings)) {
              Store.setSettingsSyncState(cleanSettings(verified));
              return settingsSaved();
            }
            Store.setSettingsSyncState({ ...latest, conflict: verified });
            return settingsFailed('settings-conflict');
          }
        }
        Store.setSettingsSyncState({ ...latest, conflict: remote });
        return settingsFailed('settings-conflict');
      }
      if (latest.conflict) return settingsFailed('settings-conflict');
      if (latest.edit) scheduleSave();
      return { ok: false, error: 'settings-conflict-changed' };
    }
    if (res.applied !== true || !equal(remote.settings, state.value) ||
        (remote.version !== expected.version + 1 &&
          !(remote.version === expected.version && equal(remote.settings, expected.settings)))) {
      return settingsFailed('settings-invalid-response');
    }

    _settingsPushCount++;
    if (sameLineage) {
      if (equal(latest.edit, state.edit)) Store.setSettingsSyncState(cleanSettings(remote));
      else if (resolutionToken === undefined) Store.setSettingsSyncState({ ...latest, base: remote });
      else Store.setSettingsSyncState({ ...latest, conflict: remote });
    }
    const after = Store.getSettingsSyncState();
    if (after.conflict) return settingsFailed('settings-conflict');
    if (after.edit) {
      scheduleSave();
      return { ok: true, pending: true };
    }
    return settingsSaved();
  }
  VFSync.flush = function () { return pushNow(); };

  VFSync.resolveSettingsConflict = function (choice, token) {
    const scope = session;
    if ((choice !== 'local' && choice !== 'cloud') || typeof token !== 'string') {
      return Promise.resolve({ ok: false, error: 'settings-invalid-resolution' });
    }
    return queueSettings(scope, async () => {
      if (choice === 'local') return doPush(scope, token);
      const state = Store.getSettingsSyncState();
      if (token !== settingsConflict(state)?.token) return { ok: false, error: 'settings-conflict-changed' };
      const res = await Auth.loadCloud(scope.uid);
      if (!isCurrent(scope)) return stale;
      const latest = Store.getSettingsSyncState();
      if (token !== settingsConflict(latest)?.token) return { ok: false, error: 'settings-conflict-changed' };
      if (!res.ok) return settingsFailed(res.error);
      const remote = readSettings(res);
      if (!versionValid(remote.version)) return settingsFailed('settings-cas-unavailable');
      scope.settingsAvailable = true;
      if (!equal(remote, state.conflict)) {
        Store.setSettingsSyncState({ ...latest, conflict: remote });
        return settingsFailed('settings-conflict-changed');
      }
      Store.setSettingsSyncState(cleanSettings(remote));
      const result = settingsSaved();
      rerenderIfSettingsChanged(state.value);
      return result;
    });
  };

  // ログアウト前の防御: 未同期分をクラウドへ確実に保存してから抜ける。
  // ログアウト後は Store.reset() でローカルが消えるため、ここでの保存失敗は
  // データ消失に直結する。失敗時は {ok:false} を返し、呼び出し側（app.js）が
  // ユーザーに確認する。
  VFSync.flushBeforeLogout = async function () {
    const scope = session;
    clearTimeout(saveTimer);
    saveTimer = null;
    if (!isCurrent(scope)) return { ok: true, skipped: true };
    if (scope.localEdit && !scope.initializing && !scope.needsRecovery && !scope.retry &&
        !verified(scope.uid)) {
      await initialSync(scope);
      if (!isCurrent(scope)) return { ok: false, error: 'account-changed' };
    }
    if (localHasData() && !verified(scope.uid)) {
      VFSync.requestRecovery();
      return { ok: false, error: 'recovery-not-complete' };
    }
    if ((localHasData() && !scope.recoveryVerified) || scope.retry || scope.needsRecovery || scope.recoveryError) {
      return { ok: false, error: 'recovery-not-complete' };
    }

    const outbox = global.VFOutbox;
    for (let i = 0; i < 3; i++) {
      const before = Store.getUpdatedAt ? Store.getUpdatedAt() : 0;
      if (outbox?.flush) {
        let sent;
        try { sent = await outbox.flush(); }
        catch (e) { return { ok: false, error: e?.message || String(e) }; }
        if (!isCurrent(scope)) return { ok: false, error: 'account-changed' };
        const report = outbox.pending?.();
        if (!sent?.ok || report?.error) return { ok: false, error: report?.error || sent?.error || sent?.reason };
        if (report?.total) return { ok: false, error: 'outbox-not-empty(' + report.total + ')' };
      }

      if (!VFSync.enabled) {
        if (Store.getSettingsSyncState().edit) {
          return { ok: false, error: 'settings-not-synced' };
        }
        return { ok: true, skipped: true };
      }
      const saved = await pushNow(scope);
      if (!isCurrent(scope)) return { ok: false, error: 'account-changed' };
      if (!saved.ok) return saved;
      const after = Store.getUpdatedAt ? Store.getUpdatedAt() : 0;
      const queue = outbox?.queueReport?.();
      if (after <= before && !Store.getSettingsSyncState().edit && !queue?.items.length && !queue?.error &&
          !scope.retry && !scope.needsRecovery) {
        if (localHasData() && !verified(scope.uid)) {
          VFSync.requestRecovery();
          return { ok: false, error: 'recovery-not-complete' };
        }
        if (!backupBeforeReset(scope.uid)) return { ok: false, error: 'backup-failed' };
        return saved;
      }
      clearTimeout(saveTimer);
      saveTimer = null;
    }
    // 3回試しても追いつかない（＝送信中も学習が続いている）→ 消してよいとは言えない
    return { ok: false, error: 'flush-not-settled' };
  };

  // ローカル書き込みを監視 → クラウドへ反映
  Store.onDirty(key => {
    if (!isCurrent(session)) return;
    if (key !== Store.K.settings) {
      session.localEdit = true;
      return;
    }
    if (VFSync.getSettingsConflict()) settingsFailed('settings-conflict');
    else { scheduleSave(); VFSync._emit(); }
  });

  // ページを閉じる/バックグラウンドに移る直前に、保留中の保存を確定させる
  // （デバウンス待ち中の未保存分が失われないように）
  function flushIfPending() {
    if (VFSync.enabled && saveTimer) {
      clearTimeout(saveTimer);
      saveTimer = null;
      pushNow();
    }
  }
  global.addEventListener('visibilitychange', function () {
    if (global.document && global.document.visibilityState === 'hidden') flushIfPending();
  });
  global.addEventListener('pagehide', flushIfPending);

  const LEGACY_QUEUE_KEY = 'vocaforge:outbox';
  const LEGACY_CLAIM_KEY = LEGACY_QUEUE_KEY + ':recovery-owner';
  let legacyCache;
  const recoveryConfirmations = new WeakMap();
  const storeKeys = ['cards', 'logs', 'daily', 'seen', 'reviewCount'];
  function ownerlessGuest() {
    return global.VFOutbox?.guestReport?.() || { items: [], unreadable: false };
  }
  function confirmationRecord(scope, legacy, guest, includeLocal) {
    return {
      scope, authGeneration, guestSettings: localStorage.getItem('vocaforge:settings-sync:guest'), raw: legacy.raw, claim: legacy.claim, guest: guest.items,
      local: includeLocal ? storeKeys.map(key => localStorage.getItem(Store.K[key])) : null
    };
  }

  function legacyQueue() {
    let raw;
    try {
      raw = localStorage.getItem(LEGACY_QUEUE_KEY);
      const claim = JSON.parse(localStorage.getItem(LEGACY_CLAIM_KEY));
      if (!raw) return { raw, items: [], claim: null };
      if (legacyCache?.raw !== raw) {
        const items = JSON.parse(raw);
        if (!Array.isArray(items) || items.some(item => !item?.id || !item.payload ||
          !['card', 'log', 'daily'].includes(item.kind))) throw new Error('invalid-legacy-outbox');
        legacyCache = { raw, items };
      }
      return { ...legacyCache, claim };
    } catch (e) {
      return { raw, items: [], unreadable: true };
    }
  }

  function localCounts() {
    try {
      Store.checkSources();
      const { cards, logs, daily } = Store.exportData().data;
      return { card: Object.keys(cards).length, log: logs.length, daily: Object.keys(daily).length };
    } catch (e) {
      return null;
    }
  }

  VFSync.recoveryStatus = function () {
    const user = Auth.current() || null;
    const scope = session;
    const legacy = legacyQueue();
    const guest = ownerlessGuest();
    const owned = isCurrent(scope);
    const localUnconfirmed = !!scope?.localUnconfirmed && localOwner() === null && Auth.current()?.uid === scope.uid;
    const requiresConfirmation = !!user && (localUnconfirmed ||
      (owned && (guest.items.length > 0 || (legacy.items.length > 0 && (!legacy.claim || scope.legacyChanged)))));
    const counts = localUnconfirmed ? localCounts() : null;
    let token = null;
    if (requiresConfirmation && !legacy.unreadable && !guest.unreadable && (!localUnconfirmed || counts)) {
      try {
        token = {};
        recoveryConfirmations.set(token, confirmationRecord(scope, legacy, guest, localUnconfirmed));
      } catch (e) {}
    }
    const queued = owned ? global.VFOutbox?.queueReport?.() : null;
    const pending = new Set(owned ? scope.remaining : null);
    for (const item of queued?.items || []) pending.add(item.id);
    return {
      settingsPending: owned && !!Store.getSettingsSyncState().edit,
      checkPending: owned && !!(scope.needsRecovery || scope.retry),
      user, token, pending: pending.size, quarantined: legacy.items.length + guest.items.length,
      recovering: !!(owned && (scope.initializing || scope.needsRecovery)),
      quarantineUnreadable: !!(legacy.unreadable || guest.unreadable || (localUnconfirmed && !counts)), requiresConfirmation,
      localCounts: counts || { card: 0, log: 0, daily: 0 },
      error: (owned && (scope.recoveryError || queued?.error)) || scope?.confirmationError || null
    };
  };
  VFSync.refreshRecovery = () => VFSync._emit();

  VFSync.recoveryExport = function () {
    const scope = session;
    if (!scope || Auth.current()?.uid !== scope.uid) return null;
    if (!isCurrent(scope) && !(scope.localUnconfirmed && localOwner() === null)) return null;
    const legacy = legacyQueue();
    let local = null, localRaw = null;
    try { Store.checkSources(); local = Store.exportData(); }
    catch (e) { localRaw = Object.fromEntries(storeKeys.map(key => [key, localStorage.getItem(Store.K[key])])); }
    return {
      local, localRaw,
      pendingAnswer: isCurrent(scope) ? localStorage.getItem(Store.pendingAnswerKey) : null,
      importBackup: isCurrent(scope) ? localStorage.getItem(Store.importBackupKey) : null,
      localDailyRaw: localStorage.getItem(Store.K.daily),
      pending: global.VFOutbox?.queueReport?.().items || [],
      guest: ownerlessGuest().items.map(entry => entry.item),
      legacyQueue: !legacy.claim || legacy.claim.uid === scope.uid ? legacy.raw : null
    };
  };

  async function digest(raw) {
    const bytes = new TextEncoder().encode(raw);
    const hash = await global.crypto.subtle.digest('SHA-256', bytes);
    return Array.from(new Uint8Array(hash), byte => byte.toString(16).padStart(2, '0')).join('');
  }

  VFSync.confirmRecovery = async function (uid, token) {
    const scope = session;
    const locks = global.navigator?.locks;
    const approved = recoveryConfirmations.get(token);
    if (!scope || approved?.scope !== scope || scope.uid !== uid || Auth.current()?.uid !== uid) return stale;
    recoveryConfirmations.delete(token);
    if (!locks) return { ok: false, error: 'recovery-lock-unavailable' };
    let accepted;
    try {
      accepted = await locks.request(LEGACY_CLAIM_KEY, async () => {
        const local = localOwner();
        if (session !== scope || Auth.current()?.uid !== uid ||
            !(local === uid || (local === null && scope.localUnconfirmed))) return false;
        const legacy = legacyQueue();
        const guest = ownerlessGuest();
        const matchesApproval = (oldQueue, guestQueue) => !oldQueue.unreadable && !guestQueue.unreadable &&
          equal({ ...approved, scope: null }, {
            ...confirmationRecord(scope, oldQueue, guestQueue, scope.localUnconfirmed), scope: null
          });
        if (!matchesApproval(legacy, guest)) return false;
        if (legacy.items.length && (!legacy.claim || legacy.claim.uid === uid)) {
          const hash = await digest(legacy.raw);
          if (session !== scope || Auth.current()?.uid !== uid || localOwner() !== local ||
              !matchesApproval(legacyQueue(), ownerlessGuest())) return false;
          localStorage.setItem(LEGACY_CLAIM_KEY, JSON.stringify({ uid, hash }));
        }
        if (local === null) changeOwner(uid);
        if (guest.items.length && !global.VFOutbox.claimGuestQueue(uid)) throw new Error('guest-queue-claim-failed');
        scope.settingsGuestError = Store.useSettingsAccount(uid);
        scope.localUnconfirmed = false;
        scope.legacyChanged = false;
        scope.confirmationError = null;
        scope.needsRecovery = true;
        return true;
      });
    } catch (e) {
      scope.confirmationError = e?.message || String(e);
      VFSync._emit();
      return { ok: false, error: scope.confirmationError };
    }
    if (!accepted || !isCurrent(scope)) return stale;
    if (!scope.initializing) initialSync(scope);
    VFSync._emit();
    return { ok: true };
  };

  function retryRecovery(scope) {
    if (!isCurrent(scope) || scope.retryTimer) return;
    scope.retryDelay = Math.min((scope.retryDelay || 1500) * 2, 60000);
    scope.retryTimer = setTimeout(() => {
      scope.retryTimer = null;
      if (isCurrent(scope)) initialSync(scope);
    }, scope.retryDelay);
  }
  VFSync.requestRecovery = function () {
    if (!isCurrent(session)) return;
    session.needsRecovery = true;
    VFSync._emit();
    retryRecovery(session);
  };

  function recoverableRows(remote, ...sources) {
    const cardRows = new Map(), logRows = new Map(), dailyRows = new Map();
    const logKey = x => JSON.stringify([String(x.card_id), Number(x.reviewed_at)]);
    const remoteLogs = new Set(remote.logs.map(logKey));
    for (const { cards = {}, logs = [], daily = {} } of sources) {
      for (const [cardId, state] of Object.entries(cards || {})) {
        const time = Store.cardTouchedAt(state);
        if (!state || (remote.cards[cardId] && Store.cardTouchedAt(remote.cards[cardId]) >= time)) continue;
        const prev = cardRows.get(cardId);
        if (!prev || prev.payload.updated_at_ms < time) {
          cardRows.set(cardId, { id: 'card:' + cardId, kind: 'card',
            payload: { ...state, card_id: cardId, updated_at_ms: time } });
        }
      }
      for (const log of logs || []) {
        if (!log?.card_id || !Number.isFinite(Number(log.reviewed_at)) || remoteLogs.has(logKey(log))) continue;
        const key = logKey(log);
        if (!logRows.has(key)) logRows.set(key, { id: 'log:' + log.card_id + '@' + log.reviewed_at,
          kind: 'log', payload: log });
      }
      for (const [day, stats] of Object.entries(daily || {})) {
        const prev = dailyRows.get(day);
        const merged = global.VFOutbox.mergedDaily(prev?.payload.stats || remote.daily[day], stats);
        dailyRows.set(day, { id: 'daily:' + day, kind: 'daily', payload: { day, stats: merged } });
      }
    }
    function comparison(stats) {
      return stableJSON({ ...stats, categories: [...stats.categories].sort() });
    }
    return [...cardRows.values(), ...dailyRows.values()].filter(row => {
      if (row.kind !== 'daily' || !Object.hasOwn(remote.daily, row.payload.day)) return true;
      const existing = global.VFOutbox.mergedDaily(remote.daily[row.payload.day], {});
      return comparison(existing) !== comparison(row.payload.stats);
    }).concat([...logRows.values()]);
  }

  // 取得待ちの間にもインポートや別タブで保存原本が変わり得る。
  function sourceSnapshot() {
    // 別タブが空の Store を初期化しただけの場合は同一内容。
    return storeKeys.map(key => localStorage.getItem(Store.K[key]) ??
      (key === 'logs' ? '[]' : key === 'reviewCount' ? '0' : '{}'));
  }
  function unchanged(snapshot) {
    return sourceSnapshot().every((raw, i) => raw === snapshot[i]);
  }
  function verified(uid) {
    try {
      Store.checkSources();
      return localStorage.getItem(Store.verifiedKey) === uid;
    } catch (e) { return false; }
  }

  async function recoverRows(scope, rows) {
    const OB = global.VFOutbox;
    if (!OB?.recover) return { ok: false, error: 'outbox-recovery-unavailable' };
    scope.needsRecovery = false;

    // 2万件の Store 上限に近い場合も、ローカルの未送信ログは合体より先に送る。
    const candidates = recoverableRows(rows, Store.exportData().data);
    scope.remaining = new Set(candidates.map(item => item.id));
    VFSync._emit();
    let from = 0;
    const sent = await OB.recover(candidates, count => {
      for (const row of candidates.slice(from, from + count)) scope.remaining.delete(row.id);
      from += count;
      VFSync._emit();
    }, () => isCurrent(scope));
    if (!isCurrent(scope) || !sent.ok) return sent;

    const legacy = legacyQueue();
    if (legacy.claim?.uid === scope.uid && legacy.items.length) {
      if (await digest(legacy.raw) !== legacy.claim.hash) {
        scope.legacyChanged = true;
      } else {
        const continues = () => isCurrent(scope) && localStorage.getItem(LEGACY_QUEUE_KEY) === legacy.raw;
        const sorted = legacy.items.slice().sort((a, b) => a.kind.localeCompare(b.kind));
        const ack = await OB.recover(sorted, () => {}, continues);
        if (!isCurrent(scope) || !ack.ok) return ack;
        if (!continues()) return { ok: false, error: 'legacy-queue-changed' };
        localStorage.removeItem(LEGACY_QUEUE_KEY);
        localStorage.removeItem(LEGACY_CLAIM_KEY);
      }
    }
    if (!scope.needsRecovery) OB.clearStorageError();
    return { ok: true };
  }

  // ---- ローカルにゲストデータが存在するか ----
  function localHasData() {
    try {
      Store.checkSources();
      const d = Store.exportData().data;
      return (d.cards && Object.keys(d.cards).length > 0) ||
             (Array.isArray(d.logs) && d.logs.length > 0) ||
             (d.daily && Object.keys(d.daily).length > 0) ||
             (d.seen && Object.keys(d.seen).length > 0) || d.reviewCount > 0;
    } catch (e) {
      return true;
    }
  }
  function cloudHasData(data) {
    if (!data) return false;
    return (data.cards && Object.keys(data.cards).length > 0) ||
           (Array.isArray(data.logs) && data.logs.length > 0) ||
           (data.daily && Object.keys(data.daily).length > 0) ||
           (data.seen && Object.keys(data.seen).length > 0);
  }

  // ---- ログイン時の初期同期 ----
  function initialSync(scope) {
    if (!isCurrent(scope) || scope.initializing) return;
    scope.initializing = true;
    scope.recoveryVerified = false;
    VFSync._initializing = true;
    // Supabase の認証通知内で通信を開始しない。
    return Promise.resolve().then(async () => {
      try {
        // 同じアカウントの前回セッションから既に送った書き込みは完了を待つ。
        const previous = pushChains.get(scope.uid);
        if (previous) await previous;
        if (isCurrent(scope)) await runInitialSync(scope);
      } catch (e) {
        if (!isCurrent(scope)) return;
        scope.retry = true;
        VFSync.status = 'error';
        VFSync.lastError = e?.message || String(e);
        console.error('[VFSync] initialSync failed:', e);
        VFSync._emit();
      } finally {
        if (isCurrent(scope)) {
          scope.initializing = false;
          VFSync._initializing = false;
          if (scope.retry || scope.needsRecovery) retryRecovery(scope);
          else scope.retryDelay = 0;
          VFSync._emit();
        }
      }
    });
  }

  // ---- ログイン時の読み込み: カード1枚ずつの「合体」----
  // これまでは「サーバーか手元か、新しい方を採用してもう一方を捨てる」形だった。
  // 丸ごと入れ替える処理はこの経路から完全に削除し、
  // カードID・ログ1件・日付ごとに新しい方を採用する形にした。
  // どちらかを捨てる場面が原理的に発生しないので、確認ダイアログも出さない。
  async function pullRows(scope) {
    const OB = global.VFOutbox;
    if (!OB || !OB.remote) return { ok: false, error: 'outbox-unavailable' };

    const cs = await OB.remote.fetchCardStates();
    if (!isCurrent(scope)) return stale;
    if (!cs.ok) return { ok: false, error: cs.error };
    const rl = await OB.remote.fetchReviewLogs();
    if (!isCurrent(scope)) return stale;
    if (!rl.ok) return { ok: false, error: rl.error };
    const ds = await OB.remote.fetchDailyStats();
    if (!isCurrent(scope)) return stale;
    if (!ds.ok) return { ok: false, error: ds.error };

    return { ok: true, cards: cs.cards, logs: rl.logs, daily: ds.daily };
  }

  // 旧領域だけのキーを発見したら専用移行を待つ。先に同じ日の新規行を作ると
  // 非上書きのバックフィルが旧日次の値を取り込めなくなる。
  function legacyCovered(cloud, rows) {
    if (!cloud) return true;
    const key = x => JSON.stringify([x?.card_id, x?.reviewed_at]);
    const logs = new Set(rows.logs.map(key));
    return Object.keys(cloud.cards || {}).every(id => Object.hasOwn(rows.cards, id))
      && Object.keys(cloud.daily || {}).every(day => Object.hasOwn(rows.daily, day))
      && (cloud.logs == null || (Array.isArray(cloud.logs) && cloud.logs.every(x => logs.has(key(x)))));
  }
  VFSync.canDrainRows = uid => isCurrent(session) && session.uid === uid && !!session.rowsChecked;

  function mergeRows(rows) {
    // 1) カード状態: カードID単位で updated_at_ms が新しい方を採用
    const cards = Store.mergeCardStatesByTime(rows.cards);
    // 2) 復習ログ: 手元に無いものだけ追加して時刻順に並べ直す（手元のログは消さない）
    const logs = Store.appendMissingLogs(rows.logs);
    // 3) 日次記録: 同じ日付は項目の型ごとに合体（絶対に足し算しない）
    const daily = Store.mergeDailyStatsRows(rows.daily);

    // dueTotal は「その日の期限カード総数」なので本来どの端末でも同じ値になるはず。
    // 食い違いは確定処理のバグの兆候なので、大きい方を採用した上で警告する。
    (daily.mismatches || []).forEach(function (m) {
      console.warn('[VFSync] dueTotal が食い違っています ' + m.day
        + ': 手元=' + m.local + ' サーバー=' + m.remote
        + ' → 大きい方を採用しました（確定処理のバグの可能性）');
    });

    return !!(cards.fromServer || cards.added || logs.added || daily.changed);
  }

  async function runInitialSync(scope) {
    VFSync.status = 'syncing'; VFSync._emit();
    if (!isCurrent(scope)) return;

    if (scope.settingsGuestError) scope.settingsGuestError = Store.useSettingsAccount(scope.uid);
    // 設定は学習データ全体の時刻とは独立して照合する。
    Store.checkSources();
    const settingsAtRead = Store.getSettingsSyncState();
    const res = await Auth.loadCloud(scope.uid);
    if (!isCurrent(scope)) return;
    if (!res.ok) {
      scope.retry = true;
      VFSync.status = 'error';
      VFSync.lastError = res.error;
      VFSync._emit();
      return;
    }

    // updated_at_ms は旧版が記録した内容の時刻。現在のサーバー時計として
    // 使用すると、それ以降のオフラインセッションを未来扱いで失う。

    const cloud = res.data;            // null もしくは {cards,logs,settings,daily,seen}
    const cloudUpdatedAt = res.updatedAt || 0;
    const hasCloud = cloudHasData(cloud);
    const hasLocal = localHasData();

    const settingsRemote = readSettings(res);
    let settingsStorageError = scope.settingsGuestError;
    try {
      acceptSettingsRead(settingsRemote, settingsAtRead);
      scope.settingsAvailable = versionValid(settingsRemote.version);
    } catch (e) {
      scope.settingsAvailable = false;
      settingsStorageError ||= e?.message || String(e);
    }

    // 読取に失敗した場合は差分を確定できないため、ローカルへの合体も待つ。
    const rows = await pullRows(scope);
    if (!isCurrent(scope)) return;
    if (rows.ok && !legacyCovered(cloud, rows)) {
      scope.retry = true;
      scope.rowsChecked = false;
      scope.recoveryError = '旧学習記録の移行待ちです。端末のデータを残したまま移行後に再試行してください。';
      VFSync.status = 'error';
      VFSync.lastError = scope.recoveryError;
      VFSync._emit();
      return;
    }
    scope.rowsChecked = false;
    Store.checkSources();
    const snapshot = sourceSnapshot();
    scope.rowsChecked = rows.ok;
    const recovery = rows.ok ? await recoverRows(scope, rows) : rows;
    if (!isCurrent(scope)) return;
    scope.retry = !recovery.ok;
    scope.recoveryError = recovery.ok ? null : recovery.error || recovery.reason || 'row-sync-failed';
    if (!recovery.ok) {
      VFSync.status = 'error';
      VFSync.lastError = scope.recoveryError;
      VFSync._emit();
      return;
    }

    // 照合中に箱へ入らなかった学習分は、Store 上限で消える前に改めて照合する。
    if (scope.needsRecovery || !unchanged(snapshot)) {
      scope.retry = true;
      return;
    }
    Store.checkSources();
    const rowsBrought = mergeRows(rows);
    // user_data のカード・ログ・日次は専用の DB 移行に委ねる。
    // 行単位テーブルを持たない既存メタデータだけをここで取り込む。
    if (hasCloud) {
      Store.mergeData({ seen: cloud.seen, reviewCount: cloud.reviewCount, updatedAt: cloudUpdatedAt },
        { includeSettings: false });
    }
    if (!isCurrent(scope)) return;
    localStorage.setItem(Store.verifiedKey, scope.uid);
    scope.localEdit = false;
    scope.recoveryVerified = true;
    VFSync.enabled = true;
    if (settingsStorageError) {
      settingsFailed(settingsStorageError);
    } else if (Store.getSettingsSyncState().edit) {
      await pushNow(scope);
      if (!isCurrent(scope)) return;
    } else if (hasCloud || hasLocal || settingsRemote.settings) {
      settingsSaved();
    } else {
      VFSync.status = 'idle';
      VFSync.lastError = null;
      VFSync._emit();
    }

    // 5) 箱に溜まっている分（手元が新しいカードを含む）を送り出す
    if (!isCurrent(scope)) return;
    if (global.VFOutbox && global.VFOutbox.flush) {
      try { await global.VFOutbox.flush(); } catch (e) {}
    }

    if (!isCurrent(scope)) return;
    if (hasCloud || rowsBrought) rerender();
    else rerenderIfSettingsChanged(settingsAtRead.value);
  }

  function rerenderIfSettingsChanged(previous) {
    const route = global.VF?.STATE?.route;
    if (route !== 'session' && route !== 'flash' && !equal(previous, Store.getStoredSettings())) rerender();
  }

  function rerender() {
    if (global.__go && global.VF && global.VF.STATE) {
      global.__go(global.VF.STATE.route || 'home');
    }
  }

  // 全件の書き込みと読戻しを確認してからのみ初期化する。
  const LOGOUT_BACKUP_KEY = 'vocaforge:last_logout_backup';
  function backupBeforeReset(uid = localOwner()) {
    try {
      if (!uid || !ownsLocalData(uid)) return false;
      Store.checkSources();
      const snapshot = sourceSnapshot();
      const raw = JSON.stringify({
        uid, savedAt: Date.now(), updatedAt: Store.getUpdatedAt(), logsTruncated: false,
        data: Store.exportData().data
      });
      localStorage.setItem(LOGOUT_BACKUP_KEY, raw);
      return localStorage.getItem(LOGOUT_BACKUP_KEY) === raw && unchanged(snapshot) && ownsLocalData(uid);
    } catch (e) {
      console.warn('[VFSync] logout backup failed:', e);
      return false;
    }
  }
  VFSync.backupBeforeReset = backupBeforeReset;

  // OAuth リダイレクト後の新しいページでも、既知の別アカウントの Store を引き継がない。
  const LOCAL_OWNER_KEY = 'vocaforge:outbox:local-owner';
  function localOwner() {
    try { return localStorage.getItem(LOCAL_OWNER_KEY); }
    catch (e) { return undefined; }
  }
  function changeOwner(uid) {
    localStorage.setItem(generationKey, global.crypto?.randomUUID?.() || Date.now() + '-' + Math.random());
    if (uid) localStorage.setItem(LOCAL_OWNER_KEY, uid);
    else localStorage.removeItem(LOCAL_OWNER_KEY);
  }
  function rememberLocalOwner(uid) {
    try {
      if (localOwner() !== uid) changeOwner(uid);
    } catch (e) {
      console.warn('[VFSync] local owner unavailable:', e);
    }
  }

  function stopSync() {
    clearTimeout(session?.retryTimer);
    session = null;
    clearTimeout(saveTimer);
    saveTimer = null;
    VFSync._initializing = false;
    VFSync.enabled = false;
    VFSync.status = 'idle';
    VFSync.lastSavedAt = null;
    VFSync.lastError = null;
  }

  // 別タブが Store の所有者を変更したら、旧タブの同期・学習画面・ログキャッシュを破棄。
  let reloading = false;
  let authResolved = false;
  function reloadIfOwnerChanged() {
    if (reloading) return true;
    const owner = localOwner();
    if (!authResolved || ownsLocalData(session?.uid || null) || (heldOwner && owner === heldOwner) ||
        (session?.localUnconfirmed && owner === null)) return false;
    stopSync();
    reloading = true;
    global.location?.reload();
    return true;
  }
  global.addEventListener('storage', event => {
    if ((event.key === LOCAL_OWNER_KEY || event.key === null) && reloadIfOwnerChanged()) return;
    if (event.key?.startsWith(LEGACY_QUEUE_KEY)) VFSync._emit();
    if (isCurrent(session) && event.key === Store.settingsSyncKey()) {
      const state = Store.getSettingsSyncState();
      if (state.conflict) settingsFailed('settings-conflict');
      else if (!state.edit && VFSync.enabled) settingsSaved();
      else {
        VFSync._emit();
        if (state.edit) scheduleSave();
      }
      let previous;
      try { previous = event.oldValue ? JSON.parse(event.oldValue).value : {}; }
      catch (e) { previous = {}; }
      rerenderIfSettingsChanged(previous);
    }
  });

  // 同じ UID への再ログインも別の同期セッション。旧セッションの結果は適用しない。
  Auth.onChange((user) => {
    authGeneration++;
    if (reloadIfOwnerChanged()) return;
    const uid = user?.uid || null;
    const previous = localOwner();
    if (uid === (session?.uid || null) && (uid === previous || session?.localUnconfirmed)) {
      authResolved = true;
      if (session && (session.retry || session.needsRecovery || !session.settingsAvailable || session.settingsGuestError)) initialSync(session);
      return;
    }
    authResolved = true;
    const safeToLeave = !!(session?.uid === previous && session.recoveryVerified &&
      !session.retry && !session.needsRecovery && !session.recoveryError);
    stopSync();
    heldOwner = null;

    if (previous && previous !== uid) {
      // 画面終了時の保存も含め、最後に共有原本を検査。失敗時は所有者も原本も残す。
      try {
        const route = global.VF?.STATE?.route;
        if (global.__go && (route === 'session' || route === 'flash')) {
          const leave = () => global.__go('home');
          if (global.VFOutbox?.withAccount) global.VFOutbox.withAccount(previous, leave);
          else leave();
        }
        if ((localHasData() && (!safeToLeave || !verified(previous))) ||
            !backupBeforeReset(previous) || (localHasData() && !verified(previous))) {
          throw new Error('store-not-protected');
        }
        Store.reset({ preserveAccountSettings: true });
      } catch (e) {
        heldOwner = previous;
        VFSync.status = 'error';
        VFSync.lastError = 'local-data-belongs-to-another-account';
        VFSync._emit();
        global.__VFApp?.showSyncHold?.();
        return;
      }
      if (global.__go) global.__go('home');
    }
    const guest = ownerlessGuest();
    const guestDraft = previous === null && Store.getSettingsSyncState().edit;
    const localUnconfirmed = !!uid && previous === null && (guestDraft || localHasData() || guest.items.length > 0 || guest.unreadable);
    if (!localUnconfirmed && previous !== undefined) rememberLocalOwner(uid);
    const settingsGuestError = ownsLocalData(uid) && Store.useSettingsAccount(uid);
    session = uid ? {
      uid, initializing: false, retry: false, settingsAvailable: false, localUnconfirmed, settingsGuestError
    } : null;
    if (!localUnconfirmed && !ownsLocalData(uid)) {
      VFSync.status = 'error';
      VFSync.lastError = 'local-owner-storage-failed';
    }
    VFSync._emit();
    if (session) initialSync(session);
  });

  global.addEventListener('online', () => {
    if (session && (session.retry || session.needsRecovery || !session.settingsAvailable || session.settingsGuestError)) initialSync(session);
    else if (VFSync.enabled && VFSync.status === 'error') pushNow();
  });

  } // end setup()
})(window);
