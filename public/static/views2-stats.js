/* 統計ビュー（views2.js から切り出し／内容は無変更） */
(function () {
  'use strict';
  const VF = window.VF;
  const esc = window.__esc;

  // ====== 統計 ======
  window.renderStats = function () {
    const allIds = [].concat(
      VF.deckCards('words').map(c => c.id),
      VF.deckCards('phrases').map(c => c.id),
      VF.deckCards('etym').map(c => c.id));
    const st = Store.stats(allIds);
    if (window.VFStudyTime && window.VFStudyTime.flush) window.VFStudyTime.flush();   // 数えている分を先に保存
    const hist = Store.getDailyHistory();

    // ====== 弱点単語一覧 ======
    // 全カードを共通形で集約し、学習状態と結合
    const allCards = [].concat(
      VF.deckCards('words'), VF.deckCards('phrases'), VF.deckCards('etym'));
    const states = Store.getAllCards();
    const deckJa = { words: '単語', phrases: '熟語', etym: '語源' };

    // 学習済みカードの共通情報を収集
    const learned = [];
    for (let i = 0; i < allCards.length; i++) {
      const c = allCards[i];
      const s = states[c.id];
      if (!s || s.state === 'new') continue;
      learned.push({
        term: c.term, meaning: c.meaning, deck: c.deck,
        lapses: s.lapses || 0,
        leech: FSRS.isLeech(s),
        diff: s.difficulty || 0,
        stab: s.stability || 0,
        state: s.state,
      });
    }

    // 弱点行を描画する共通関数（右側の指標は render で切替）
    const weakRowsHtml = function (list, render) {
      return list.map((w, i) =>
        '<div class="flex items-center gap-3 py-2 ' + (i ? 'border-t border-slate-800' : '') + '">' +
          '<span class="text-xs text-slate-600 w-5 text-right shrink-0">' + (i + 1) + '</span>' +
          '<div class="min-w-0 flex-1">' +
            '<div class="flex items-center gap-1.5 font-bold text-sm min-w-0"><span class="truncate">' + esc(w.term) + '</span>' +
              (w.leech ? '<span class="shrink-0 text-[11px] font-bold text-rose-400 bg-rose-500/10 rounded px-1 py-0.5">リーチ</span>' : '') +
            '</div>' +
            '<div class="text-xs text-slate-400 truncate">' + esc(w.meaning) + '</div>' +
          '</div>' +
          '<div class="text-right shrink-0">' +
            render(w) +
            '<div class="text-[11px] text-slate-500">' + (deckJa[w.deck] || w.deck) + '</div>' +
          '</div>' +
        '</div>').join('');
    };
    const weakBox = function (title, sub, rows, empty) {
      return '<h2 class="text-sm font-bold text-slate-300 mb-2">' + title +
        ' <span class="text-xs text-slate-500 font-normal">' + sub + '</span></h2>' +
        (rows
          ? '<div class="bg-slate-900 border border-slate-800 rounded-xl p-3 mb-4">' + rows + '</div>'
          : '<div class="bg-slate-900 border border-slate-800 rounded-xl p-4 mb-4 text-center text-xs text-slate-500">' +
            '<i class="fas fa-circle-check text-emerald-400 mr-1"></i>' + empty + '</div>');
    };

    // --- リスト1: FSRS状態による弱点（リーチ / 難易度が高い / 記憶が定着していない）---
    const fsrsWeak = learned.filter(w =>
      w.leech || w.diff >= 7 || w.stab < 21
    ).map(w => {
      // スコア: リーチ最優先 → 難易度が高い → 記憶が浅い(stabilityが低い)
      const score = (w.leech ? 100000 : 0) + w.diff * 1000 + (21 - Math.min(w.stab, 21)) * 10;
      return Object.assign({}, w, { score });
    });
    fsrsWeak.sort((a, b) => b.score - a.score);
    const fsrsTop = fsrsWeak.slice(0, 30);
    const fsrsRows = weakRowsHtml(fsrsTop, w => {
      const mature = w.stab >= 21;
      const label = mature ? '成熟' : '学習中';
      const days = w.stab >= 1 ? Math.round(w.stab) + '日' : '<1日';
      return '<div class="text-xs font-bold ' + (mature ? 'text-emerald-300' : 'text-sky-300') + '">' +
        '難' + w.diff.toFixed(1) + '<span class="text-[11px] text-slate-500 font-normal"> / ' + label + '</span></div>';
    });
    const fsrsSection = weakBox(
      '定着の途中・推定難易度が高いカード',
      '（リーチ・高難易度・記憶が浅い順・上位30）',
      fsrsRows,
      '今は該当するカードはありません。');

    // --- リスト2: ミス回数による弱点（間違えた回数が多い順）---
    const missWeak = learned.filter(w => w.lapses >= 1);
    missWeak.sort((a, b) => (b.lapses - a.lapses) || (b.diff - a.diff));
    const missTop = missWeak.slice(0, 30);
    const missRows = weakRowsHtml(missTop, w =>
      '<div class="text-xs font-bold text-rose-300">' + w.lapses +
        '<span class="text-[11px] text-slate-500 font-normal">回</span></div>');
    const missSection = weakBox(
      'もう一度を押した回数（練習を含む）',
      '（回数が多い順・上位30）',
      missRows,
      'まだ「もう一度」を押した記録はありません。');

    // 弱点集中モードの起動ボタン（弱点があるときだけ表示）
    const weakDrillBtn = (window.__weakCount && window.__weakCount() > 0)
      ? '<button data-go="session" data-deck="weak" class="w-full bg-rose-500/15 text-rose-200 border border-rose-500/40 rounded-xl py-3 text-sm font-bold mb-4 active:scale-[0.99] transition">' +
          '<i class="fas fa-dumbbell mr-2"></i>弱点集中モードでドリルする（' + window.__weakCount() + '語）</button>'
      : '';

    // 一覧の前に1行の説明。「弱点」は能力の固定評価ではなく、記憶モデルの目安と練習記録であることを示す。
    const weakIntro = '<div class="text-xs text-slate-500 leading-relaxed mb-3">' +
      '記憶モデルの目安です。練習の対象とは異なります。' +
      '「もう一度」の回数は、弱点ドリルでの回答も含みます。</div>';
    const weakSection = weakDrillBtn + weakIntro + fsrsSection + missSection;

    // 直近14日バー
    const days = [];
    for (let i = 13; i >= 0; i--) {
      const d = new Date(); d.setDate(d.getDate() - i);
      const key = Store.todayStr(d.getTime());
      const rec = hist[key] || { new: 0, review: 0 };
      // 軸の目盛りは日だけ（14本が並ぶので月日だと詰まる）。月が変わる日と先頭だけ「月/日」にする
      const lab = (i === 13 || d.getDate() === 1) ? (d.getMonth()+1) + '/' + d.getDate() : String(d.getDate());
      days.push({ key, label: lab, n: rec.new + rec.review });
    }
    const max = Math.max(1, ...days.map(d => d.n));
    // 勉強時間（直近14日）。日次記録の studyMs（分で表示）
    const fmtDur = (window.VFStudyTime && window.VFStudyTime.fmtDur) || (ms => Math.round(ms / 60000) + '分');
    const studyDays = days.map(d => ({ label: d.label, ms: ((hist[d.key] || {}).studyMs) || 0 }));
    const studyMax = Math.max(60000, ...studyDays.map(d => d.ms));
    const studyBars = studyDays.map(d =>
      '<div class="flex flex-col items-center gap-1 flex-1">' +
      '<div class="w-full flex items-end justify-center" style="height:90px">' +
        '<div class="w-3/4 rounded-t ' + (d.ms ? 'bg-emerald-500' : 'bg-slate-800') + '" style="height:' + Math.max(4, d.ms / studyMax * 90) + 'px" title="' + fmtDur(d.ms) + '"></div>' +
      '</div><span class="text-[11px] text-slate-500 tabular-nums whitespace-nowrap">' + d.label + '</span></div>').join('');
    const studyToday = studyDays[studyDays.length - 1].ms;
    const studyWeek = studyDays.slice(-7).reduce((a, d) => a + d.ms, 0);
    const bars = days.map(d =>
      '<div class="flex flex-col items-center gap-1 flex-1">' +
      '<div class="w-full flex items-end justify-center" style="height:90px">' +
        '<div class="w-3/4 rounded-t ' + (d.n ? 'bg-brand' : 'bg-slate-800') + '" style="height:' + Math.max(4, d.n / max * 90) + 'px" title="' + d.n + '件"></div>' +
      '</div><span class="text-[11px] text-slate-500 tabular-nums whitespace-nowrap">' + d.label + '</span></div>').join('');

    const ring = (label, val, total, color) => {
      const pct = total ? Math.round(val / total * 100) : 0;
      return '<div class="bg-slate-900 border border-slate-800 rounded-xl p-3 text-center">' +
        '<div class="text-2xl font-extrabold ' + color + '">' + val + '</div>' +
        '<div class="text-xs text-slate-400">' + label + '</div>' +
        '<div class="mt-1 h-1 bg-slate-800 rounded-full overflow-hidden"><div class="h-full ' + color.replace('text-','bg-') + '" style="width:' + pct + '%"></div></div></div>';
    };

    return '<div class="max-w-xl mx-auto pb-24 px-4 pt-6">' +
      '<h1 class="text-xl font-extrabold mb-4">学習統計</h1>' +

      '<div class="grid grid-cols-3 gap-2 mb-4">' +
        '<div class="bg-gradient-to-br from-amber-500 to-orange-500 rounded-xl p-3 text-center">' +
          '<div class="text-2xl font-extrabold">' + st.streak + '</div><div class="text-xs opacity-90">連続日数</div></div>' +
        '<div class="bg-slate-900 border border-slate-800 rounded-xl p-3 text-center">' +
          '<div class="text-2xl font-extrabold text-sky-300">' + (st.retention == null ? '—' : st.retention + '%') + '</div><div class="text-xs text-slate-400">直近保持率<br>（直近200回の復習）</div></div>' +
        '<div class="bg-slate-900 border border-slate-800 rounded-xl p-3 text-center">' +
          '<div class="text-2xl font-extrabold text-emerald-300">' + st.totalReviews + '</div><div class="text-xs text-slate-400">総復習回数</div></div>' +
      '</div>' +

      '<h2 class="text-sm font-bold text-slate-300 mb-2">学習量（直近14日）</h2>' +
      '<div class="bg-slate-900 border border-slate-800 rounded-xl p-3 mb-4"><div class="flex gap-0.5">' + bars + '</div></div>' +

      '<h2 class="text-sm font-bold text-slate-300 mb-2">勉強時間（直近14日）</h2>' +
      '<div class="bg-slate-900 border border-slate-800 rounded-xl p-3 mb-4">' +
        '<div class="flex justify-between text-xs mb-2"><span class="text-slate-400">今日 <b class="text-slate-100">' + fmtDur(studyToday) + '</b></span>' +
        '<span class="text-slate-400">直近7日 <b class="text-slate-100">' + fmtDur(studyWeek) + '</b></span></div>' +
        '<div class="flex gap-0.5">' + studyBars + '</div>' +
        '<div class="text-xs text-slate-500 mt-2">カードを解いている・めくっている間だけを数えます（30秒操作がないと止まります）。</div></div>' +

      '<h2 class="text-sm font-bold text-slate-300 mb-2">記憶ステージ</h2>' +
      '<div class="grid grid-cols-2 gap-2 mb-4">' +
        ring('学習済み', st.learned, st.total, 'text-indigo-300') +
        ring('成熟(21日+)', st.nMature, st.total, 'text-emerald-300') +
        ring('復習中', st.nReview, st.total, 'text-sky-300') +
        ring('再学習', st.nLearning, st.total, 'text-amber-300') +
      '</div>' +

      (st.nLeech > 0 ? '<div class="bg-rose-500/10 border border-rose-500/30 rounded-xl p-3 mb-4 text-sm">' +
        '<i class="fas fa-triangle-exclamation text-rose-400 mr-2"></i>くり返し練習するカード（リーチ）が <b>' + st.nLeech + '</b> 件。' +
        '定着しにくいカードです。意味を分割・言い換えると覚えやすくなります。</div>' : '') +

      weakSection +

      '<div class="text-xs text-slate-500 leading-relaxed bg-slate-900 border border-slate-800 rounded-xl p-3">' +
        '<i class="fas fa-circle-info mr-1"></i>本アプリは <b>FSRS-7</b> による分散学習と能動的想起を採用。' +
        'スラスラ解ける＝学べている、ではありません。忘れかけた頃の復習が最も記憶を強化します。</div>' +

      (window.VFKaro ? window.VFKaro.html('stats') : '') +
      VF.nav('stats') + '</div>';
  };
})();
