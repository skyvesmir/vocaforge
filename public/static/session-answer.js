/* 解答処理（session.js から切り出し／内容は無変更）
 * - 採点結果を FSRS に受け渡し
 * - Store への書き込み（カード状態 / ログ / 日次カウンタ）
 * - セッション集計の更新と次カードへの遷移
 *
 * 外部からの入口はこの1つ: window.__VFSession.applyGrade(card, q, grade, correct)
 */
(function () {
  'use strict';
  const VF = window.VF;
  const ns = (window.__VFSession = window.__VFSession || {});
  // 遅延解決ブリッジ: nextCard は session.js（後読み込み）で定義される
  function nextCard() { return ns.nextCard.apply(null, arguments); }
  // 弱点ドリルで「もう一度」にしたカードを、何枚あとに再出題するか
  const DRILL_AGAIN_GAP = 3;

  async function applyGrade(card, q, grade, correct) {
    const session = VF.STATE.session;
    const question = session?.current;
    if (!question || question.q !== q || question.card !== card || question.saving) return;
    question.saving = true;
    const app = document.getElementById('app');
    app.inert = true;
    try {
      VFVault.batch(() => {
        const before = Store.getCard(card.id) || { state: 'new', stability: 0, difficulty: 0, reps: 0, lapses: 0 };
        const now = Date.now();
        const eventId = VFVault.cloud
          ? VFVault.command(answerCommand(session, card, q, grade, correct, before, now)) : undefined;
        persistAnswer(card, q, grade, correct, before, now, eventId);
      });
      await VFVault.settled();
    } catch {
      VFVault.stop('解答を保存できません。空き容量を確認し、再読み込み後に記録を確認してください。');
      return;
    } finally { app.inert = false; }
    if (VF.STATE.session === session && session.current === question) advance(session, card, q, grade, correct);
  }

  function answerCommand(session, card, q, grade, correct, before, now) {
    const op = {
      kind: 'answer', at: now, cardId: card.id, grade, correct: !!correct,
      format: q.format, judge: q.judge || null, duration: now - session.current.shownAt,
      weak: session.deck === 'weak', startedAt: session.startTs, offset: new Date(now).getTimezoneOffset(),
      sessionId: (session.cloudSessionId ??= crypto.randomUUID()),
      before: before.reps || 0, retention: session.settings.requestRetention
    };
    const data = window.__VFApp;
    if (card.deck === 'etym') op.dataset = 'etym';
    if (data && card.deck === 'words') {
      op.dataset = data.useLeapWords() ? 'leap' : (data.useFullWords() ? 'full' : 'target1900');
    }
    if (data && card.deck === 'phrases') op.dataset = data.useFullPhrases() ? 'full' : 'target1000';
    const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    if (zone) op.zone = zone;
    return op;
  }

  function persistAnswer(card, q, grade, correct, before, now, eventId) {
    const s = VF.STATE.session;
    if (s._keyHandler) { document.removeEventListener('keydown', s._keyHandler); s._keyHandler = null; }

    // 弱点集中モードは「ドリル」であって復習スケジュールではない。
    // 期限に関係なく苦手カードを連続で出すモードなので、ここでの出来／不出来を
    // FSRS に入れると、まだ覚えていないカードの間隔が伸びたり、
    // 難易度・安定度が実際の記憶状態とズレたりする。
    // そのため、このモードでは FSRS のスケジューリングと最適化用ログを書かない。
    //   反映しない: stability / difficulty / due / state / last_review / 最適化ログ
    //   反映する  : reps / lapses（回数の記録）
    // リーチ判定は FSRS の状態（reps と stability）で決まる（FSRS.isLeech）。
    // ドリルでは stability を動かさないので、ドリルの解答でリーチから外れることはない。
    // リーチから外れるのは、通常の復習で安定度が伸びたとき。
    const isWeakDrill = s.deck === 'weak';

    const scheduler = eventId && !isWeakDrill
      ? VFCloudFSRS.forAnswer(eventId, Date, FSRS.getWeights()) : FSRS;
    const res = scheduler.schedule(before, grade, s.settings.requestRetention, now);

    const reps = (before.reps || 0) + 1;
    const lapses = (before.lapses || 0) + (grade === 1 ? 1 : 0);

    const newState = isWeakDrill
      // 弱点ドリル: FSRS が決める4項目（state/stability/difficulty/due）と
      // last_review は before のまま据え置き、回数系だけ更新する。
      ? {
        state: before.state, stability: before.stability, difficulty: before.difficulty,
        due: before.due, last_review: before.last_review,
        reps, lapses,
        deck: card.deck, group: card.group,
        first_day: before.first_day,
        // last_review を据え置くので、cardTouchedAt() が「古いカード」と誤判定してしまう
        // （updated_at_ms が無いと last_review で代用する仕様のため）。
        // そのままだと同期のマージで reps/lapses の更新がサーバー側の値に負けて消える。
        // 触った時刻を明示して、手元の更新が正しく勝つようにする。
        updated_at_ms: now
      }
      : {
        state: res.state, stability: res.stability, difficulty: res.difficulty,
        due: res.due, last_review: res.last_review,
        reps, lapses,
        deck: card.deck, group: card.group,
        // 初めて解いた日（リーチの初日除外に使う）。新規カードの最初の解答で記録し、あとは引き継ぐ
        first_day: before.first_day || (before.state === 'new' ? FSRS.dayStr(now) : undefined)
      };
    // リーチ判定は更新後の FSRS 状態（reps / stability）から決める。
    newState.is_leech = FSRS.isLeech(newState);
    Store.setCard(card.id, newState);

    // ログ（FSRS最適化用フル情報）
    // 弱点ドリルの解答は optimizer.js の学習データに混ぜない。
    // 期限を無視した出題なので elapsed_days が実際の記憶間隔を表さず、
    // これを含めるとパラメータ推定が歪む。
    if (!isWeakDrill) {
      Store.addLog({
        card_id: card.id, reviewed_at: now, grade,
        format: q.format,
        elapsed_days: res.elapsed_days,
        // 入力または選択した答えが合っていたか（客観的な判定）。grade は自己評価で上書きできるので、別に残す。
        // 上のサーバー送信分（payload.log.correct）と同じ名前・同じ値。別の端末から引いたログも、この名前で入る
        correct: !!correct,
        // 記入の判定（ok / close(おしい) / confused(混同) / wrong）。選択式は入らない。ローカルのログだけに残す
        judge: q.judge || null,
        duration_ms: now - s.current.shownAt,
        s_before: before.stability || 0, d_before: before.difficulty || 0,
        s_after: res.stability, d_after: res.difficulty
      }, eventId);
    }

    // 日次カウンタ（既存。壊さない）
    // new / review は「その日そのカードを初めて解いた」ときだけ数える。
    // 同じ日の2回目以降（Again の再出題など）と、弱点ドリルの解答は数えない。
    // 数えると「失敗するほど今日の復習枠が減る」「期限を消化していないのに dueDone が増える」ため。
    // （最適化用ログ・FSRS の更新は従来どおり全解答を記録する）
    const wasNew = before.state === 'new' || before.state == null;
    const answeredToday = !!(before.last_review && Store.todayStr(before.last_review) === Store.todayStr(now));
    const countsToday = !isWeakDrill && !answeredToday;
    if (countsToday) Store.incDaily(wasNew ? 'new' : 'review', now);

    // ---- 日次記録の新項目（記録のみ。表示側は変えない）----
    // 「正解」は FSRS のボタン（もう一度／難しい／できた／簡単）ではなく、
    // 「入力または選択した答えが合っていたか」の客観判定 = correct を使う。
    // grade は FSRS のスケジューリング専用で、記録には混ぜない。
    recordDaily(s, card, before, wasNew, correct, now, countsToday);

  }

  function advance(s, card, q, grade, correct) {
    // セッション集計
    s.answered++;
    if (correct) s.correct++;
    // Again は当日中に再出題。再出題時は必ず記入式で出すためマークする
    if (grade === 1) {
      // 弱点ドリルは15枚と短く、末尾に回すと、最後の1枚を「もう一度」にしたときに同じ語がそのまま続く
      // （T3 調査: 1ドリルあたり約2割）。ドリルだけ、数枚あとの位置に差し込む。
      // 差し込み先が末尾になる（残りが0枚）ときは、他に出せるカードがないので、そのまま続く。
      if (s.deck === 'weak') s.queue.splice(Math.min(s.queue.length, s.idx + 1 + DRILL_AGAIN_GAP), 0, card);
      else s.reAdd.push(card);
      s.againIds[card.id] = true;
    }
    // 記入式で正解できたら Again マークを解除（定着とみなす）
    else if (s.againIds[card.id] && (q.format === 'type-je' || q.format === 'cloze') && correct) { delete s.againIds[card.id]; }

    s.idx++;
    nextCard();
  }

  // 日次記録の更新も同じ解答の一部。失敗時は全体を中止。
  function recordDaily(s, card, before, wasNew, correct, now, countsToday) {
    const isNewFirst = (before.reps || 0) === 0;   // このカードの初回解答
    if (!wasNew && countsToday) {
      // 既に学習済みのカード = 期限カードの消化（その日の最初の解答だけ）。
      // 新規カードは（Again 後の再出題を含め）ここに入らない。同じ日の再出題・弱点ドリルも入らない。
      // 新規の分は dueTotal/dueDone に足さず newFirstPassed だけで数える。
      Store.incDailyDueDone(!!correct, now);
    } else if (isNewFirst && correct) {
      // 新規カードが初回で客観的に正解できた = 初回復習を突破
      Store.incDailyNewFirstPassed(now);
    }

    // 弱点集中モードの消化数
    if (s.deck === 'weak') Store.incDailyWeakDone(now);

    // カテゴリ（ミッション10「異なるカテゴリ2種類以上」）: 全カード種が対象
    if (VF.categoryOf) {
      const cat = VF.categoryOf(card);
      if (cat) Store.addDailyCategory(cat, now);
    }
    // テーマ別成績（素材ステージのブースト判定）: 語根カードのみ
    if (VF.rootThemeOf) {
      const theme = VF.rootThemeOf(card.id);
      if (theme) Store.addDailyTheme(theme, !!correct, now);
    }

    // セッション記録（dueDone が 1 以上のセッションだけ入る）。
    // Store 側が startedAt を検証し、未来なら捨て、72時間より古ければ丸める。
    s._dueDone = (s._dueDone || 0) + ((!wasNew && countsToday) ? 1 : 0);
    if (s._dueDone >= 1) Store.addDailySession(s.startTs, s._dueDone, now);
  }

  ns.applyGrade = applyGrade;
  ns.recordDaily = recordDaily;
})();
