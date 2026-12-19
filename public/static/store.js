/* 学習モデル。ブラウザでは Astra の所有者別スナップショットを使用。
 * - カード記憶状態（FSRS: S, D, due, state）
 * - 復習ログ（card_id, reviewed_at, grade, elapsed_days, duration_ms, S/D前後）
 * - 設定（目標保持率, 1日上限, 出題形式, インターリービング, 入力厳格度）
 * - 統計（日次学習数）
 */
(function (global) {
  'use strict';
  // The plain VM used for arithmetic characterization supplies an in-memory map.
  // A browser must never silently fall back to the old profile.
  const storage = global.document ? global.VFVault : global.localStorage;
  const NS = 'vocaforge:';
  const K = {
    cards: NS + 'cards',     // { [cardId]: {state,stability,difficulty,due,last_review,reps,lapses,is_leech,suspended} }
    logs: NS + 'logs',       // [ {card_id, reviewed_at, grade, elapsed_days, duration_ms, s_before,d_before,s_after,d_after, correct(客観的な正誤。旧ログにはない)} ]
    settings: NS + 'settings',
    // 日次記録。1日1レコード。復習ログ(logs)とは完全に別の保存領域で、
    // logs の2万件キャップの影響を受けない（＝日次記録に上限は無い）。
    // レコードの形は DAILY_SHAPE 参照。
    daily: NS + 'daily',
    seen: NS + 'seen',       // 導入済みカードID set（新規上限管理用）
    reviewCount: NS + 'review_count', // 累計復習回数（ログ上限キャップの影響を受けない永続カウンタ）
    updatedAt: NS + 'updated_at', // ローカルデータの最終更新時刻(ms)。自動同期の新旧判定に使う
    // サーバーから最後に受け取った時刻(ms)。端末時計を検証するための基準。
    lastSeenServerTime: NS + 'last_seen_server_time',
    // 日次記録の「総数を確定させたか」の印。{ '2026-07-29': {dueTotal:1, weakTotal:1} }
    // 日次レコードの項目名は設計側で確定済みなので、確定フラグはレコードの外に持つ。
    // dueTotal が 0（その日は期限カードが1枚も無かった）でも「確定済み」を表せるようにするため
    // 値そのものでは判定しない。
    dailyFixed: NS + 'daily_fixed',
    // 「あと20件続ける」で足した、その日だけの追加復習枠。{ day:'2026-11-07', n:20 }
    // 日次レコード(DAILY_SHAPE)には入れない（項目は増やさない）。端末ローカル専用で同期しない。
    // 日付が変わると自然に無効になる（読み出し側が day を比べる）。
    reviewExtra: NS + 'review_extra'
  };

  // ---- 日次記録のスキーマ ----
  // 項目名は設計側で確定済み。増やしたり改名したりしない。
  // 旧版の answered / correct / typedAnswered / typedCorrect / sessions /
  // sessions80 / relearned は廃止項目なので復活させない
  // （「解答回数」系の数字は報酬計算に一切使わない方針）。
  // 例外: studyMs（勉強時間）は、既存の日次同期にそのまま乗せるために後から1項目だけ足した
  // （2026-11 勉強時間計測）。報酬計算には使わない。
  const DAILY_SHAPE = {
    // ── 既存（そのまま）
    new: 0,              // 新規に開いた枚数
    review: 0,           // 復習した枚数

    // ── 勉強時間（study-timer.js が書く。その日の累計ミリ秒）
    studyMs: 0,

    // ── 期限カード（ミッション 1・2・3・4・5・8 と報酬計算の中核）
    dueTotal: 0,         // その日の期限カード総数。その日の最初に確定させ、以後変えない
    dueDone: 0,          // うち消化した枚数
    dueCorrect: 0,       // うち客観的に正解した枚数

    // ── 新規カード（ミッション 6・7）
    newFirstPassed: 0,   // 新規カードが初回復習を突破した数

    // ── セッション（ミッション 5）
    sessionStarts: [],   // [{ startedAt: ISO文字列, dueDone: 数 }, ...]

    // ── 弱点（ミッション 9）
    weakTotal: 0,        // その日の弱点対象カード数
    weakDone: 0,         // うち消化した数

    // ── カテゴリ（ミッション 10）
    categories: [],      // ["語根:身体", "単語:Section 3", ...] 重複なし

    // ── テーマ別の成績（素材ステージのブースト判定用）
    themes: {},          // { "身体": { done: 5, correct: 4 }, ... }

    // ── ゲーム版で使う枠（学習版では常に 0。UIには出さない）
    game: {
      stageClears: 0,    // 素材ステージのクリア回数
      bossChallenges: 0, // ボス挑戦の回数
      upgrades: 0,       // キャラまたは武器の強化を実行した回数
      dispatches: 0      // 「遊学」に出した回数
    }
  };

  // オフライン学習を信じる上限（72時間）。これより古い時刻は 72時間前に丸める。
  const OFFLINE_TRUST_MS = 72 * 60 * 60 * 1000;

  // 旧レコード（new/review しか無い）を現行スキーマへ広げる。
  // 足りない項目は 0 / [] / {} で埋めるだけ。過去分の遡り補完はしない（遡れない）。
  function normalizeDaily(rec) {
    const src = (rec && typeof rec === 'object' && !Array.isArray(rec)) ? rec : {};
    const num = (v) => (typeof v === 'number' && isFinite(v)) ? v : 0;
    const g = (src.game && typeof src.game === 'object' && !Array.isArray(src.game)) ? src.game : {};
    const out = {
      new: num(src.new),
      review: num(src.review),
      studyMs: Math.max(0, num(src.studyMs)),
      dueTotal: num(src.dueTotal),
      dueDone: num(src.dueDone),
      dueCorrect: num(src.dueCorrect),
      newFirstPassed: num(src.newFirstPassed),
      sessionStarts: Array.isArray(src.sessionStarts)
        ? src.sessionStarts.filter(x => x && typeof x === 'object' && !Array.isArray(x))
            .map(x => ({ startedAt: String(x.startedAt || ''), dueDone: num(x.dueDone) }))
        : [],
      weakTotal: num(src.weakTotal),
      weakDone: num(src.weakDone),
      categories: Array.isArray(src.categories)
        ? src.categories.filter(c => typeof c === 'string')
        : [],
      themes: {},
      game: {
        stageClears: num(g.stageClears),
        bossChallenges: num(g.bossChallenges),
        upgrades: num(g.upgrades),
        dispatches: num(g.dispatches)
      }
    };
    // themes: { テーマ名: {done, correct} }
    if (src.themes && typeof src.themes === 'object' && !Array.isArray(src.themes)) {
      Object.keys(src.themes).forEach(name => {
        const t = src.themes[name];
        if (!t || typeof t !== 'object' || Array.isArray(t)) return;
        out.themes[name] = { done: num(t.done), correct: num(t.correct) };
      });
    }
    // categories は重複なし
    const uniq = [];
    out.categories.forEach(c => { if (uniq.indexOf(c) === -1) uniq.push(c); });
    out.categories = uniq;
    return out;
  }

  // 日次レコード1件ぶんのマージ（同期・手動インポート共通）。
  // 数値は「大きい方」（その日の累計スナップショットなので加算してはいけない）。
  // 配列/オブジェクトの項目は Math.max が使えないので項目ごとに規則を決める。
  function mergeDailyRec(aRaw, bRaw) {
    const a = normalizeDaily(aRaw), b = normalizeDaily(bRaw);
    const out = {};
    ['new', 'review', 'studyMs', 'dueTotal', 'dueDone', 'dueCorrect',
      'newFirstPassed', 'weakTotal', 'weakDone'].forEach(k => {
      out[k] = Math.max(a[k], b[k]);
    });
    // sessionStarts: startedAt をキーに和集合。同じ startedAt は dueDone の大きい方。
    const byStart = Object.create(null);
    const order = [];
    a.sessionStarts.concat(b.sessionStarts).forEach(s => {
      if (!s.startedAt) return;
      if (!(s.startedAt in byStart)) { byStart[s.startedAt] = s.dueDone; order.push(s.startedAt); }
      else if (s.dueDone > byStart[s.startedAt]) byStart[s.startedAt] = s.dueDone;
    });
    order.sort();
    out.sessionStarts = order.map(key => ({ startedAt: key, dueDone: byStart[key] }));
    // categories: 和集合（重複なし）
    out.categories = a.categories.slice();
    b.categories.forEach(c => { if (out.categories.indexOf(c) === -1) out.categories.push(c); });
    // themes: テーマごとに done / correct の大きい方
    out.themes = {};
    Object.keys(a.themes).concat(Object.keys(b.themes)).forEach(name => {
      if (out.themes[name]) return;
      const ta = a.themes[name] || { done: 0, correct: 0 };
      const tb = b.themes[name] || { done: 0, correct: 0 };
      out.themes[name] = { done: Math.max(ta.done, tb.done), correct: Math.max(ta.correct, tb.correct) };
    });
    // game: キーごとに大きい方
    out.game = {};
    Object.keys(a.game).forEach(k => { out.game[k] = Math.max(a.game[k], b.game[k]); });
    return out;
  }

  // ---- 時刻の扱い（B-5: オフライン学習を上限付きで信じる）----
  // 端末の時計はそのまま信じない。サーバーから最後に受け取った時刻
  // （lastSeenServerTime）を「実時間はこれ以降である」という基準として持ち、
  // ・基準より未来の時刻を持つセッションは捨てる
  // ・72時間より古いものは 72時間前に丸める
  // という2点だけをここで担保する（報酬計算そのものはサーバー側）。
  function serverTimeRef() { return load(K.lastSeenServerTime, 0) || 0; }

  // 記録時点で使う「信頼できる現在時刻」。
  // 端末時計が基準より過去に戻っていたら基準を採用する。
  function trustedNow(now) {
    const dev = (typeof now === 'number' && isFinite(now)) ? now : Date.now();
    const srv = serverTimeRef();
    return (srv && dev < srv) ? srv : dev;
  }

  // セッション開始時刻の検証と丸め。戻り値: 採用する ms、または null（捨てる）。
  function normalizeSessionTime(startedAtMs, now) {
    if (typeof startedAtMs !== 'number' || !isFinite(startedAtMs)) return null;
    const ref = trustedNow(now);
    // 未来の開始時刻はあり得ない（端末時計を先に進めた記録）→ 捨てる
    if (startedAtMs > ref + 5 * 60 * 1000) return null;
    // 72時間より古いものは 72時間前に丸める（オフライン分をまとめて送るとき）
    const floor = ref - OFFLINE_TRUST_MS;
    return (startedAtMs < floor) ? floor : startedAtMs;
  }

  const DEFAULT_SETTINGS = {
    requestRetention: 0.9,
    newPerDay: 20,
    reviewPerDay: 200,
    reviewCapEnabled: true, // 1日の復習上限を使うか。falseなら期限が来たカードを全部出す（長く休んだ後は1日目に大量に出る）
    interleave: true,
    onScreenKeyboard: true, // 記入式でアプリ内の画面キーボードを使う（タッチ端末のみ。PCなど物理キーボードの端末では無効）
    formats: { 'mc-ej': true, 'mc-je': true, 'type-je': true, 'cloze': true }, // 有効な出題形式（cloze=例文穴埋め・復習用）
    leechThreshold: 8,     // 旧設定（間違い回数での判定用）。現在は未使用。リーチは FSRS.isLeech() で判定する
    sectionNewLimit: 50, // セクション明示選択時の1回あたり新規カード数（下限10）
    wordDataset: 'target1900', // 単語DB: 'target1900'(1900語) | 'full'(発音/品詞/例文付き) | 'leap'
    phraseDataset: 'target1000', // 熟語DB: 'target1000'(1000熟語) | 'full'(2606熟語・補足/例文付き)
    studyTimeAskOnReturn: false // 勉強時間: 20秒以上離れて戻ったとき「再開」ウィンドウを出すか。既定は出さない（離れた時間は数えず、そのまま再開）
  };

  function load(key, fallback) {
    if (global.document) return storage.read(key, fallback);
    const v = storage.getItem(key);
    return v === null ? fallback : JSON.parse(v);
  }

  let _suspendDirty = false;
  function save(key, val) {
    if (global.document) return storage.write(key, val, !_suspendDirty);
    storage.setItem(key, JSON.stringify(val));
    if (!_suspendDirty) storage.setItem(K.updatedAt, JSON.stringify(Date.now()));
  }
  function loadLogs() { return load(K.logs, []); }
  function saveLogs(logs) { save(K.logs, logs); }
  function cloudWrite(key, id, value) { storage.writeRow(key, id, value); }
  function saveDay(day, rec, all) {
    if (storage.cloud) return cloudWrite(K.daily, day, rec);
    all[day] = rec;
    save(K.daily, all);
  }
  function updateDay(now, updater, operation) {
    const day = todayStr(now);
    const all = storage.cloud ? null : load(K.daily, {});
    const rec = normalizeDaily(storage.cloud ? storage.readRow(K.daily, day) : all[day]);
    if (storage.cloud && operation) storage.command({ ...operation, day });
    updater(rec);
    saveDay(day, rec, all);
    return rec;
  }

  function todayStr(now) {
    const d = new Date(now || Date.now());
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  }

  // 復習の「期限」は日単位で判定する（その日の終わりまでに期日が来るカードは、その日の復習対象）。
  // 保存している due（ミリ秒）は変えない。判定のときだけ、ローカル日付の翌日0時を上限にする。
  //   対象: card.due < dueLimit(now)   ※ 「期日の日付 <= 今日」と同じ意味
  // 理由: 保存 due は「復習した時刻 + 間隔日」なので、前日の夜に解いたカードは翌日の朝にはまだ未到来になり、
  //   復習が1日ずれて遅れる。日単位にそろえると、期限超過が減り、想起確率も上がる（シミュレーション：
  //   超過 0.24→0.00 日 / 0.47→0.12 日 / 0.56→0.22 日、想起確率 +1〜2pt、復習は 1日あたり +2〜3%）。
  // 1分後に再出題する「もう一度」(due = now + 60秒) は、どの判定でも当日中に期限が来るので結果は変わらない。
  function dueLimit(now) {
    const d = new Date(now || Date.now());
    return new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1).getTime();
  }

  // 端末の履歴を直接書き換えず、学習モデルでのみ旧IDの別名を引く。
  let aliases = Object.create(null);
  function cardTouchedAt(c) {
    if (!c || typeof c !== 'object') return 0;
    const u = Number(c.updated_at_ms);
    if (isFinite(u) && u > 0) return u;
    const l = Number(c.last_review);
    return (isFinite(l) && l > 0) ? l : 0;
  }
  const Store = {
    K,
    // ---- 設定 ----
    getSettings() {
      return Object.assign({}, DEFAULT_SETTINGS, load(K.settings, {}),
        { formats: Object.assign({}, DEFAULT_SETTINGS.formats, (load(K.settings, {}).formats || {})) });
    },
    setSettings(patch) {
      const s = Object.assign(this.getSettings(), patch);
      if (global.document) storage.write(K.settings, s, true, Object.keys(patch));
      else save(K.settings, s);
      return s;
    },
    // 保存されている設定そのまま（既定値を混ぜない）。
    // エクスポート／user_data への保存が送るのと同じ内容なので、
    // 「サーバーの設定と変わったか」を比べるのに使う。
    getStoredSettings() { return load(K.settings, {}); },

    // ---- カード状態 ----
    getAllCards() { return load(K.cards, {}); },
    getCard(id) { return (storage.cloud ? storage.readRow(K.cards, id) : this.getAllCards()[id]) || null; },
    setCard(id, state) {
      if (storage.cloud) return cloudWrite(K.cards, id, state);
      const all = this.getAllCards();
      all[id] = state;
      save(K.cards, all);
    },

    // ---- 復習ログ ----
    getLogs() {
      return loadLogs().slice(-20000).map(log => aliases[log.card_id]
        ? { ...log, card_id: aliases[log.card_id] } : { ...log });
    },
    // 累計復習回数（キャップ削除後も正確な総数を保つ）
    getReviewCount() {
      // 既存ユーザーの移行: カウンタ未初期化（またはログ数未満）なら現ログ数を下限とする
      return Math.max(load(K.reviewCount, 0) || 0, loadLogs().length);
    },
    addLog(entry, eventId) {
      if (storage.cloud) return storage.appendLog(entry, eventId);
      const logs = loadLogs().slice();
      // 累計カウンタ更新（キャップ前に確定させる）
      const cnt = Math.max(load(K.reviewCount, 0) || 0, logs.length) + 1;
      save(K.reviewCount, cnt);
      logs.push(global.document ? { ...entry, eventId: eventId ?? crypto.randomUUID() } : entry);
      // 全履歴を保持。最適化には従来通り直近2万件を渡す。
      saveLogs(logs);
    },

    // ---- 日次カウンタ ----
    // 読み出しは必ず normalizeDaily() を通すので、new/review しか無い旧レコードでも
    // 現行スキーマ（不足項目は 0 / [] / {}）で返る。過去分の遡り補完はしない。
    getDaily(now) {
      const day = todayStr(now);
      return normalizeDaily(storage.cloud ? storage.readRow(K.daily, day) : load(K.daily, {})[day]);
    },
    // 既存の呼び出し元（session-answer.js）互換のためシグネチャ・挙動は変えない。
    incDaily(kind, now) {
      if (storage.cloud) return updateDay(now, rec => { rec[kind] = (rec[kind] || 0) + 1; });
      const all = load(K.daily, {});
      const t = todayStr(now);
      if (!all[t]) all[t] = { new: 0, review: 0 };
      all[t][kind] = (all[t][kind] || 0) + 1;
      save(K.daily, all);
    },
    getDailyHistory() {
      const all = load(K.daily, {});
      const out = {};
      Object.keys(all).forEach(d => { out[d] = normalizeDaily(all[d]); });
      return out;
    },
    // 生のまま（マイグレーションや同期の内部用）
    getDailyRaw() { return load(K.daily, {}); },

    // ---- 追加復習枠（上限到達後のボタン用・ローカル専用）----
    // save() を通さない＝更新時刻を進めず、クラウド同期の対象にもしない。
    getReviewExtra(now) {
      try {
        const v = load(K.reviewExtra, null);
        if (v && v.day === todayStr(now) && v.n > 0) return v.n | 0;
      } catch (e) {}
      return 0;
    },
    addReviewExtra(n, now) {
      const next = this.getReviewExtra(now) + Math.max(0, n | 0);
      save(K.reviewExtra, { day: todayStr(now), n: next });
      return next;
    },

    // ---- 日次記録の更新（新項目用）----
    // incDaily() は壊さず、新項目はこちらで書く。
    // updater(rec) の中で rec を書き換える。rec は normalizeDaily 済み。
    updateDaily(now, updater) {
      return updateDay(now, updater);
    },

    // 「その日の総数をもう確定させたか」の印。dueTotal が 0 の日
    // （期限カードが1枚も無かった日）も確定済みとして扱えるようにする。
    _dailyFixed(field, now) {
      const day = todayStr(now);
      const flags = storage.cloud ? storage.readRow(K.dailyFixed, day) : load(K.dailyFixed, {})[day];
      return Boolean(flags?.[field]);
    },
    _markDailyFixed(field, now) {
      if (storage.cloud) {
        const day = todayStr(now);
        const flags = storage.readRow(K.dailyFixed, day);
        return storage.writeRow(K.dailyFixed, day, { ...flags, [field]: 1 }, false);
      }
      const all = load(K.dailyFixed, {});
      const t = todayStr(now);
      if (!all[t]) all[t] = {};
      all[t][field] = 1;
      // 古い印は残さない（当日と前日ぶんだけ持つ）
      const keep = {};
      keep[t] = all[t];
      const y = todayStr((typeof now === 'number' ? now : Date.now()) - 86400000);
      if (all[y]) keep[y] = all[y];
      _suspendDirty = true;   // 印は同期対象ではない
      try { save(K.dailyFixed, keep); } finally { _suspendDirty = false; }
    },

    // 期限カード総数。★その日の最初に見た時点で確定させ、後から一切増やさない。
    // 「新規を開くほど全消化が遠のく」逆転を防ぐため、新規カードの初回復習は
    // ここに足さない（newFirstPassed だけで数える）。
    setDailyDueTotal(n, now) {
      if (this._dailyFixed('dueTotal', now)) return null;   // 既に確定済み → 絶対に変えない
      const total = (typeof n === 'number' && isFinite(n) && n > 0) ? Math.floor(n) : 0;
      const rec = updateDay(now, r => {
        if (r.dueTotal > 0) return;   // 他端末から同期された値があれば尊重する
        r.dueTotal = total;
      }, { kind: 'baseline', dueTotal: total });
      this._markDailyFixed('dueTotal', now);
      return rec;
    },
    // 期限カードを1枚消化した。correct は「入力/選択した答えが合っていたか」の
    // 客観判定のみを渡すこと（FSRSのボタン=もう一度/難しい/できた/簡単 は混ぜない）。
    incDailyDueDone(correct, now) {
      return this.updateDaily(now, rec => {
        rec.dueDone += 1;
        if (correct) rec.dueCorrect += 1;
      });
    },
    // 新規カードが初回復習を突破した
    incDailyNewFirstPassed(now) {
      return this.updateDaily(now, rec => { rec.newFirstPassed += 1; });
    },

    // 弱点対象カード数（こちらもその日の最初に確定させ、後から変えない）
    setDailyWeakTotal(n, now) {
      if (this._dailyFixed('weakTotal', now)) return null;
      const total = (typeof n === 'number' && isFinite(n) && n > 0) ? Math.floor(n) : 0;
      const rec = updateDay(now, r => {
        if (r.weakTotal > 0) return;
        r.weakTotal = total;
      }, { kind: 'baseline', weakTotal: total });
      this._markDailyFixed('weakTotal', now);
      return rec;
    },
    incDailyWeakDone(now) {
      return this.updateDaily(now, rec => { rec.weakDone += 1; });
    },

    // カテゴリ（ミッション10「異なるカテゴリ2種類以上」判定用）。重複は入れない。
    addDailyCategory(category, now) {
      if (typeof category !== 'string' || !category) return null;
      return this.updateDaily(now, rec => {
        if (rec.categories.indexOf(category) === -1) rec.categories.push(category);
      });
    },
    // テーマ別成績（素材ステージのブースト判定用）。語根カードのみ呼ぶ。
    // correct は客観判定（ボタンではない）。
    addDailyTheme(theme, correct, now) {
      if (typeof theme !== 'string' || !theme) return null;
      return this.updateDaily(now, rec => {
        const t = rec.themes[theme] || (rec.themes[theme] = { done: 0, correct: 0 });
        t.done += 1;
        if (correct) t.correct += 1;
      });
    },

    // セッション記録。dueDone が 1 以上のセッションだけ入れる
    // （開いただけで何も消化しなかったセッションは記録しない）。
    // startedAtMs はサーバー基準時刻で検証し、未来なら捨て、72時間より古ければ丸める。
    addDailySession(startedAtMs, dueDone, now) {
      const done = (typeof dueDone === 'number' && isFinite(dueDone)) ? Math.floor(dueDone) : 0;
      if (done < 1) return null;                        // 消化ゼロは記録しない
      const ms = normalizeSessionTime(startedAtMs, now);
      if (ms === null) return null;                     // 未来の時刻 → 捨てる
      const startedAt = new Date(ms).toISOString();
      return this.updateDaily(now, rec => {
        const hit = rec.sessionStarts.filter(s => s.startedAt === startedAt)[0];
        if (hit) { if (done > hit.dueDone) hit.dueDone = done; return; }
        rec.sessionStarts.push({ startedAt, dueDone: done });
      });
    },
    // 保存済みの sessionStarts を現在のサーバー基準時刻で再検証する。
    // オフラインで貯まった分をまとめて送る直前に呼ぶ想定。
    // ・基準より未来の時刻 → 捨てる
    // ・72時間より古い時刻 → 72時間前に丸める
    reconcileDailySessions(now) {
      const all = load(K.daily, {});
      const days = Object.keys(all);
      if (!days.length) return 0;
      const ref = trustedNow(now);
      const floorMs = ref - OFFLINE_TRUST_MS;
      let changed = 0;
      days.forEach(day => {
        const rec = normalizeDaily(all[day]);
        if (!rec.sessionStarts.length) { all[day] = rec; return; }
        const kept = [];
        rec.sessionStarts.forEach(s => {
          const ms = Date.parse(s.startedAt);
          if (!isFinite(ms)) { changed++; return; }                 // 壊れた時刻 → 捨てる
          if (ms > ref + 5 * 60 * 1000) { changed++; return; }      // 未来 → 捨てる
          if (ms < floorMs) {                                      // 古すぎ → 72時間に丸める
            kept.push({ startedAt: new Date(floorMs).toISOString(), dueDone: s.dueDone });
            changed++;
            return;
          }
          kept.push(s);
        });
        rec.sessionStarts = kept;
        all[day] = rec;
      });
      if (changed) save(K.daily, all);
      return changed;
    },

    // ---- 勉強時間（日次記録の studyMs）----
    // 加算だけを行う。同期の合体は mergeDailyRec で「大きい方」（その日の累計スナップショット）。
    addStudyMs(ms, now) {
      const add = (typeof ms === 'number' && isFinite(ms)) ? Math.round(ms) : 0;
      if (add <= 0) return this.getDaily(now);
      return updateDay(now, rec => { rec.studyMs += add; }, { kind: 'study', ms: add });
    },
    getStudyMs(now) { return this.getDaily(now).studyMs; },
    // now を含む直近 days 日（既定7日）の合計ミリ秒
    getStudyMsRecent(days, now) {
      const n = (typeof days === 'number' && days > 0) ? Math.floor(days) : 7;
      const base = (typeof now === 'number' && isFinite(now)) ? now : Date.now();
      const all = load(K.daily, {});
      let sum = 0;
      for (let i = 0; i < n; i++) sum += normalizeDaily(all[todayStr(base - i * 86400000)]).studyMs;
      return sum;
    },

    // ---- ゲーム版で使う枠（学習版では常に 0。UIには出さない）----
    // 読み書きできる器だけ用意しておく。
    getDailyGame(now) { return this.getDaily(now).game; },
    incDailyGame(kind, n, now) {
      if (!(kind in DAILY_SHAPE.game)) return null;
      const add = (typeof n === 'number' && isFinite(n)) ? Math.floor(n) : 1;
      return this.updateDaily(now, rec => { rec.game[kind] += add; });
    },

    // ---- サーバー基準時刻（端末時計を信じないための基準）----
    getLastSeenServerTime() { return serverTimeRef(); },
    setLastSeenServerTime(ms) {
      if (typeof ms !== 'number' || !isFinite(ms) || ms <= 0) return;
      if (ms <= serverTimeRef()) return;   // 基準は巻き戻さない
      _suspendDirty = true;                // 同期のトリガーにはしない
      try { save(K.lastSeenServerTime, ms); } finally { _suspendDirty = false; }
    },
    OFFLINE_TRUST_MS,

    // ---- カードIDマイグレーション ----
    // mapping: { oldId: newId }。cards / seen / logs の ID を付け替える。
    // 旧IDと新IDの両方に進捗がある場合は last_review が新しい方を残す。
    canonicalCloudBackup(data) {
      const result = structuredClone(data);
      if (!Object.keys(result.cards).some(id => id.startsWith('wf-')) &&
          !Object.keys(result.seen).some(id => id.startsWith('wf-')) &&
          !result.logs.some(log => log.card_id.startsWith('wf-'))) return result;
      const words = global.__VFApp?.DATA?.wordsFull;
      if (!words) throw new Error('旧単語IDを確認するため、全部版の語彙を読み込んでください。');
      const mapping = Object.fromEntries(words.filter(word => !word.id.startsWith('wf-'))
        .map(word => ['wf-' + word.no, word.id]));
      for (const [oldId, id] of Object.entries(mapping)) {
        const old = result.cards[oldId];
        if (old) {
          if (!result.cards[id] || (old.last_review || 0) > (result.cards[id].last_review || 0))
            result.cards[id] = old;
          delete result.cards[oldId];
        }
        if (oldId in result.seen) {
          result.seen[id] = Math.max(result.seen[id] ?? 0, result.seen[oldId]);
          delete result.seen[oldId];
        }
      }
      result.logs = result.logs.map(log => mapping[log.card_id] ? { ...log, card_id: mapping[log.card_id] } : log);
      return result;
    },
    migrateCardIds(mapping) {
      if (storage.cloud) return 0; // Cloud migration is part of explicit recovery.
      const ids = Object.keys(mapping);
      if (!ids.length) return 0;
      let moved = 0;
      const cards = this.getAllCards();
      for (const oldId of ids) {
        const newId = mapping[oldId];
        if (!cards[oldId]) continue;
        const oldC = cards[oldId], newC = cards[newId];
        if (!newC || (oldC.last_review || 0) > (newC.last_review || 0)) {
          cards[newId] = oldC;
        }
        delete cards[oldId];
        moved++;
      }
      if (moved) save(K.cards, cards);
      const seen = load(K.seen, {});
      let seenMoved = false;
      for (const oldId of ids) {
        if (oldId in seen) {
          const newId = mapping[oldId];
          if (!(newId in seen) || seen[oldId] > seen[newId]) seen[newId] = seen[oldId];
          delete seen[oldId];
          seenMoved = true;
        }
      }
      if (seenMoved) save(K.seen, seen);
      aliases = Object.assign(Object.create(null), mapping);
      return moved;
    },
    // 進捗の中に prefix で始まる ID があるか（マイグレーション要否の判定用）
    hasCardIdPrefix(prefix) {
      const cards = this.getAllCards();
      for (const id in cards) if (id.indexOf(prefix) === 0) return true;
      const seen = load(K.seen, {});
      for (const id in seen) if (id.indexOf(prefix) === 0) return true;
      return loadLogs().some(x => x.card_id.startsWith(prefix));
    },

    // ---- 既出（導入済み）管理 ----
    getSeen() { return load(K.seen, {}); },
    markSeen(id) {
      if (storage.cloud) {
        const at = Date.now();
        storage.command({ kind: 'seen', at, patch: { [id]: at } });
        return cloudWrite(K.seen, id, at);
      }
      const s = this.getSeen();
      s[id] = Date.now();
      save(K.seen, s);
    },

    // ---- 連続学習日数 ----
    streak() {
      const all = this.getDailyHistory();
      let count = 0;
      const d = new Date();
      const keyOf = x => x.getFullYear() + '-' + String(x.getMonth() + 1).padStart(2, '0') + '-' + String(x.getDate()).padStart(2, '0');
      // 弱点ドリルだけの日も学習した日として数える（ドリルは review に数えないため weakDone も見る）
      const active = r => !!r && (r.new + r.review + r.weakDone) > 0;
      // 今日まだ解いていなくても、昨日までの連続は切らない（朝に0と出ないように）
      if (!active(all[keyOf(d)])) d.setDate(d.getDate() - 1);
      while (active(all[keyOf(d)])) { count++; d.setDate(d.getDate() - 1); }
      return count;
    },

    // ---- 全体統計 ----
    stats(allCardIds) {
      const cards = this.getAllCards();
      let nNew = 0, nLearning = 0, nReview = 0, nMature = 0, nLeech = 0;
      const total = allCardIds.length;
      allCardIds.forEach(id => {
        const c = cards[id];
        if (!c || c.state === 'new') { nNew++; return; }
        // 保存済みの is_leech は旧判定（間違い回数）の古い値が残るので、FSRS 状態から数える
        if (FSRS.isLeech(c)) nLeech++;
        if (c.state === 'relearning') { nLearning++; return; }
        if (c.stability >= 21) nMature++; else nReview++;
      });
      const logs = this.getLogs();
      // 直近保持率: 直近200回の「復習」で、思い出せた（Again 以外）割合。
      //  - FSRS・Anki の「保持率」と同じ定義（成功 = grade > 1。Hard は思い出せた側）。設定の目標保持率と比べられる
      //  - 復習 = すでに学んだカード（s_before > 0）を、1日以上あけて答えたもの。
      //    新規の初回の解答と、同じ日の再出題（Again の出し直しなど）は、含めない
      //  - 数が少ないと 0% や 100% にぶれるので、10回未満は出さない
      const reviews = logs.filter(l => (l.s_before || 0) > 0 && (l.elapsed_days || 0) >= 1).slice(-200);
      const recalled = reviews.filter(l => l.grade > 1).length;
      const retention = reviews.length >= 10 ? Math.round(recalled / reviews.length * 100) : null;
      return {
        total, learned: total - nNew, nNew, nLearning, nReview, nMature, nLeech,
        retention, totalReviews: this.getReviewCount(), streak: this.streak()
      };
    },

    todayStr,
    dueLimit,

    // ---- ローカル最終更新時刻（自動同期の新旧判定用）----
    getUpdatedAt() { return load(K.updatedAt, 0) || 0; },
    mergeDailyStatsRows(remoteDaily) {
      const isObj = v => v && typeof v === 'object' && !Array.isArray(v);
      const rd = isObj(remoteDaily) ? remoteDaily : {};
      const ld = load(K.daily, {});
      const before = JSON.stringify(ld);
      const out = {};
      const mismatches = [];
      const days = Object.keys(ld);
      Object.keys(rd).forEach(d => { if (!(d in ld)) days.push(d); });
      days.forEach(day => {
        const a = ld[day], b = rd[day];
        if (a && b) {
          const na = normalizeDaily(a), nb = normalizeDaily(b);
          if (na.dueTotal !== nb.dueTotal) {
            mismatches.push({ day: day, local: na.dueTotal, remote: nb.dueTotal });
          }
        }
        out[day] = mergeDailyRec(a, b);
      });
      const after = JSON.stringify(out);
      _suspendDirty = true;
      try { save(K.daily, out); } finally { _suspendDirty = false; }
      return { days: Object.keys(out).length, changed: before !== after, mismatches: mismatches };
    },

    // 1日分の日次レコードを合体する規則を外へ出したもの（outbox.js が使う）。
    // 保存はしない。純粋な計算。
    mergeDailyRecord(a, b) { return mergeDailyRec(a, b); },

    cardTouchedAt(c) { return cardTouchedAt(c); },
    getAllDaily() {
      const src = load(K.daily, {});
      return Object.fromEntries(Object.keys(src).map(k => [k, normalizeDaily(src[k])]));
    },
    exportData() { return storage.backup(); }
  };
  global.Store = Store;
})(window);
