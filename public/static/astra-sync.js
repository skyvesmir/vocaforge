/* Protocol 2 uses the shared learning API. Protocol 1 is the isolated migration fixture. The gateway gets its user from an HttpOnly session.
 * A saved browser identity never authenticates a request, even after restart. */
(function (g) {
  'use strict';
  const vault = VFVault;
  let user = null, enabled = false, fixture = false, active, timer, paused = true;
  const hooks = new Set();
  let cloud = null, offline = false;
  const pending = async () => cloud ? (await vault.cloudState()).ops.length > 0 : vault.snapshot().dirty;
  const auth = {
    current: () => user,
    get cloudAvailable() { return enabled; },
    get fixture() { return fixture; },
    get shared() { return Boolean(cloud); },
    get offline() { return offline; },
    get trustedDevice() { return !!cloud && VFCloud.paired(vault,user.uid); },
    async trustDevice(enable) {
      if (!enable) return VFCloud.forget();
      await verify();
      if (!cloud || !user || sync.conflict) throw new Error();
      if (sync.status !== 'saved') throw new Error();
      await VFCloud.remember(user.uid,vault);
    },
    async login(uid) {
      await vault.settled();
      if (!enabled || user) throw new Error();
      VFCloud.forget();
      if (fixture) {
        await request('fixture', 'POST', { uid });
        location.reload();
      } else location.assign('/astra/login');
    },
    async logout() {
      if (!user || !(await flush()).ok || await pending()) throw new Error();
      paused = true;
      VFCloud.forget();
      try { await request('logout', 'POST', { owner: user.uid }); }
      catch { paused = false; throw new Error(); }
      vault.stop('ログアウトしました。');
      location.reload();
    }
  };
  async function request(path, method = 'GET', body) {
    const response = await fetch('/astra/' + path, {
      method, credentials: 'same-origin', redirect: 'error', mode: 'same-origin', cache: 'no-store',
      headers: body ? { 'Content-Type': 'application/json', 'X-VF': '1' } : {},
      body: body && JSON.stringify(body), signal: AbortSignal.timeout(path === 'session' ? 8000 : 30000)
    });
    if (!response.ok) {
      if (response.status === 401 || response.status === 403) {
        VFCloud.forget();
        paused = true;
        vault.stop('アカウントを確認できません。未送信の記録は元の利用者の端末領域に残っています。');
      }
      throw Object.assign(new Error('通信を完了できません。'), { status: response.status });
    }
    return response.status === 204 ? {} : response.json();
  }
  function status(value, message = '') {
    sync.status = value;
    sync.lastError = message;
    if (value === 'saved') sync.lastSavedAt = Date.now();
    for (const cb of hooks) cb();
  }
  async function session() {
    const info = await request('session');
    if (typeof info.enabled !== 'boolean' || typeof info.fixture !== 'boolean' ||
        (info.user !== null && (!info.enabled || !(info.protocol === 2 ? VFCloud.ownerId(info.user?.uid) : /^(alice|bob|google:[0-9]+)$/.test(info.user?.uid)))))
      throw new Error('ログイン状態を確認できません。');
    if (VFCloud.remembered() !== info.user?.uid) VFCloud.forget();
    return info;
  }
  async function verify() {
    if (VF_CONFIG.TESTER || !enabled) return;
    const current = await session();
    if (cloud && current.protocol !== 2 || (current.user?.uid ?? null) !== (user?.uid ?? null)) {
      paused = true;
      vault.stop('アカウントが切り替わりました。再読み込みしてください。');
      throw new Error('利用者が異なります。');
    }
    // A provider can be unlinked without a change to the Supabase UUID.
    // A file import must consult the binding returned by this request.
    if (cloud) user = current.user;
    offline = false;
    return current.user;
  }
  async function pull(resolveConflict = false) {
    if (cloud) return cloud.pull(resolveConflict);
    const local = vault.snapshot();
    const response = await request('snapshot?owner=' + encodeURIComponent(local.owner));
    const { owner, data, revision, lastOp, serverTime, lastReplace, lastReplaceOp } = response;
    if (owner !== local.owner || !Number.isSafeInteger(revision) || revision < local.revision ||
        !Number.isSafeInteger(lastReplace) || lastReplace < 0 || lastReplace > revision ||
        (lastReplace > 0 && typeof lastReplaceOp !== 'string') ||
        (revision === 0) !== (data === null) || !Number.isSafeInteger(serverTime)) throw new Error('同期元の世代が不正です。');
    if (data) VFSchema.validate(data);
    if (revision > local.revision) {
      // A lost response has a durable server witness. A stale replacement
      // must never be silently rebased over another device's successful work.
      const replay = lastOp === local.op;
      const ownReplace = local.mode === 'replace' && local.attempts?.includes(lastReplaceOp);
      const crossed = local.mode === 'replace' || lastReplace > local.revision;
      const dirty = !resolveConflict && local.dirty && !replay;
      if (dirty && crossed && !ownReplace) {
        sync.conflict = true;
        throw new Error('別端末との置換競合');
      }
      let next;
      try { next = dirty ? VFSchema.merge(local.data, data, Store.mergeDailyRecord) : data; }
      catch (e) { sync.conflict = true; throw e; }
      vault.reconcile(local.op, next, revision, dirty, 'merge', resolveConflict);
      await vault.settled();
    }
    return serverTime;
  }
  async function send() {
    if (cloud) {
      if (offline) await verify();
      return cloud.send();
    }
    await vault.settled();
    const row = vault.snapshot();
    if (!row.dirty) return;
    if (sync.conflict) throw new Error('先に置換の競合を解決してください。');
    const { owner, revision: base, op, data, mode } = row;
    VFSchema.validate(data);
    await vault.witness(row);
    const result = await request('snapshot', 'PUT', { owner, base, op, data, mode });
    if (result.owner !== owner || result.op !== op) throw new Error('同期対象を確認できません。');
    vault.acknowledge(row, result.revision);
    await vault.settled();
  }
  // Rebase only at boot. An asynchronous pull must not replace the card
  // being answered or FSRS weights in the middle of a study session.
  async function init() {
    if (!VF_CONFIG.TESTER) {
      let info;
      try { info = await session(); }
      catch (e) {
        if (!(e instanceof TypeError || e.name === 'TimeoutError') || navigator.onLine) throw e;
        info = await VFCloud.offlineSession();
      }
      offline = !!info.offline;
      if (info.protocol === 2 && info.user) cloud = VFCloud.connect(vault,request);
      ({ user, enabled, fixture } = info);
    }
    await vault.open(user,!!cloud);
    if (!user) return;
    if (offline && !VFCloud.paired(vault,user.uid))
      throw new Error('保存済みの本人用データを確認できません。オンラインで再度同期してください。');
    let time;
    if (cloud) {
      if (!offline) {
        try {
          await send();
          time = await pull();
          status('saved');
        } catch (e) {
          if (e.status === 401 || e.status === 403) throw e;
          if ([400,409,413,422].includes(e.status)) sync.conflict = true;
          status('error', sync.conflict ? '端末に保留しました。設定から控えを保存して競合を確認してください。' :
            '同期が中断されました。記録は端末に残っています。');
          const state = await vault.cloudState();
          if (!state.revision && !state.pending) throw new Error('初回の同期を完了できません。接続を確認してください。');
        }
      } else status('offline');
    } else for (let attempt = 0; attempt < 3; attempt++) {
      try {
        time = await pull();
        await send();
        status('saved');
        break;
      } catch (e) {
        if (e.status === 409 && attempt < 2) continue;
        if (e.status === 401 || e.status === 403) throw e;
        status('error', '端末に保留中です。バックアップを保存してから再読み込みしてください。');
        // A failed first fetch may conceal an existing remote history. Never
        // create a new empty profile for that user and start uploading it.
        if (!vault.snapshot().revision && !vault.snapshot().dirty) throw new Error('最初の同期に失敗しました。接続を確認してください。');
        break;
      }
    }
    if (cloud && (await vault.cloudState()).restoring) {
      if (sync.conflict && await g.__VFApp.dialog('他端末の変更と復元が競合しました。復元しようとしたデータを端末に退避し、同期先の記録を開きますか？',
        { title: '復元の競合', action: '同期先を開く', danger: true })) {
        await verify();
        await pull(true);
        location.reload();
      }
      throw new Error('復元結果を確認するため、オンラインで再読み込みしてください。');
    }
    paused = Boolean(sync.conflict);
    if (time) Store.setLastSeenServerTime(time);
    addEventListener('online', () => {
      if (cloud) verify().then(schedule).catch(() => status('error','アカウントの再確認が必要です。'));
      else schedule();
    });
    if (cloud) addEventListener('offline', () => { offline = true; status('offline'); });
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) schedule();
      else verify().catch(() => status('error', '接続を確認してください。'));
    });
  }
  function schedule() {
    if (paused || !user) return;
    clearTimeout(timer);
    if (cloud && !navigator.onLine) { offline = true; status('offline'); return; }
    timer = setTimeout(flush, cloud ? 4500 : 1400);
  }
  function flush() {
    if (active) return active;
    if (!user || paused) return Promise.resolve({ ok: !user });
    clearTimeout(timer);
    active = (async () => {
      status('syncing');
      try {
        await send();
        if (await pending()) { schedule(); return { ok: false }; }
        status('saved');
        return { ok: true };
      } catch (e) {
        if (cloud && [400,409,413,422].includes(e.status)) {
          sync.conflict = true;
          paused = true;
          status('error','確定できない変更があります。端末の控えを保存してから再読み込みしてください。');
          return {ok:false};
        }
        status('error', e.status === 413 ? '同期上限の32 MiBを超えました。端末のバックアップを保存してください。' : e.status === 409 ? '別の端末に更新があります。再読み込みで照合します。' :
          '端末に保留中です。接続を確認し、再試行してください。');
        return { ok: false };
      } finally { active = null; }
    })();
    return active;
  }
  async function useServer() {
    if (!sync.conflict || !user) return;
    await verify();
    await vault.settled();
    await pull(true);
    location.reload();
  }
  async function prepareRecovery() {
    if (!cloud) return;
    if (!(await flush()).ok || await pending()) throw new Error('未送信分を先に同期してください。');
    await pull();
    await vault.settled();
  }
  const sync = { prepareRecovery, init, schedule, flush, verify, useServer, status: 'idle', onChange: cb => hooks.add(cb) };
  g.VFSync = sync;
  g.VFAuth = auth;
})(window);
