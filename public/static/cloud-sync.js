/* クラウド同期マネージャ（非module IIFE）
 * - ログイン検知 → クラウド読み込み
 *   - クラウドが空: ローカル（ゲスト）データをそのままアップロードして引き継ぎ
 *   - ローカルが空: クラウドを取り込む
 *   - 両方にデータあり: Store.mergeData() で合体してから push（全置換はしない）
 *   - 時刻が完全に一致（＝何も変わっていない）: 何もしない
 * - 以降、ローカル更新（Store.onDirty）をデバウンスしてクラウドへ自動保存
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
      return { enabled: this.enabled, status: this.status, lastSavedAt: this.lastSavedAt, lastError: this.lastError };
    },
    _emit() {
      const s = this.snapshot();
      this._listeners.forEach(fn => { try { fn(s); } catch (e) {} });
    }
  };

  // ---- 旧方式（user_data への丸ごと送信）の停止スイッチ ----
  // 行単位同期（outbox.js + card_states / review_logs / daily_stats）が本流に
  // なったため、「学習データ全体を毎回送る」処理を止める。
  //  ・コードは残してあり、送信部分だけを無効化している
  //  ・恒久的に戻すなら下の既定値を true にする
  //  ・その場で戻すならコンソールで  VFSync.legacyFullPush = true
  //  ・user_data の cards / logs / daily / seen は削除しない。
  //    バックアップとして残し、読み込み（ログイン時の合体）だけ従来どおり続ける
  const LEGACY_FULL_PUSH_DEFAULT = false;
  VFSync.legacyFullPush = LEGACY_FULL_PUSH_DEFAULT;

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

  // ---- 旧方式を止めるための状態 ----
  // user_data に入っている学習データ（バックアップ）の写し。
  // 「設定だけ」を保存するときにこれを一緒に書き戻し、
  // cards / logs / daily / seen を消さないようにする。
  // ログイン時の読み込みが成功したときだけ有効（_cloudBackupOk）になる。
  // 退避が取れていない状態で書くとバックアップを消してしまうため、その場合は送らない。
  let _cloudBackup = null;
  let _cloudBackupOk = false;
  // サーバーに入っている設定の写し。中身が変わっていなければ送信しない。
  let _serverSettingsJSON = null;
  // 旧方式が止まっていることを確認するためのカウンタ
  let _fullPushCount = 0;        // 丸ごと送信した回数（停止中なら 0 のまま）
  let _settingsPushCount = 0;    // 設定のみ送信した回数
  let _skipCount = 0;            // 送信を省略した回数
  let _lastPayloadKind = null;   // 'full' | 'settings'
  let _lastPayloadBytes = 0;

  // 設定の比較用。キーの並び順の違いで「変わった」と誤判定しないよう並べて文字列化する。
  function stableJSON(v) {
    if (v === null || typeof v !== 'object') return JSON.stringify(v === undefined ? null : v);
    if (Array.isArray(v)) return '[' + v.map(stableJSON).join(',') + ']';
    const keys = Object.keys(v).sort();
    return '{' + keys.map(k => JSON.stringify(k) + ':' + stableJSON(v[k])).join(',') + '}';
  }

  // 送信する中身を作る。送るものが無ければ null（＝通信しない）。
  //   旧方式ON : 学習データ全体（従来どおり）
  //   旧方式OFF: 設定のみ。cards/logs/daily/seen はサーバーにある物をそのまま書き戻す
  function buildPushPayload() {
    if (VFSync.legacyFullPush) {
      return { kind: 'full', payload: Store.exportData().data, settingsJSON: null };
    }
    if (!_cloudBackupOk) { _skipCount++; return null; }

    // 比べるのも送るのも「保存されている設定そのまま」。
    // getSettings() は既定値を混ぜて返すため、それで比べるとサーバーの内容と
    // 必ず食い違い、学習しただけで送信が起きてしまう。
    const settings = Store.getStoredSettings ? Store.getStoredSettings() : {};
    const json = stableJSON(settings);
    if (_serverSettingsJSON !== null && json === _serverSettingsJSON) { _skipCount++; return null; }

    const b = _cloudBackup || {};
    return {
      kind: 'settings',
      settingsJSON: json,
      payload: {
        // ここは「サーバーにある物をそのまま返す」= バックアップを維持する
        cards: b.cards || {},
        logs: b.logs || [],
        daily: b.daily || {},
        seen: b.seen || {},
        reviewCount: (typeof b.reviewCount === 'number') ? b.reviewCount : 0,
        // 変えるのは設定だけ
        settings: settings
      }
    };
  }

  // 旧方式の送信が止まっているかを確認するための関数（コンソールから呼ぶ）
  VFSync.legacyStatus = function () {
    const o = {
      legacyFullPush: !!VFSync.legacyFullPush,
      fullPushCount: _fullPushCount,
      settingsPushCount: _settingsPushCount,
      skippedCount: _skipCount,
      lastPayloadKind: _lastPayloadKind,
      lastPayloadBytes: _lastPayloadBytes,
      backupKept: _cloudBackupOk ? {
        cards: Object.keys((_cloudBackup && _cloudBackup.cards) || {}).length,
        logs: ((_cloudBackup && _cloudBackup.logs) || []).length,
        daily: Object.keys((_cloudBackup && _cloudBackup.daily) || {}).length
      } : null
    };
    console.log('[VFSync] 旧方式の丸ごと送信: ' + (o.legacyFullPush ? '⚠ 有効（戻されています）' : '停止中')
      + ' / 丸ごと送信 ' + o.fullPushCount + '回'
      + ' / 設定のみ送信 ' + o.settingsPushCount + '回'
      + ' / 省略 ' + o.skippedCount + '回'
      + ' / 最後に送った中身 ' + (o.lastPayloadKind || 'なし')
      + (o.lastPayloadBytes ? '（' + o.lastPayloadBytes + ' バイト）' : ''));
    if (o.backupKept) {
      console.log('[VFSync] user_data に残しているバックアップ: カード ' + o.backupKept.cards + '件'
        + ' / ログ ' + o.backupKept.logs + '件 / 日次 ' + o.backupKept.daily + '日分');
    }
    return o;
  };

  // ---- 自動保存（デバウンス）----
  let saveTimer = null;
  let session = null;
  const stale = Object.freeze({ ok: false, skipped: true });
  function ownsLocalData(uid) {
    const owner = localOwner();
    return owner === undefined || owner === uid;
  }
  function isCurrent(scope) {
    return !!scope && session === scope && Auth.current()?.uid === scope.uid && ownsLocalData(scope.uid);
  }
  VFSync.ownsLocalData = ownsLocalData;

  function scheduleSave() {
    const scope = session;
    if (!isCurrent(scope) || !VFSync.enabled) return;
    clearTimeout(saveTimer);
    // 引数なしで呼ぶ（Store の updatedAt がそのまま使われる）
    saveTimer = setTimeout(function () {
      if (!isCurrent(scope)) return;
      saveTimer = null;
      pushNow(undefined, scope);
    }, 1500);
  }
  // 戻り値: {ok:boolean} — ログアウト前の「未同期分の保存確認」に使う
  // contentUpdatedAt を明示しない場合は Store の updatedAt（＝その内容が最後に
  // 変わった時刻）をそのまま送る。送信時刻(Date.now())は使わない。
  // これをしないと「古い内容を送っただけ」でサーバー時刻が進み、
  // 別端末の新しいデータを潰してしまう。
  // 送信は必ず1本ずつ直列に流す。
  // 並行して走ると「古い内容の送信が後着してサーバーを巻き戻す」順序逆転が起きるため。
  const pushChains = new Map();
  function pushNow(contentUpdatedAt, scope = session) {
    if (!isCurrent(scope) || !VFSync.enabled) return Promise.resolve(stale);
    const previous = pushChains.get(scope.uid) || Promise.resolve();
    const run = previous.then(() => doPush(contentUpdatedAt, scope));
    const tail = run.catch(() => {});
    pushChains.set(scope.uid, tail);
    tail.then(() => {
      if (pushChains.get(scope.uid) === tail) pushChains.delete(scope.uid);
    });
    return run;
  }

  async function doPush(contentUpdatedAt, scope) {
    if (!isCurrent(scope) || !VFSync.enabled) return stale;

    // 旧方式の丸ごと送信は停止中。設定に変化が無ければ何も送らない。
    const built = buildPushPayload();
    if (!built) {
      VFSync.status = 'saved';
      VFSync.lastSavedAt = Date.now();
      VFSync.lastError = null;
      VFSync._emit();
      return { ok: true, skipped: 'legacy-push-disabled' };
    }

    VFSync.status = 'syncing'; VFSync._emit();
    if (!isCurrent(scope)) return stale;
    const payload = built.payload;
    const stamp = (typeof contentUpdatedAt === 'number' && contentUpdatedAt > 0)
      ? contentUpdatedAt
      : (Store.getUpdatedAt ? Store.getUpdatedAt() : 0);
    _lastPayloadKind = built.kind;
    try { _lastPayloadBytes = JSON.stringify(payload).length; } catch (e) { _lastPayloadBytes = 0; }
    let res;
    try {
      res = await Auth.saveCloud(payload, stamp);
    } catch (e) {
      res = { ok: false, error: e?.message || String(e) };
    }
    if (!isCurrent(scope)) return stale;
    if (res.ok) {
      if (built.kind === 'full') {
        // 旧方式に戻して丸ごと送った場合。退避の写しも新しい内容に更新する。
        _fullPushCount++;
        _cloudBackup = {
          cards: payload.cards, logs: payload.logs, daily: payload.daily,
          seen: payload.seen, reviewCount: payload.reviewCount
        };
        _cloudBackupOk = true;
        _serverSettingsJSON = stableJSON(payload.settings || {});
      } else {
        _settingsPushCount++;
        _serverSettingsJSON = built.settingsJSON;
      }
      // サーバー由来の時刻を基準として保存（端末時計を検証するため）。
      noteServerTime(res.updatedAt);
      VFSync.status = 'saved';
      VFSync.lastSavedAt = Date.now();
      VFSync.lastError = null;
      // クラウドに反映済みの内容としてローカル時刻を確定（新旧判定のズレ防止）。
      // ただし送信を待っている間にユーザーが学習していた場合、ローカルの時刻は
      // すでに stamp より進んでいる。そこへ stamp を書くと時刻が巻き戻り、
      // 次回起動時に「クラウドと同じ＝送信不要」と誤判定して未送信分を取り残す。
      // そのため「進んでいなければ確定、進んでいたら触らず再送」に分ける。
      const after = Store.getUpdatedAt ? Store.getUpdatedAt() : 0;
      if (typeof res.updatedAt === 'number' && after <= res.updatedAt) {
        Store.setUpdatedAt(res.updatedAt);
      } else {
        // 送信中に更新された分は未送信として残っている → 改めて送る
        scheduleSave();
      }
    } else {
      VFSync.status = 'error';
      VFSync.lastError = res.error;
    }
    VFSync._emit();
    return { ok: !!res.ok, error: res.error };
  }
  // 外部から誤って引数（イベント等）が渡っても時刻を汚さないよう、数値だけ通す
  VFSync.flush = function (ms) { return pushNow(typeof ms === 'number' ? ms : undefined); };

  // ログアウト前の防御: 未同期分をクラウドへ確実に保存してから抜ける。
  // ログアウト後は Store.reset() でローカルが消えるため、ここでの保存失敗は
  // データ消失に直結する。失敗時は {ok:false} を返し、呼び出し側（app.js）が
  // ユーザーに確認する。
  VFSync.flushBeforeLogout = async function () {
    const scope = session;
    clearTimeout(saveTimer);
    saveTimer = null;
    if (!isCurrent(scope)) return { ok: true, skipped: true };

    const outbox = global.VFOutbox;
    for (let i = 0; i < 3; i++) {
      const before = Store.getUpdatedAt ? Store.getUpdatedAt() : 0;
      if (outbox?.flush) {
        try { await outbox.flush(); }
        catch (e) { return { ok: false, error: e?.message || String(e) }; }
        if (!isCurrent(scope)) return { ok: false, error: 'account-changed' };
        const left = outbox.pending?.().total || 0;
        if (left > 0) return { ok: false, error: 'outbox-not-empty(' + left + ')' };
      }

      if (!VFSync.enabled) {
        if (stableJSON(Store.getStoredSettings?.() || {}) !== scope.settingsAtStart) {
          return { ok: false, error: 'settings-not-synced' };
        }
        return { ok: true, skipped: true };
      }
      const saved = await pushNow(before, scope);
      if (!isCurrent(scope)) return { ok: false, error: 'account-changed' };
      if (!saved.ok) return saved;
      const after = Store.getUpdatedAt ? Store.getUpdatedAt() : 0;
      if (after <= before && !outbox?.pending?.().total) return saved;
      clearTimeout(saveTimer);
      saveTimer = null;
    }
    // 3回試しても追いつかない（＝送信中も学習が続いている）→ 消してよいとは言えない
    return { ok: false, error: 'flush-not-settled' };
  };

  // ローカル書き込みを監視 → クラウドへ反映
  Store.onDirty(() => scheduleSave());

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

  // ---- ローカルにゲストデータが存在するか ----
  function localHasData() {
    const d = Store.exportData().data;
    return (d.cards && Object.keys(d.cards).length > 0) ||
           (Array.isArray(d.logs) && d.logs.length > 0) ||
           (d.daily && Object.keys(d.daily).length > 0) ||
           (d.seen && Object.keys(d.seen).length > 0);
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
    VFSync._initializing = true;
    // Supabase の認証通知内で通信を開始しない。
    Promise.resolve().then(async () => {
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
        }
      }
    });
  }

  // サーバーから受け取った時刻を「実時間はこれ以降」という基準として記録し、
  // 保存済みのセッション記録を新しい基準で再検証する（未来を捨て、72時間で丸める）。
  function noteServerTime(ms) {
    if (typeof ms !== 'number' || !isFinite(ms) || ms <= 0) return;
    try {
      const before = Store.getLastSeenServerTime ? Store.getLastSeenServerTime() : 0;
      if (Store.setLastSeenServerTime) Store.setLastSeenServerTime(ms);
      if (ms > before && Store.reconcileDailySessions) {
        const n = Store.reconcileDailySessions(Date.now());
        if (n) console.info('[VFSync] session times reconciled: ' + n);
      }
    } catch (e) {}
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

    // 1) カード状態: カードID単位で updated_at_ms が新しい方を採用
    const cards = Store.mergeCardStatesByTime(cs.cards);
    // 2) 復習ログ: 手元に無いものだけ追加して時刻順に並べ直す（手元のログは消さない）
    const logs = Store.appendMissingLogs(rl.logs);
    // 3) 日次記録: 同じ日付は項目の型ごとに合体（絶対に足し算しない）
    const daily = Store.mergeDailyStatsRows(ds.daily);

    // dueTotal は「その日の期限カード総数」なので本来どの端末でも同じ値になるはず。
    // 食い違いは確定処理のバグの兆候なので、大きい方を採用した上で警告する。
    (daily.mismatches || []).forEach(function (m) {
      console.warn('[VFSync] dueTotal が食い違っています ' + m.day
        + ': 手元=' + m.local + ' サーバー=' + m.remote
        + ' → 大きい方を採用しました（確定処理のバグの可能性）');
    });

    // 5) 合体の結果「手元の方が新しかった」カードは箱に入れてサーバーへ反映する
    let queued = 0;
    const toPush = cards.toPush || [];
    if (toPush.length && OB.enqueueCards) {
      const all = Store.getAllCards();
      queued = OB.enqueueCards(toPush.map(function (id) {
        return { cardId: id, state: all[id] };
      }));
    }

    // 7) 合体の結果をログ出力する
    console.log('[VFSync] 合体: サーバーから ' + cards.fromServer + '件'
      + ' / 手元が新しい ' + cards.localNewer + '件'
      + ' / 新規取得 ' + cards.added + '件'
      + '（カード合計 ' + cards.total + '件・同時刻 ' + cards.same + '件'
      + '・手元のみ ' + cards.localOnly + '件'
      + '／ログ +' + logs.added + '件（計 ' + logs.total + '件）'
      + '／日次 ' + daily.days + '日分'
      + '／送信待ちに追加 ' + queued + '件）');

    return { ok: true, cards: cards, logs: logs, daily: daily, queued: queued, remoteCards: cs.cards };
  }

  async function runInitialSync(scope) {
    VFSync.status = 'syncing'; VFSync._emit();
    if (!isCurrent(scope)) return;

    // 1) 設定は従来どおり user_data から読む（ここはまだ変えない）。
    const res = await Auth.loadCloud();
    if (!isCurrent(scope)) return;
    if (!res.ok) {
      scope.retry = true;
      VFSync.status = 'error';
      VFSync.lastError = res.error;
      VFSync._emit();
      return;
    }

    // サーバー由来の時刻を基準として保存し、貯まっていたセッション記録を再検証する。
    // ・基準より未来の時刻を持つセッションは捨てる
    // ・72時間より古いものは 72時間前に丸める
    noteServerTime(res.updatedAt);

    const cloud = res.data;            // null もしくは {cards,logs,settings,daily,seen}
    const cloudUpdatedAt = res.updatedAt || 0;
    const localUpdatedAt = Store.getUpdatedAt();
    const hasCloud = cloudHasData(cloud);
    const hasLocal = localHasData();

    // 旧方式の user_data の中身を退避しておく。
    // 「設定だけ」を保存するときにこれを一緒に書き戻すため、
    // cards / logs / daily / seen がサーバーから消えることはない。
    _cloudBackup = {
      cards: (cloud && cloud.cards) || {},
      logs: (cloud && cloud.logs) || [],
      daily: (cloud && cloud.daily) || {},
      seen: (cloud && cloud.seen) || {},
      reviewCount: (cloud && typeof cloud.reviewCount === 'number') ? cloud.reviewCount : 0
    };
    _cloudBackupOk = true;
    _serverSettingsJSON = stableJSON((cloud && cloud.settings) || {});

    let action = 'none';
    if (!hasCloud && hasLocal) action = 'push';
    else if (!hasLocal && hasCloud) action = 'pull';
    else if (hasCloud && hasLocal) action = (cloudUpdatedAt === localUpdatedAt) ? 'none' : 'merge';
    console.log('[VFSync] initialSync cloud=' + cloudUpdatedAt + ' local=' + localUpdatedAt + ' action=' + action);

    // 2) 行単位（card_states / review_logs / daily_stats）の合体。これが新しい本流。
    //    旧方式の取り込みより先に行う。後にすると旧方式が先に同じ内容を入れてしまい、
    //    合体の件数が実態を表さなくなる（旧方式を消したときに動くのはこちらなので、
    //    こちらが主役として動いていることをログで確認できるようにしておく）。
    //    失敗しても既存の丸ごと同期は止めない。
    const rows = await pullRows(scope);
    if (!isCurrent(scope)) return;
    scope.retry = !rows.ok && rows.error !== 'outbox-unavailable';
    if (!rows.ok) {
      console.warn('[VFSync] 行単位の読み込みに失敗しました（丸ごと同期は継続します）:', rows.error);
    }

    // 3) 旧方式（user_data の丸ごと保存）の内容も取り込む。
    //    ここは「合体」であって全置換ではないので、何も捨てない。
    //    行単位テーブルへの移行が済むまでの保険として残している。
    if (hasCloud) {
      Store.mergeData(Object.assign({}, cloud, { updatedAt: cloudUpdatedAt }));

      // 旧方式からだけ入ってきたカード（行単位テーブルにまだ無い過去分）も箱に入れる。
      // mergeCardStatesByTime は何度実行しても結果が変わらないので、取得済みの
      // サーバー内容ともう一度突き合わせ、まだ送っていない分だけ拾う。
      if (rows.ok && global.VFOutbox && global.VFOutbox.enqueueCards) {
        try {
          const already = Object.create(null);
          (rows.cards.toPush || []).forEach(function (id) { already[id] = 1; });
          const again = Store.mergeCardStatesByTime(rows.remoteCards);
          const extra = (again.toPush || []).filter(function (id) { return !already[id]; });
          if (extra.length) {
            const all2 = Store.getAllCards();
            const n = global.VFOutbox.enqueueCards(extra.map(function (id) {
              return { cardId: id, state: all2[id] };
            }));
            if (n) console.log('[VFSync] 旧方式から取り込んだ分を送信待ちに追加 ' + n + '件');
          }
        } catch (e) { /* 保険の処理なので失敗しても同期は続ける */ }
      }
    }

    // 4) 以降の自動保存を有効化。
    //    旧方式が停止中の場合、ここでの pushNow は「設定のみ」の送信になる
    //    （設定に変化が無ければ通信も起きない）。
    VFSync.enabled = true;

    // クラウドの丸ごとバックアップが空 = この端末の学習データがまだサーバーに無い。
    // 旧方式の丸ごと送信を止めたので、代わりに行単位テーブルへまとめて移送する。
    if (!hasCloud && hasLocal && !VFSync.legacyFullPush
        && global.VFOutbox && global.VFOutbox.enqueueAllLocal) {
      console.log('[VFSync] サーバーに学習データがありません。行単位テーブルへ移送します。');
      try { global.VFOutbox.enqueueAllLocal(); } catch (e) {}
    }
    if (action === 'push' || action === 'merge') {
      const stamp = Math.max(cloudUpdatedAt, Store.getUpdatedAt() || 0, localUpdatedAt || 0);
      await pushNow(stamp, scope);
      if (!isCurrent(scope)) return;
    } else if (action === 'none' && !hasCloud && !hasLocal) {
      // どちらも空 → 何もしない（ページを開いただけでサーバー時刻を進めない）
      VFSync.status = 'idle';
      VFSync.lastError = null;
      VFSync._emit();
    } else {
      // 時刻が完全に一致（何も変わっていない）／取り込むだけ → push しない
      VFSync.status = 'saved';
      VFSync.lastSavedAt = Date.now();
      VFSync.lastError = null;
      VFSync._emit();
    }

    // 5) 箱に溜まっている分（手元が新しいカードを含む）を送り出す
    if (!isCurrent(scope)) return;
    if (global.VFOutbox && global.VFOutbox.flush) {
      try { await global.VFOutbox.flush(); } catch (e) {}
    }

    if (!isCurrent(scope)) return;
    if (_serverSettingsJSON !== stableJSON(Store.getStoredSettings?.() || {})) scheduleSave();
    const rowsBrought = !!(rows.ok && (rows.cards.fromServer || rows.cards.added || rows.logs.added || rows.daily.changed));
    if (hasCloud || rowsBrought) rerender();
    console.log('[VFSync] initialSync done action=' + action + ' local=' + Store.getUpdatedAt());
  }

  function rerender() {
    if (global.__go && global.VF && global.VF.STATE) {
      global.__go(global.VF.STATE.route || 'home');
    }
  }

  // ---- ログアウト直前のローカル退避（1世代だけ）----
  // Store.reset() で手元のデータが消えるため、その直前に丸ごと1世代だけ
  // vocaforge:last_logout_backup へ保存しておく。
  // 容量対策で logs は直近1000件のみ。保存に失敗してもログアウトは続行する。
  const LOGOUT_BACKUP_KEY = 'vocaforge:last_logout_backup';
  function backupBeforeReset() {
    try {
      if (!global.Store || !global.Store.exportData) return;
      const snap = Store.exportData();
      const d = snap.data || {};
      const logs = Array.isArray(d.logs) ? d.logs.slice(-1000) : [];
      const backup = {
        savedAt: Date.now(),
        updatedAt: Store.getUpdatedAt ? Store.getUpdatedAt() : 0,
        logsTruncated: Array.isArray(d.logs) && d.logs.length > logs.length,
        data: Object.assign({}, d, { logs: logs })
      };
      localStorage.setItem(LOGOUT_BACKUP_KEY, JSON.stringify(backup));
    } catch (e) {
      // 容量超過などで失敗してもログアウト自体は止めない
      console.warn('[VFSync] logout backup failed:', e);
    }
  }
  VFSync.backupBeforeReset = backupBeforeReset;

  // OAuth リダイレクト後の新しいページでも、既知の別アカウントの Store を引き継がない。
  const LOCAL_OWNER_KEY = 'vocaforge:outbox:local-owner';
  function localOwner() {
    try { return localStorage.getItem(LOCAL_OWNER_KEY); }
    catch (e) { return undefined; }
  }
  function rememberLocalOwner(uid) {
    try {
      if (uid) localStorage.setItem(LOCAL_OWNER_KEY, uid);
      else localStorage.removeItem(LOCAL_OWNER_KEY);
    } catch (e) {
      console.warn('[VFSync] local owner unavailable:', e);
    }
  }

  function stopSync() {
    session = null;
    clearTimeout(saveTimer);
    saveTimer = null;
    _cloudBackup = null;
    _cloudBackupOk = false;
    _serverSettingsJSON = null;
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
    if (!authResolved || ownsLocalData(session?.uid || null)) return false;
    stopSync();
    reloading = true;
    global.location?.reload();
    return true;
  }
  global.addEventListener('storage', event => {
    if (event.key === LOCAL_OWNER_KEY || event.key === null) reloadIfOwnerChanged();
  });

  // 同じ UID への再ログインも別の同期セッション。旧セッションの結果は適用しない。
  Auth.onChange((user) => {
    if (reloadIfOwnerChanged()) return;
    const uid = user?.uid || null;
    const previous = localOwner() || session?.uid || null;
    if (uid === (session?.uid || null) && uid === previous) {
      authResolved = true;
      if (session?.retry) initialSync(session);
      return;
    }
    authResolved = true;
    stopSync();

    // A → B（ログアウト通知を挟まない切り替え）も、A のデータを先に退避。
    if (previous && previous !== uid) {
      const route = global.VF?.STATE?.route;
      if (global.__go && (route === 'session' || route === 'flash')) {
        const leave = () => global.__go('home');
        if (global.VFOutbox?.withAccount) global.VFOutbox.withAccount(previous, leave);
        else leave();
      }
      backupBeforeReset();
      Store.reset();
      if (global.__go) global.__go('home');
    }
    rememberLocalOwner(uid);
    if (uid) global.VFOutbox?.claimGuestQueue?.(uid);
    session = uid ? {
      uid, initializing: false, retry: false, settingsAtStart: stableJSON(Store.getStoredSettings?.() || {})
    } : null;
    VFSync._emit();
    if (session) initialSync(session);
  });

  global.addEventListener('online', () => {
    if (session?.retry) initialSync(session);
    else if (VFSync.enabled && VFSync.status === 'error') pushNow();
  });

  } // end setup()
})(window);
