/* 統計ビュー — 混成版: 記憶ステージ=Bundle5、それ以外=Bundle無印。語義の <br> は ／ に置換。 */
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
    const states = Store.getAllCards();
    const st = VF.displayStats(allIds, states);
    if (window.VFStudyTime && window.VFStudyTime.flush) window.VFStudyTime.flush();   // 数えている分を先に保存
    const hist = Store.getDailyHistory();

    // ====== 弱点単語一覧 ======
    // 全カードを共通形で集約し、学習状態と結合
    const allCards = [].concat(
      VF.deckCards('words'), VF.deckCards('phrases'), VF.deckCards('etym'));
    const deckJa = { words: '単語', phrases: '熟語', etym: '語源' };

    // 学習済みカードの共通情報を収集
    const learned = [];
    for (let i = 0; i < allCards.length; i++) {
      const c = allCards[i];
      const s = VF.displayCard(states[c.id]);
      if (!s || s.state === 'new') continue;
      learned.push({
        term: c.term, meaning: c.meaning, deck: c.deck,
        lapses: VF.displayNumber(s.lapses),
        leech: FSRS.isLeech(s),
        diff: s.difficulty,
        stab: VF.displayNumber(s.stability),
        state: s.state,
      });
    }

    // 弱点行を描画する共通関数（右側の指標は render で切替）
    const weakRowsHtml = function (list, render) {
      return list.map((w, i) =>
        '<div class="flex items-center gap-3 py-2 ' + (i ? 'border-t border-slate-800' : '') + '">' +
          '<span class="text-xs text-slate-400 w-5 text-right shrink-0">' + (i + 1) + '</span>' +
          '<div class="min-w-0 flex-1">' +
            '<div class="flex items-center gap-1.5 font-bold text-sm min-w-0"><span class="truncate">' + esc(w.term) + '</span>' +
              (w.leech ? '<span class="shrink-0 text-[11px] font-bold text-rose-400 bg-rose-500/10 rounded px-1 py-0.5">リーチ</span>' : '') +
            '</div>' +
            '<div class="text-xs text-slate-400 truncate">' + esc(VF.displayText(w.meaning).replace(/<br\s*\/?>/gi, ' ／ ')) + '</div>' +
          '</div>' +
          '<div class="text-right shrink-0">' +
            render(w) +
            '<div class="text-[11px] text-slate-400">' + esc(deckJa[w.deck] || w.deck) + '</div>' +
          '</div>' +
        '</div>').join('');
    };
    const weakBox = function (title, sub, rows, empty) {
      return '<h2 class="text-sm font-bold text-slate-300 mb-2">' + title +
        ' <span class="text-xs text-slate-400 font-normal">' + sub + '</span></h2>' +
        (rows
          ? '<div class="bg-slate-900 border border-slate-800 rounded-xl p-3 mb-4">' + rows + '</div>'
          : '<div class="bg-slate-900 border border-slate-800 rounded-xl p-4 mb-4 text-center text-xs text-slate-400">' +
            '<i class="fas fa-circle-check text-emerald-400 mr-1"></i>' + empty + '</div>');
    };

    // --- リスト1: FSRS状態による弱点（リーチ / 難易度が高い / 記憶が定着していない）---
    const fsrsWeak = learned.filter(w =>
      w.leech || w.diff >= 7 || w.stab < 21
    ).map(w => {
      // スコア: リーチ最優先 → 難易度が高い → 記憶が浅い(stabilityが低い)
      const score = (w.leech ? 100000 : 0) + VF.displayNumber(w.diff) * 1000 + (21 - Math.min(w.stab, 21)) * 10;
      return Object.assign({}, w, { score });
    });
    fsrsWeak.sort((a, b) => b.score - a.score);
    const fsrsTop = fsrsWeak.slice(0, 30);
    const fsrsRows = weakRowsHtml(fsrsTop, w => {
      const mature = w.stab >= 21;
      const label = mature ? '成熟' : '学習中';
      const difficulty = Number.isFinite(w.diff) ? w.diff.toFixed(1) : '—';
      return '<div class="text-xs font-bold ' + (mature ? 'text-emerald-300' : 'text-sky-300') + '">' +
        '難' + difficulty + '<span class="text-[11px] text-slate-400 font-normal"> / ' + label + '</span></div>';
    });
    const fsrsSection = weakBox(
      '定着の途中・推定難易度が高いカード',
      '（リーチ・高難易度・記憶が浅い順・上位30）',
      fsrsRows,
      '今は該当するカードはありません。');

    // --- リスト2: ミス回数による弱点（間違えた回数が多い順）---
    const missWeak = learned.filter(w => w.lapses >= 1);
    missWeak.sort((a, b) => (b.lapses - a.lapses) || (VF.displayNumber(b.diff) - VF.displayNumber(a.diff)));
    const missTop = missWeak.slice(0, 30);
    const missRows = weakRowsHtml(missTop, w =>
      '<div class="text-xs font-bold text-rose-300">' + esc(w.lapses) +
        '<span class="text-[11px] text-slate-400 font-normal">回</span></div>');
    const missSection = weakBox(
      'もう一度を押した回数（練習を含む）',
      '（回数が多い順・上位30）',
      missRows,
      'まだ「もう一度」を押した記録はありません。');

    // 弱点集中モードの起動ボタン（弱点があるときだけ表示）
    const weakDrillBtn = (st.nLeech > 0)
      ? '<button data-go="session" data-deck="weak" class="w-full bg-rose-500/15 text-rose-200 border border-rose-500/40 rounded-xl py-3 text-sm font-bold mb-4 active:scale-[0.99] transition">' +
          '<i class="fas fa-dumbbell mr-2"></i>弱点集中モードでドリルする（' + st.nLeech + '語）</button>'
      : '';

    // 一覧の前に1行の説明。「弱点」は能力の固定評価ではなく、記憶モデルの目安と練習記録であることを示す。
    const weakIntro = '<div class="text-xs text-slate-400 leading-relaxed mb-3">' +
      '記憶モデルの目安です。練習の対象とは異なります。' +
      '「もう一度」の回数は、弱点ドリルでの回答も含みます。</div>';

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
    // 見出し・数字・日付・アイコンは Bundle無印(forge-ui.js)と同じ見た目。このファイル内に持つ
    const paths = {
      flame: '<path d="M13 2c1 5-3 5-2 9 2-1 3-3 3-5 5 4 8 11 2 15-1 1-3 1-4 1-5 0-8-4-7-8 0-3 2-5 4-7-1 3 0 4 1 5C9 7 13 6 13 2Z"/>',
      repeat: '<path d="M20 10a8 8 0 1 0-2 8M20 4v6h-6"/>'
    };
    const ui = {
      icon: (id, size) => '<svg class="vs-icon" width="' + size + '" height="' + size + '" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">' + paths[id] + '</svg>',
      num: v => Number(v).toLocaleString('ja-JP'),
      date: () => new Intl.DateTimeFormat('ja-JP', { month: 'long', day: 'numeric', weekday: 'short' }).format(new Date()),
      subhead: (title, hint) => '<header class="vs-section-head"><button type="button" class="vs-brand" data-nav="home" aria-label="VocaForgeのホームへ">' +
        '<svg class="vs-mark" width="35" height="35" viewBox="0 0 38 38" fill="none" aria-hidden="true"><path d="M2 8h8l8 13-4 7Z" fill="currentColor"/><path d="m12 4 9 15 9-15h7L20 33h-6l4-7L5 4Z" fill="currentColor"/><path d="m28 23 6-10h3l-6 10z" fill="var(--vf-heat)"/></svg>' +
        '<span class="vs-wordmark">VocaForge</span></button><div class="vs-section-hline"><h1>' + title + '</h1>' + (hint || '') + '</div></header>'
    };
    const studyToday = studyDays[studyDays.length - 1].ms;
    const studyWeek = studyDays.slice(-7).reduce((a, d) => a + d.ms, 0);
    function chart(title, vals, maxVal, fmt, totalLabel) {
      if (!vals.some(v => v > 0)) return '<section class="vs-chart-panel bg-slate-900"><header><h2>'+title+'</h2><span>直近14日</span></header><p class="vs-stats-note">'+(title === '学習量' ? 'まだ学習の記録はありません。カードに解答すると、ここに学習量が表示されます。' : 'まだ勉強時間の記録はありません。カードを解く・めくると記録されます。')+'</p></section>';
      const desc = vals.map((v, i) => days[i].key + '：' + fmt(v)).join('、');
      const columns = vals.map((v,i) => '<li title="'+days[i].key+'：'+fmt(v)+'"><div class="vs-column-area"><i'+(i===13?' class="vs-last-column"':'')+' style="height:'+(v/maxVal*100)+'%"></i></div><span>'+String(Number(days[i].key.slice(-2)))+'</span></li>').join('');
      return '<section class="vs-chart-panel bg-slate-900"><header><h2>'+title+'</h2><span>直近14日</span></header><div class="vs-chart-reading">'+totalLabel+'</div>' +
        '<div class="vs-chart-area"><div class="vs-axis" aria-hidden="true"><span>'+fmt(maxVal)+'</span><span>0</span></div><ol class="vs-plot" role="img" aria-label="'+title+'。'+desc+'">'+columns+'</ol></div><div class="vs-chart-foot"><span>'+days[0].key.replaceAll('-','/')+' から</span><span><i></i>今日</span></div></section>';
    }
    // 記憶ステージはBundle5（焼き入れバー＋台帳）
    const pMature = st.total ? Math.max(0, Math.min(100, (st.nMature / st.total) * 100)) : 0;
    const pReview = st.total ? Math.max(0, Math.min(100 - pMature, (st.nReview / st.total) * 100)) : 0;
    const pHeat = st.total ? Math.max(0, Math.min(100 - pMature - pReview, (st.nLearning / st.total) * 100)) : 0;
    const stageItem = (label, val, sub, dotCls) =>
      '<div class="p-3">' +
        '<div class="flex items-center gap-1.5 text-xs text-slate-400"><span class="' + dotCls + '"></span><span>' + label + '</span></div>' +
        '<div class="vf-num text-2xl font-bold mt-0.5">' + val + '</div>' +
        '<div class="text-xs text-slate-400">' + sub + '</div>' +
      '</div>';
    const memorySection =
      '<section class="bg-slate-900 border border-slate-800 rounded-2xl overflow-hidden my-6" aria-label="記憶ステージ">' +
        '<div class="p-4 pb-3">' +
          '<div class="flex items-baseline justify-between mb-2">' +
            '<h2 class="text-sm font-bold text-slate-300">記憶ステージ（焼き入れ構成）</h2>' +
            '<span class="vf-num text-xs text-slate-400">全 ' + st.total + ' 語</span>' +
          '</div>' +
          '<div class="vf-temper-track">' +
            '<div class="vf-temper-seg-mature" style="width:' + pMature.toFixed(1) + '%"></div>' +
            '<div class="vf-temper-seg-review" style="width:' + pReview.toFixed(1) + '%"></div>' +
            '<div class="vf-temper-seg-heat" style="width:' + pHeat.toFixed(1) + '%"></div>' +
          '</div>' +
        '</div>' +
        '<div class="grid grid-cols-2 divide-x divide-y divide-slate-800 border-t border-slate-800">' +
          stageItem('成熟（21日+）', st.nMature, '長期定着', 'vf-stage-dot vf-dot-mature') +
          stageItem('復習中', st.nReview, '反復鍛錬', 'vf-stage-dot vf-dot-review') +
          stageItem('再学習', st.nLearning, '焼き直し中', 'vf-stage-dot vf-dot-heat') +
          stageItem('学習済み合計', st.learned, '未学習 ' + (st.total - st.learned) + '語', 'vf-stage-dot vf-dot-total') +
        '</div>' +
      '</section>';
    return '<div class="vf-page vs-stats">'+ui.subhead('学習統計','<span>'+ui.date()+'</span>')+
      '<section class="vs-stat-summary" aria-label="学習の概要"><div class="vs-streak-reading"><span>'+ui.icon('flame',23)+'連続学習</span><b>'+ui.num(st.streak)+'<small>日</small></b></div><dl><div><dt>直近の保持率</dt><dd>'+(st.retention==null?'—':st.retention+'<small>%</small>')+'</dd><span>直近200回の復習</span></div><div><dt>総復習回数</dt><dd>'+ui.num(st.totalReviews)+'<small>回</small></dd></div></dl></section>'+
      '<div class="vs-charts">'+chart('学習量',days.map(d=>d.n),max,v=>v+'件','今日 <strong>'+ui.num(days[13].n)+'</strong> 件')+
      chart('勉強時間',studyDays.map(d=>d.ms),studyMax,fmtDur,'今日 <strong>'+fmtDur(studyToday)+'</strong><span>直近7日 '+fmtDur(studyWeek)+'</span>')+'</div>'+
      '<p class="vs-stats-note">勉強時間はカードを解く・めくる間だけを数えます。30秒操作がないと止まります。</p>'+
      memorySection+
      (st.nLeech>0?'<div class="vs-leech-note">'+ui.icon('repeat',20)+'<div><strong>くり返し練習するカードは '+ui.num(st.nLeech)+' 件</strong><p>リーチは定着しにくいカードです。意味を分けたり、言い換えたりして練習できます。</p></div></div>':'')+
      '<section class="vs-weak-lists">'+weakDrillBtn+weakIntro+'<div class="vs-weak-grid"><section>'+fsrsSection+'</section><section>'+missSection+'</section></div></section>'+
      '<p class="vs-stats-note">本アプリはFSRS-7による分散学習と能動的想起を採用しています。スラスラ解けることと、記憶に定着することは同じではありません。</p>'+
      (window.VFKaro ? window.VFKaro.html('stats') : '') + VF.nav('stats') + '</div>';
  };
})();
