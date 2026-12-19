/* 行単位のクラウド書き込み ＝ 送信待ちの箱（非module IIFE）
 *
 * なぜ作るか:
 *   これまでは学習データ全体（約3.3MB）を丸ごと user_data に上書きしていた。
 *   丸ごと上書きは「サーバーか手元のどちらかを捨てる」形なので、新旧の判定を
 *   どれだけ賢くしてもデータ消失の可能性が残る（消失事故の根本原因）。
 *   1問解くごとにその1枚分だけを送れば、スマホとPCで別のカードをやっても
 *   両方残る。どちらかを捨てる必要が原理的に無くなる。
 *
 * このファイルが持つもの:
 *   1. アカウント別の送信待ちの箱（localStorage: vocaforge:outbox:user:<uid>）
 *   2. card_states / review_logs / daily_stats への行単位の書き込み
 *   3. 読み込み用の取得関数（cloud-sync.js の初期同期が使う）
 *
 * 守っていること:
 *   - 箱のキーは Store.K に入れない。Store.reset()（ログアウト）は K の
 *     キーだけを消すので、箱は絶対に消えない。クラウド取り込み時も消さない。
 *   - 既存の丸ごと同期（cloud-sync.js）は止めない。並行で動かす。
 *   - updated_at_ms には「送信した時刻」ではなく
 *     「そのカードを実際に触った時刻」を入れる。ここを間違えると
 *     古い内容の送信でサーバー時刻だけが進み、新しいデータを潰す。
 *
 * 確認用: VFOutbox.pending()
 */
(function (global) {
  'use strict';

  // 箱のキー。Store.K には入れない（reset で消えないようにするため）。
  // 保存済みの旧キーは所有者を判定できないため、そのまま保持する。
  const OUTBOX_KEY = 'vocaforge:outbox';
  const GUEST_KEY = OUTBOX_KEY + ':guest';
  const GUEST_OWNER_KEY = OUTBOX_KEY + ':guest-owner';
  const journalPrefix = key => key + ':entry:';
  let sequence = 0;
  const writer = Date.now().toString(36) + '-' + Math.random().toString(36).slice(2);
  const storageErrors = new Set();
  const keyFor = user => user ? OUTBOX_KEY + ':user:' + encodeURIComponent(user) : GUEST_KEY;

  const TBL_CARD = 'card_states';
  const TBL_LOG = 'review_logs';
  const TBL_DAILY = 'daily_stats';

  const BASE_DELAY = 3000;              // 再試行の最小間隔
  const MAX_DELAY = 5 * 60 * 1000;      // 再試行の最大間隔（徐々に広げた上限）
  const PASS_LIMIT = 200;               // 1回のパスで送る最大件数（長時間占有しない）
  const WARN_TRIES = 5;                 // 何度も失敗する項目を知らせる閾値
  const PAGE = 1000;                    // 読み込み時のページ幅（PostgREST の既定上限）
  // 過去ログをまとめて箱に入れるときの上限。
  // ログは1件=1項目なので、これを超えると箱（localStorage）が膨らみすぎる。
  const LOG_BULK_LIMIT = 2000;

  // ---- 箱の読み書き ----
  function readBox(key) {
    try {
      const raw = localStorage.getItem(key);
      const arr = raw ? JSON.parse(raw) : [];
      if (!Array.isArray(arr) || arr.some(x => !x || !x.id || !x.kind)) {
        throw new Error('invalid-outbox');
      }
      return arr;
    } catch (e) {
      console.warn('[VFOutbox] 箱の読み出しに失敗:', e && e.message);
      return null;
    }
  }
  function writeBox(key, items) {
    try {
      localStorage.setItem(key, JSON.stringify(items));
      return true;
    } catch (e) {
      // 容量超過など。箱は消さずに諦める（次の機会に再度書き込む）。
      console.warn('[VFOutbox] 箱の保存に失敗（中身は保持）:', e && e.message);
      return false;
    }
  }
  function byCreatedAt(a, b) { return (a.createdAt || 0) - (b.createdAt || 0); }

  // 箱に入れる。id が同じものは「同じ行への書き込み」なので新しい方に差し替える。
  //   ・カード状態は最新の1件だけ送れば足りる（id は card:<カードID>）
  //   ・日次記録も最新の1件だけで足りる（id は daily:<日付>）
  //   ・復習ログは1件ごとに別 id（log:<カードID>@<時刻>）なので溜まる
  // これで「重複送信を防ぐ」と「箱が無限に膨らまない」を同時に満たす。
  // アカウント境界で同期的に画面を閉じる際、残り時間を元の箱へ保存する。
  let enqueueKeyOverride;
  function withAccount(user, fn) {
    const previous = enqueueKeyOverride;
    enqueueKeyOverride = keyFor(user);
    try { return fn(); }
    finally { enqueueKeyOverride = previous; }
  }

  function queueEntries(key) {
    const prefix = journalPrefix(key);
    const keys = [key];
    try {
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (k && k.startsWith(prefix)) keys.push(k);
      }
    } catch (e) {
      return { items: [], unreadable: true };
    }
    const items = [];
    let unreadable = false;
    for (const k of keys) {
      const box = readBox(k);
      if (!box) unreadable = true;
      else for (const item of box) items.push({ key: k, item });
    }
    return { items, unreadable };
  }

  function enqueueMany(list) {
    if (!list || !list.length) return 0;
    const user = uid();
    if (!enqueueKeyOverride && global.VFSync?.ownsLocalData?.(user) === false) return 0;
    const key = enqueueKeyOverride || keyFor(user);
    const items = new Map();
    const now = Date.now();
    for (const e of list) {
      if (!e || !e.id || !e.kind) continue;
      items.set(e.id, { id: e.id, kind: e.kind, payload: e.payload,
        createdAt: e.createdAt || now, tries: 0 });
    }
    if (!items.size) return 0;

    // 各追加に別のキーを使い、別タブの追加と送信済み項目の削除を分離する。
    const entry = journalPrefix(key) + writer + '-' + (++sequence);
    try {
      if (key === GUEST_KEY && localStorage.getItem(GUEST_OWNER_KEY)) return 0;
      if (writeBox(entry, [...items.values()])) {
        notify();
        return items.size;
      }
    } catch (e) {}
    storageErrors.add(key);
    global.VFSync?.requestRecovery?.();
    notify();
    return 0;
  }

  // ミリ秒が同じでも、送信中に別の内容へ差し替えられた項目は残す。
  function matches(item, sent) {
    return item.id === sent.id && item.createdAt === sent.createdAt
      && JSON.stringify(item.payload) === JSON.stringify(sent.payload);
  }
  function removeItem(key, sent) {
    const box = readBox(key);
    if (!box) return false;
    const next = box.filter(it => !matches(it, sent));
    if (next.length === box.length) return true;
    if (next.length || !key.includes(':entry:')) return writeBox(key, next);
    try { localStorage.removeItem(key); return true; }
    catch (e) { return false; }
  }
  function bumpTries(key, sent) {
    const box = readBox(key);
    const item = box?.find(it => matches(it, sent));
    if (!item) return;
    item.tries = (item.tries || 0) + 1;
    writeBox(key, box);
    if (item.tries === WARN_TRIES) {
      console.warn('[VFOutbox] ' + item.id + ' の送信が ' + item.tries + '回失敗しています（箱には保持したまま再試行を続けます）');
    }
  }

  function claimGuestQueue(user) {
    if (!user || user !== uid()) return false;
    try {
      const owner = localStorage.getItem(GUEST_OWNER_KEY);
      if (owner) return true;
      const { items, unreadable } = queueEntries(GUEST_KEY);
      if (unreadable) return false;
      if (items.length) localStorage.setItem(GUEST_OWNER_KEY, user);
      return true;
    } catch (e) {
      console.warn('[VFOutbox] ゲストの送信待ちを引き継げませんでした:', e);
      return false;
    }
  }

  function accountQueue(user) {
    const queue = queueEntries(keyFor(user));
    if (user && localStorage.getItem(GUEST_OWNER_KEY) === user) {
      const guest = queueEntries(GUEST_KEY);
      queue.items.push(...guest.items);
      queue.unreadable ||= guest.unreadable;
    }
    return queue;
  }

  // ---- 接続 ----
  function auth() { return global.VFAuth || null; }
  function client() { const a = auth(); return (a && a.client) ? a.client : null; }
  function uid() {
    const a = auth();
    const u = (a && a.current) ? a.current() : null;
    return (u && u.uid) ? u.uid : null;
  }
  let activeScope = { user: null };
  const superseded = Object.freeze({ ok: false, reason: 'account-changed' });

  function syncScope(user = uid()) {
    if (activeScope.user !== user) activeScope = { user };
    return activeScope;
  }
  function isCurrent(scope) {
    return syncScope() === scope && global.VFSync?.ownsLocalData?.(scope.user) !== false;
  }

  function notify() {
    global.VFSync?.refreshRecovery?.();
  }
  function isOffline() {
    return !!(global.navigator && global.navigator.onLine === false);
  }
  // 一意制約違反（もう入っている）
  function isDuplicate(err) {
    return !!(err && (err.code === '23505' || /duplicate key/i.test(err.message || '')));
  }
  // 通信・認証系の失敗＝このパスを中断して後でまとめて再試行する種類か
  function isTransient(err) {
    if (!err) return true;
    const msg = String(err.message || err);
    if (/Failed to fetch|NetworkError|network|timeout|fetch failed/i.test(msg)) return true;
    const code = String(err.code || '');
    if (code === '' || code === 'PGRST301') return true;   // JWT 期限切れなど
    if (/^5\d\d$/.test(code)) return true;
    return false;
  }
  function num(v) { const x = Number(v); return isFinite(x) ? x : 0; }
  // 数値が無い場合は 0 ではなく null を返す。
  // review_logs の s_before は「0 = 真の初回レビュー」という意味を持つため、
  // 未記録のログを 0 で埋めると optimizer.js が「初回」と誤認して
  // 先頭欠損の検出（学習データの品質チェック）が効かなくなる。
  // 未記録は未記録（NULL）のまま送るのが正しい。
  function numOrNull(v) {
    if (v === null || v === undefined || v === '') return null;
    const x = Number(v);
    return isFinite(x) ? x : null;
  }
  function strOrNull(v) {
    return (typeof v === 'string' && v !== '') ? v : null;
  }
  // 復習ログ1件を「送る形」に整える。手元のログ・箱の中身の両方から呼ぶ。
  // FSRS 最適化用の6項目（format / duration_ms / s_before / d_before /
  // s_after / d_after）を必ず含める。値が無いものは null（未記録）にする。
  function logPayload(g) {
    return {
      card_id: g.card_id, reviewed_at: num(g.reviewed_at), grade: num(g.grade),
      correct: typeof g.correct === "boolean" ? g.correct : null, elapsed_days: numOrNull(g.elapsed_days),
      format: strOrNull(g.format),
      duration_ms: numOrNull(g.duration_ms),
      s_before: numOrNull(g.s_before), d_before: numOrNull(g.d_before),
      s_after: numOrNull(g.s_after), d_after: numOrNull(g.d_after)
    };
  }

  // ---- 送信: カード状態 ----
  // upsert する。ただしサーバーの updated_at_ms の方が新しい場合は上書きしない
  // （旧いデータで新しいデータを潰さないため）。
  // 一意制約の構成に依存しないよう on_conflict は使わず、
  // 「引いてから入れる／条件付きで更新する」形にしている。
  async function sendCard(p, scope) {
    const user = scope.user;
    const db = client();
    const ts = num(p.updated_at_ms);
    const row = {
      user_id: user, card_id: p.card_id,
      state: p.state, due: num(p.due),
      stability: num(p.stability), difficulty: num(p.difficulty),
      reps: num(p.reps), lapses: num(p.lapses),
      last_review: num(p.last_review),
      suspended: !!p.suspended,
      updated_at_ms: ts
    };
    const cur = await db.from(TBL_CARD)
      .select('updated_at_ms,last_review').eq('user_id', user).eq('card_id', p.card_id).maybeSingle();
    if (!isCurrent(scope)) return superseded;
    if (cur.error) return { ok: false, error: cur.error, retry: isTransient(cur.error) };

    if (!cur.data) {
      const ins = await db.from(TBL_CARD).insert(row);
      if (!ins.error) return { ok: true };
      // 同時に別端末が入れた → 更新に回す
      if (isDuplicate(ins.error) && isCurrent(scope)) return await updateCard(db, row, ts);
      return { ok: false, error: ins.error, retry: isTransient(ins.error) };
    }

    // 旧行の NULL では最終復習が比較基準。SQL 切り戻し中にも同じ条件を保つ。
    if (global.Store.cardTouchedAt(cur.data) >= ts) return { ok: true, skipped: 'server-newer' };
    return await updateCard(db, row, ts);
  }
  async function updateCard(db, row, guardTs) {
    let q = db.from(TBL_CARD).update(row).eq('user_id', row.user_id).eq('card_id', row.card_id);
    // 引いてから更新するまでの間に別端末がより新しい値を書いていた場合に
    // 潰さないための条件付き更新。0件更新なら「サーバーの方が新しかった」＝正しい結果。
    q = typeof q.or === 'function'
      ? q.or('and(updated_at_ms.is.null,or(last_review.is.null,last_review.lt.' + guardTs +
        ')),updated_at_ms.lt.' + guardTs)
      : q.lt('updated_at_ms', guardTs);
    const res = await q;
    if (res.error) return { ok: false, error: res.error, retry: isTransient(res.error) };
    return { ok: true };
  }

  // ---- 送信: 復習ログ ----
  // 追記のみ。(user_id, card_id, reviewed_at) が同じものは無視する。
  async function sendLog(p, scope) {
    const user = scope.user;
    const db = client();
    const cur = await db.from(TBL_LOG).select('card_id')
      .eq('user_id', user).eq('card_id', p.card_id).eq('reviewed_at', p.reviewed_at).limit(1);
    if (!isCurrent(scope)) return superseded;
    if (cur.error) return { ok: false, error: cur.error, retry: isTransient(cur.error) };
    if (cur.data && cur.data.length) return { ok: true, skipped: 'duplicate' };

    // FSRS 最適化用の6項目も一緒に送る。ここを落とすとサーバー側が NULL のまま
    // 溜まり、別端末からログを引いたときに最適化の学習データが壊れる。
    const ins = await db.from(TBL_LOG).insert({
      user_id: user, card_id: p.card_id, reviewed_at: p.reviewed_at,
      grade: p.grade, correct: typeof p.correct === "boolean" ? p.correct : null, elapsed_days: numOrNull(p.elapsed_days),
      format: strOrNull(p.format),
      duration_ms: numOrNull(p.duration_ms),
      s_before: numOrNull(p.s_before), d_before: numOrNull(p.d_before),
      s_after: numOrNull(p.s_after), d_after: numOrNull(p.d_after)
    });
    if (!ins.error) return { ok: true };
    if (isDuplicate(ins.error)) return { ok: true, skipped: 'duplicate' };
    return { ok: false, error: ins.error, retry: isTransient(ins.error) };
  }

  function mergedDaily(remote, local) {
    return global.Store.mergeDailyRecord(remote, local);
  }

  // ---- 送信: 日次記録 ----
  // その日の分を丸ごと upsert する（1日分は小さい）。
  // ただし丸ごと置き換えると別端末が数えた分を捨ててしまうので、
  // サーバーにある同じ日の記録と項目の型別に合体してから書く（絶対に足し算しない）。
  async function sendDaily(p, scope) {
    const user = scope.user;
    const db = client();
    if (!global.Store.validDailyRecord(p.stats)) return { ok: false, error: 'daily-record-unreadable', retry: false };
    const cur = await db.from(TBL_DAILY).select('stats')
      .eq('user_id', user).eq('day', p.day).maybeSingle();
    if (!isCurrent(scope)) return superseded;
    if (cur.error) return { ok: false, error: cur.error, retry: isTransient(cur.error) };

    if (!isCurrent(scope)) return superseded;
    let stats = p.stats || {};
    if (cur.data) {
      if (!global.Store.validDailyRecord(cur.data.stats)) return { ok: false, error: 'daily-record-unreadable', retry: false };
      stats = mergedDaily(cur.data.stats, stats);
      const upd = await db.from(TBL_DAILY).update({ stats: stats })
        .eq('user_id', user).eq('day', p.day);
      if (upd.error) return { ok: false, error: upd.error, retry: isTransient(upd.error) };
      return { ok: true };
    }
    const ins = await db.from(TBL_DAILY).insert({ user_id: user, day: p.day, stats: stats });
    if (!ins.error) return { ok: true };
    if (isDuplicate(ins.error) && isCurrent(scope)) {
      // 同時に別端末が入れた → 合体して更新に回す
      const again = await db.from(TBL_DAILY).select('stats')
        .eq('user_id', user).eq('day', p.day).maybeSingle();
      if (!isCurrent(scope)) return superseded;
      if (again.error || !again.data) {
        return { ok: false, error: again.error || 'daily-read-missing', retry: true };
      }
      if (!global.Store.validDailyRecord(again.data.stats)) return { ok: false, error: 'daily-record-unreadable', retry: false };
      stats = mergedDaily(again.data.stats, stats);
      const upd = await db.from(TBL_DAILY).update({ stats: stats })
        .eq('user_id', user).eq('day', p.day);
      if (upd.error) return { ok: false, error: upd.error, retry: isTransient(upd.error) };
      return { ok: true };
    }
    return { ok: false, error: ins.error, retry: isTransient(ins.error) };
  }

  function sendOne(item, scope) {
    if (item.kind === 'card') return sendCard(item.payload || {}, scope);
    if (item.kind === 'log') return sendLog(item.payload || {}, scope);
    if (item.kind === 'daily') return sendDaily(item.payload || {}, scope);
    // 未知の種類は捨てずに残すが、送りようがないので失敗扱いにする
    return Promise.resolve({ ok: false, error: { message: 'unknown kind: ' + item.kind }, retry: false });
  }

  // ---- 送信ループ ----
  // 箱に中身があるときだけ、古い順に送る。
  //   ・成功したものだけ箱から消す
  //   ・失敗したら消さずに残し、後で再試行（間隔は徐々に広げる）
  //   ・オフラインなら送らずに溜めるだけ
  const passes = new Map();
  let _timer = null;
  let _delay = BASE_DELAY;

  function schedule(ms) {
    const scope = syncScope();
    if (_timer) clearTimeout(_timer);
    _timer = setTimeout(function () {
      _timer = null;
      if (isCurrent(scope)) flush();
    }, Math.max(0, ms));
  }

  function flush() {
    const scope = syncScope();
    const user = scope.user;
    const running = passes.get(user);
    if (running) {
      if (running.scope === scope) return running.promise;
      return running.promise.then(() => isCurrent(scope) ? flush() : superseded);
    }

    const locks = global.navigator?.locks;
    const run = () => locks && user
      ? locks.request(keyFor(user), () => drain(scope))
      : drain(scope);
    const promise = Promise.resolve().then(run).catch(e => {
      if (isCurrent(scope)) scope.error = e?.message || String(e);
      return { ok: false, error: e?.message || String(e) };
    }).finally(() => { passes.delete(user); notify(); });
    passes.set(user, { scope, promise });
    notify();
    return promise;
  }

  async function drain(scope) {
    if (!isCurrent(scope)) return superseded;
    const user = scope.user;
    const queue = accountQueue(user);
    if (queue.unreadable) {
      scope.error = 'outbox-unreadable';
      return { ok: false, error: scope.error, left: queue.items.length };
    }
    if (!queue.items.length) {
      scope.error = null;
      return { ok: true, sent: 0, failed: 0, left: 0 };
    }
    if (global.VFSync?.canDrainRows?.(user) === false) {
      return { ok: false, reason: 'initial-read-required', left: queue.items.length };
    }
    if (isOffline()) return { ok: false, reason: 'offline', left: queue.items.length };
    if (!user || !client()) return { ok: false, reason: 'not-logged-in', left: queue.items.length };

    let sent = 0, failed = 0, aborted = false;
    scope.error = null;
    const batch = queue.items.sort((a, b) =>
      (a.item.tries || 0) - (b.item.tries || 0) || byCreatedAt(a.item, b.item)).slice(0, PASS_LIMIT);
    for (const { key, item } of batch) {
      if (!isCurrent(scope)) return superseded;
      if (isOffline()) { aborted = true; break; }
      let res;
      try { res = await sendOne(item, scope); }
      catch (e) { res = { ok: false, error: e, retry: true }; }
      if (!isCurrent(scope)) return superseded;
      if (res.ok && removeItem(key, item)) {
        sent++;
      } else {
        failed++;
        scope.error = res.ok ? 'outbox-ack-storage-failed' : res.error?.message || String(res.error);
        bumpTries(key, item);
        if (res.ok || res.retry) {
          aborted = true;
          break;
        }
      }
    }

    if (!isCurrent(scope)) return superseded;
    _delay = failed ? Math.min(_delay * 2, MAX_DELAY) : BASE_DELAY;
    const left = accountQueue(user).items.length;
    if (left > 0) schedule((aborted || failed) ? _delay : 300);
    if (localStorage.getItem(GUEST_OWNER_KEY) === user && !queueEntries(GUEST_KEY).items.length) {
      localStorage.removeItem(GUEST_OWNER_KEY);
    }
    return { ok: !aborted && failed === 0, sent, failed, left };
  }

  // 復旧元は照合済みの Store または旧キュー。受領確認までは元を保持し、
  // 大量の復習ログを localStorage に二重保存せず小さな通信で送る。
  async function recover(entries, onAck, shouldContinue) {
    const scope = syncScope();
    if (!scope.user || !client()) return { ok: false, error: 'not-logged-in' };
    const guard = () => isCurrent(scope) && shouldContinue();
    for (let i = 0; i < entries.length;) {
      if (!guard()) return superseded;
      if (isOffline()) return { ok: false, error: 'offline' };
      const item = entries[i];
      let count = 1;
      let res;
      if (item.kind === 'log') {
        const logs = [];
        while (logs.length < 50 && entries[i + logs.length]?.kind === 'log') {
          logs.push({ user_id: scope.user, ...logPayload(entries[i + logs.length].payload) });
        }
        const query = client().from(TBL_LOG);
        if (typeof query.upsert === 'function') {
          count = logs.length;
          const result = await query.upsert(logs, {
            onConflict: 'user_id,card_id,reviewed_at', ignoreDuplicates: true
          });
          res = { ok: !result.error, error: result.error };
        }
      }
      if (!res) res = await sendOne(item, scope);
      if (!guard()) return superseded;
      if (!res.ok) return { ok: false, error: res.error?.message || res.error || res.reason };
      i += count;
      onAck(count);
    }
    return { ok: true };
  }

  // ---- 読み込み（cloud-sync.js の初期同期が使う）----
  // 新テーブルの知識をこのファイルに閉じ込めるため、取得もここに置く。
  // 1000件ずつページで引く（PostgREST の既定上限が1000件のため）。
  async function fetchAll(table, columns, order) {
    const db = client();
    const scope = syncScope();
    const user = scope.user;
    if (!db || !user) return { ok: false, error: 'not-logged-in' };
    const rows = [];
    let total;
    for (let from = 0; ; from = rows.length) {
      let query = db.from(table).select(columns, { count: 'exact' }).eq('user_id', user);
      for (const column of order) query = query.order(column);
      const res = await query.range(from, from + PAGE - 1);
      if (!isCurrent(scope)) return superseded;
      if (res.error) return { ok: false, error: res.error.message || String(res.error) };
      // A gateway can return fewer rows than requested. Resume at the actual offset.
      if (!Array.isArray(res.data)) return { ok: false, error: 'invalid-page' };
      if (Number.isInteger(res.count)) {
        if (total !== undefined && total !== res.count) return { ok: false, error: 'changed-page-count' };
        total = res.count;
      }
      const chunk = res.data;
      for (let i = 0; i < chunk.length; i++) rows.push(chunk[i]);
      if (total !== undefined && rows.length === total) break;
      if (!chunk.length || rows.length > total) {
        if (total === undefined) break;
        return { ok: false, error: 'incomplete-page' };
      }
      if (from > 400000) return { ok: false, error: 'outbox-read-limit' };
    }
    return { ok: true, rows: rows };
  }

  // card_states を全件 → { カードID: 行 }
  async function fetchCardStates() {
    const r = await fetchAll(TBL_CARD,
      'card_id,state,due,stability,difficulty,reps,lapses,last_review,suspended,updated_at_ms', ['card_id']);
    if (!r.ok) return r;
    const cards = Object.create(null);
    r.rows.forEach(function (x) { if (x && x.card_id != null) cards[x.card_id] = x; });
    return { ok: true, cards: cards, count: r.rows.length };
  }
  // review_logs を全件 → 手元のログと同じ形の配列
  async function fetchReviewLogs() {
    const r = await fetchAll(TBL_LOG,
      'card_id,reviewed_at,grade,correct,elapsed_days,format,duration_ms,s_before,d_before,s_after,d_after', ['card_id', 'reviewed_at']);
    if (!r.ok) return r;
    const logs = r.rows.map(function (x) {
      // 手元のログと同じ形にする。FSRS 最適化用の6項目も落とさずに持ち帰る。
      // サーバー側が NULL のもの（古い行）は入れない。0 を入れてしまうと
      // optimizer.js が s_before === 0 を「真の初回レビュー」と解釈するため、
      // 未記録が初回に化けて最適化の学習データを汚す。
      const o = {
        card_id: x.card_id, reviewed_at: num(x.reviewed_at), grade: x.grade,
        correct: typeof x.correct === "boolean" ? x.correct : null, elapsed_days: numOrNull(x.elapsed_days)
      };
      if (typeof x.format === 'string' && x.format !== '') o.format = x.format;
      const opt = ['duration_ms', 's_before', 'd_before', 's_after', 'd_after'];
      for (let i = 0; i < opt.length; i++) {
        const k = opt[i];
        const v = numOrNull(x[k]);
        if (v !== null) o[k] = v;
      }
      return o;
    });
    return { ok: true, logs: logs, count: logs.length };
  }
  // daily_stats を全件 → { 日付: 日次レコード }
  async function fetchDailyStats() {
    const r = await fetchAll(TBL_DAILY, 'day,stats', ['day']);
    if (!r.ok) return r;
    const daily = Object.create(null);
    for (const row of r.rows) {
      if (!row?.day || !global.Store.validDailyRecord(row.stats)) return { ok: false, error: 'daily-record-unreadable' };
      daily[String(row.day)] = row.stats;
    }
    return { ok: true, daily: daily, count: r.rows.length };
  }

  // ---- 公開API ----
  const VFOutbox = {
    KEY: OUTBOX_KEY,
    claimGuestQueue,
    withAccount,
    guestReport() {
      try {
        if (localStorage.getItem(GUEST_OWNER_KEY)) return { items: [], unreadable: false };
        return queueEntries(GUEST_KEY);
      } catch (e) {
        return { items: [], unreadable: true };
      }
    },
    recover,
    mergedDaily,
    clearStorageError() { storageErrors.delete(keyFor(uid())); },
    queueReport() {
      const scope = syncScope();
      try {
        const { items, unreadable } = accountQueue(scope.user);
        return {
          items: items.map(x => x.item),
          error: unreadable ? 'outbox-unreadable'
            : storageErrors.has(keyFor(scope.user)) ? 'outbox-storage-failed' : scope.error || null
        };
      } catch (e) {
        return { items: [], error: 'outbox-unreadable' };
      }
    },

    // 1問解答したあとに呼ぶ。その1枚分だけを箱に入れる
    // （カード状態1件 + 復習ログ1件 + その日の日次記録1件）。
    //   a = { cardId, state, touchedAt, log, day, stats }
    //   touchedAt = そのカードを実際に触った時刻(ms)。送信時刻ではない。
    enqueueAnswer(a) {
      if (!a || !a.cardId) return 0;
      const now = Date.now();
      const touched = num(a.touchedAt) || now;
      const st = a.state || {};
      const items = [{
        id: 'card:' + a.cardId, kind: 'card', createdAt: now,
        payload: {
          card_id: a.cardId, state: st.state, due: st.due,
          stability: st.stability, difficulty: st.difficulty,
          reps: st.reps, lapses: st.lapses, last_review: st.last_review,
          suspended: !!st.suspended,
          updated_at_ms: touched
        }
      }];
      const lg = a.log;
      if (lg && lg.card_id != null && lg.reviewed_at != null) {
        items.push({
          id: 'log:' + lg.card_id + '@' + lg.reviewed_at, kind: 'log', createdAt: now,
          payload: logPayload(lg)
        });
      }
      if (a.day) {
        items.push({
          id: 'daily:' + a.day, kind: 'daily', createdAt: now,
          payload: { day: a.day, stats: a.stats || {} }
        });
      }
      const n = enqueueMany(items);
      schedule(500);   // 連続解答をまとめるため少しだけ待つ
      return n;
    },

    // 合体の結果「手元の方が新しかった」カードをまとめて箱に入れる（初期同期用）。
    //   list = [{ cardId, state }, ...]
    enqueueCards(list) {
      if (!Array.isArray(list) || !list.length) return 0;
      const now = Date.now();
      const Store = global.Store;
      const items = [];
      list.forEach(function (e) {
        if (!e || !e.cardId || !e.state) return;
        const st = e.state;
        const touched = (Store && Store.cardTouchedAt) ? Store.cardTouchedAt(st) : num(st.last_review);
        items.push({
          id: 'card:' + e.cardId, kind: 'card', createdAt: now,
          payload: {
            card_id: e.cardId, state: st.state, due: st.due,
            stability: st.stability, difficulty: st.difficulty,
            reps: st.reps, lapses: st.lapses, last_review: st.last_review,
            suspended: !!st.suspended,
            updated_at_ms: touched
          }
        });
      });
      const n = enqueueMany(items);
      schedule(500);
      return n;
    },

    // 日次記録をまとめて箱に入れる。
    //   list = [{ day, stats }, ...]
    // 日数分しかないので箱が膨らむ心配はない（id が日付なので重複もしない）。
    enqueueDaily(list) {
      if (!Array.isArray(list) || !list.length) return 0;
      const now = Date.now();
      const items = [];
      list.forEach(function (e) {
        if (!e || !e.day) return;
        items.push({
          id: 'daily:' + e.day, kind: 'daily', createdAt: now,
          payload: { day: e.day, stats: e.stats || {} }
        });
      });
      const n = enqueueMany(items);
      schedule(500);
      return n;
    },

    // 復習ログをまとめて箱に入れる。
    //   list = [{card_id, reviewed_at, grade, correct, elapsed_days,
    //             format, duration_ms, s_before, d_before, s_after, d_after}, ...]
    //   後半6項目は無くてもよい（無い場合は未記録=NULL として送る）
    // ログは1件=1項目なので、件数が多いと箱（localStorage）に入り切らない。
    // そのため上限を設け、超える場合は入れずに件数を知らせる。
    enqueueLogs(list, limit) {
      if (!Array.isArray(list) || !list.length) return 0;
      const cap = (typeof limit === 'number' && limit > 0) ? limit : LOG_BULK_LIMIT;
      if (list.length > cap) {
        console.warn('[VFOutbox] 復習ログ ' + list.length + '件は多すぎるため箱に入れませんでした'
          + '（上限 ' + cap + '件）。過去ログの移送は別途まとめて行う必要があります。');
        return 0;
      }
      const now = Date.now();
      const items = [];
      list.forEach(function (g) {
        if (!g || !g.card_id || !g.reviewed_at) return;
        items.push({
          id: 'log:' + g.card_id + '@' + g.reviewed_at, kind: 'log', createdAt: now,
          payload: logPayload(g)
        });
      });
      const n = enqueueMany(items);
      schedule(500);
      return n;
    },

    // インポート後は所有者の Store から差分を照合する。件数で打ち切らない。
    enqueueAllLocal() {
      const user = uid();
      if (!user || !global.VFSync?.ownsLocalData?.(user)) return null;
      global.VFSync.requestRecovery();
      return { deferred: true };
    },

    flush: flush,

    // 確認用: 箱の中身の件数をコンソールに出す
    pending() {
      const user = uid();
      const { items: box, error } = VFOutbox.queueReport();
      const by = { card: 0, log: 0, daily: 0 };
      let maxTries = 0;
      box.forEach(function (it) {
        if (by[it.kind] !== undefined) by[it.kind]++;
        if ((it.tries || 0) > maxTries) maxTries = it.tries || 0;
      });
      const out = {
        total: box.length, card: by.card, log: by.log, daily: by.daily,
        maxTries: maxTries, online: !isOffline(), loggedIn: !!user, sending: passes.has(user), error
      };
      console.log('[VFOutbox] 送信待ち ' + out.total + '件'
        + '（カード ' + out.card + ' / ログ ' + out.log + ' / 日次 ' + out.daily + '）'
        + ' 最大試行 ' + out.maxTries
        + ' 送信可能=' + (out.online && out.loggedIn ? 'はい' : 'いいえ')
        + (out.sending ? ' [送信中]' : ''));
      return out;
    },

    // 新テーブルの読み込み（cloud-sync.js の初期同期が使う）
    remote: {
      fetchCardStates: fetchCardStates,
      fetchReviewLogs: fetchReviewLogs,
      fetchDailyStats: fetchDailyStats
    }
  };

  global.VFOutbox = VFOutbox;

  // オンラインに戻ったら自動で再開する
  try {
    global.addEventListener('online', function () {
      _delay = BASE_DELAY;
      schedule(0);
    });
  } catch (e) {}

  function bindAuth() {
    const a = auth();
    if (!a) return;
    let last = activeScope;
    const changed = () => {
      const scope = syncScope();
      if (scope !== last) _delay = BASE_DELAY;
      last = scope;
      if (scope.user && VFOutbox.queueReport().items.length) schedule(1500);
    };
    if (a.onChange) a.onChange(changed);
    else changed();
  }
  if (global.VFAuth) bindAuth();
  else global.addEventListener('vfauth-ready', bindAuth, { once: true });
})(window);
