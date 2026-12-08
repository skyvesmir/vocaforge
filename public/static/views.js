/* 画面描画（ホーム / デッキ選択） — Forge UI 刷新版 */
(function () {
  'use strict';
  const VF = window.VF;
  const esc = s => (s == null ? '' : String(s)).replace(/[&<>"]/g, c => ({ '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;' }[c]));
  window.__esc = esc;

  function dueCounts(cards, states, dueBefore) {
    let due = 0, fresh = 0;
    cards.forEach(c => {
      const s = states[c.id];
      if (!s || s.state === 'new') fresh++;
      else if (s.due < dueBefore) due++;
    });
    return { total: cards.length, due, fresh };
  }

  window.renderHome = function () {
    if (window.VFStudyTime && window.VFStudyTime.flush) window.VFStudyTime.flush();
    const words = VF.deckCards('words');
    const phrases = VF.deckCards('phrases');
    const etym = VF.deckCards('etym');
    const allIds = words.concat(phrases, etym).map(c => c.id);
    const st = Store.stats(allIds);
    const states = Store.getAllCards();
    const dueBefore = Store.dueLimit(Date.now());
    const wd = dueCounts(words, states, dueBefore);
    const pd = dueCounts(phrases, states, dueBefore);
    const ed = dueCounts(etym, states, dueBefore);
    const totalDue = wd.due + pd.due + ed.due;
    const reviewCap = Store.getSettings().reviewPerDay || 200;
    const extraToday = Store.getReviewExtra ? Store.getReviewExtra(Date.now()) : 0;
    const capOn = Store.getSettings().reviewCapEnabled !== false;
    const todayDue = capOn ? Math.min(totalDue, Math.max(0, reviewCap + extraToday - Store.getDaily(Date.now()).review)) : totalDue;
    const carryDue = totalDue - todayDue;

    const T = window.VFStudyTime;
    const todayDur = (T && T.today) ? T.fmtDur(T.today()) : '0分';
    const weekDur = (T && T.recent) ? T.fmtDur(T.recent(7)) : '';

    const pMature = st.total ? Math.max(0, Math.min(100, (st.nMature / st.total) * 100)) : 0;
    const pReview = st.total ? Math.max(0, Math.min(100 - pMature, (st.nReview / st.total) * 100)) : 0;
    const pHeat = st.total ? Math.max(0, Math.min(100 - pMature - pReview, (st.nLearning / st.total) * 100)) : 0;

    const deckRow = (deck, title, icon, badgeCls, d) => {
      const learned = d.total - d.fresh;
      const pct = d.total ? Math.round((learned / d.total) * 100) : 0;
      return '<button type="button" data-go="decks" data-deck="' + deck + '" class="vf-ledger-row">' +
        '<span class="w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ' + badgeCls + '">' +
          '<i class="fas ' + icon + '" aria-hidden="true"></i></span>' +
        '<span class="flex-1 min-w-0">' +
          '<span class="flex items-center justify-between gap-2">' +
            '<span class="font-bold text-sm truncate">' + title + '</span>' +
            (d.due > 0
              ? '<span class="vf-badge-ember text-xs font-bold px-2.5 py-0.5 rounded-full shrink-0 vf-num">復習 ' + d.due + '</span>'
              : '<span class="text-xs text-slate-400 shrink-0 vf-num">' + pct + '%</span>') +
          '</span>' +
          '<span class="block text-xs text-slate-400 mt-0.5 vf-num">' + learned + ' / ' + d.total + '語 鍛錬済み（未学習 ' + d.fresh + '）</span>' +
          '<span class="block mt-1.5 h-1.5 bg-slate-800 rounded-full overflow-hidden">' +
            '<span class="block h-full vf-heat-bar" style="width:' + pct + '%"></span></span>' +
        '</span>' +
        '<i class="fas fa-chevron-right text-xs text-slate-500 shrink-0" aria-hidden="true"></i>' +
      '</button>';
    };

    const weakStrip = (function () {
      const n = window.__weakCount ? window.__weakCount() : 0;
      if (!n) return '';
      return '<button type="button" data-go="session" data-deck="weak" class="bg-slate-900 hover:bg-slate-800 border border-slate-800 vf-weak-strip mb-4 transition">' +
        '<span class="flex items-center gap-3 min-w-0">' +
          '<span class="w-10 h-10 rounded-xl vf-badge-ember flex items-center justify-center shrink-0">' +
            '<i class="fas fa-hammer" aria-hidden="true"></i></span>' +
          '<span class="min-w-0">' +
            '<span class="block font-bold text-sm">弱点集中モード（焼き直し）</span>' +
            '<span class="block text-xs text-slate-400 mt-0.5">苦手カード ' + n + ' 語を英→日ドリル（最大15語/回）</span>' +
          '</span>' +
        '</span>' +
        '<span class="vf-badge-ember text-xs font-bold px-2.5 py-1 rounded-full shrink-0 vf-num">' + n + '語</span>' +
      '</button>';
    })();

    const feedbackBtn = (function () {
      const url = window.VF_CONFIG && window.VF_CONFIG.FEEDBACK_URL;
      if (!url || !/^https:\/\/docs\.google\.com\/forms\//.test(url)) return '';
      return '<button type="button" data-go="feedback" class="w-full text-left mt-3 bg-slate-900 hover:bg-slate-800 transition rounded-2xl p-3.5 border border-slate-800 flex items-center justify-between gap-3">' +
        '<span class="flex items-center gap-3 min-w-0">' +
          '<span class="w-9 h-9 rounded-xl vf-badge-steel flex items-center justify-center shrink-0"><i class="fas fa-comment-dots" aria-hidden="true"></i></span>' +
          '<span class="min-w-0"><span class="block font-bold text-sm">開発者へメッセージ</span>' +
          '<span class="block text-xs text-slate-400 truncate">不便な点・追加してほしい語彙を送る</span></span>' +
        '</span>' +
        '<i class="fas fa-chevron-right text-xs text-slate-500 shrink-0" aria-hidden="true"></i>' +
      '</button>';
    })();

    return '<div class="vf-page vf-page-wide">' +
      '<header class="flex items-center justify-between gap-3 mb-5">' +
        '<div class="min-w-0 flex-1">' +
          '<h1 class="text-2xl vf-brand-mark" aria-label="VocaForge">' +
            '<img class="vf-brand-logo" src="/static/vocaforge-logo.webp" alt="" width="960" height="320" hidden onload="this.hidden=false;this.nextElementSibling.hidden=true">' +
            '<span><span class="vf-logo-voca">Voca</span>Forge</span>' +
          '</h1>' +
          '<p class="text-xs text-slate-400">英語語彙を鍛える分散学習</p>' +
        '</div>' +
        '<div class="bg-slate-900 border border-slate-800 rounded-full px-3.5 py-1.5 flex items-center gap-1.5 shrink-0">' +
          '<i class="fas fa-fire vf-ember text-sm" aria-hidden="true"></i>' +
          '<span class="vf-num text-lg font-bold leading-none px-1">' + st.streak + '<span class="text-xs text-slate-300 font-medium ml-1">日連続</span></span>' +
        '</div>' +
      '</header>' +

      '<main class="vf-workbench">' +
        '<div>' +
          window.VFToday.panel({ todayDue, totalDue, carryDue, reviewCap, wd, pd, ed }) +

          '<section class="bg-slate-900 border border-slate-800 rounded-2xl p-4 mb-4" aria-label="記憶の焼き入れ進捗">' +
            '<div class="flex items-baseline justify-between mb-2">' +
              '<h2 class="text-xs font-bold text-slate-300">記憶の焼き入れ進捗</h2>' +
              '<span class="vf-num text-sm font-bold">' + st.learned + ' <span class="text-xs font-normal text-slate-400">/ ' + st.total + ' 語</span></span>' +
            '</div>' +
            '<div class="vf-temper-track mb-3" role="img" aria-label="成熟 ' + st.nMature + '語、復習中 ' + st.nReview + '語、再学習 ' + st.nLearning + '語">' +
              '<div class="vf-temper-seg-mature" style="width:' + pMature.toFixed(1) + '%"></div>' +
              '<div class="vf-temper-seg-review" style="width:' + pReview.toFixed(1) + '%"></div>' +
              '<div class="vf-temper-seg-heat" style="width:' + pHeat.toFixed(1) + '%"></div>' +
            '</div>' +
            '<div class="grid grid-cols-3 divide-x divide-slate-800 text-center pt-1">' +
              '<div class="px-1">' +
                '<div class="vf-num text-lg font-bold text-emerald-300">' + st.nMature + '</div>' +
                '<div class="text-xs text-slate-400">定着(成熟)</div>' +
              '</div>' +
              '<div class="px-1">' +
                '<div class="vf-num text-lg font-bold text-sky-300">' + (st.retention == null ? '—' : st.retention + '%') + '</div>' +
                '<div class="text-xs text-slate-400">保持率</div>' +
              '</div>' +
              '<div class="px-1">' +
                '<div class="vf-num text-lg font-bold">' + todayDur + '</div>' +
                '<div class="text-xs text-slate-400">' + (weekDur ? '7日 ' + weekDur : '今日の時間') + '</div>' +
              '</div>' +
            '</div>' +
          '</section>' +

          weakStrip +
        '</div>' +

        '<div>' +
          '<section aria-label="デッキ">' +
            '<div class="flex items-baseline justify-between mb-2 px-0.5">' +
              '<h2 class="text-sm font-bold text-slate-300">鍛錬デッキ</h2>' +
              '<span class="text-xs text-slate-400">セクションを選んで学習</span>' +
            '</div>' +
            '<div class="bg-slate-900 border border-slate-800 rounded-2xl overflow-hidden mb-4">' +
              deckRow('words', '英単語' + (VF.useFullWords() ? '（全部）' : ''), 'fa-font', 'vf-badge-steel', wd) +
              deckRow('phrases', '英熟語', 'fa-link', 'vf-badge-quench', pd) +
              deckRow('etym', '語源（接辞・語根）', 'fa-dna', 'vf-badge-brass', ed) +
            '</div>' +
          '</section>' +

          (window.VFKaro ? window.VFKaro.growthHtml(st.learned) : '') +
          feedbackBtn +
        '</div>' +
      '</main>' +

      (window.VFKaro ? window.VFKaro.html('home') : '') +
      VF.nav('home') +
    '</div>';
  };

  // ====== デッキ選択（セクション一覧） ======
  window.renderDecks = function (deck) {
    deck = deck || 'words';
    const tabs = [['words', '英単語'], ['phrases', '英熟語'], ['etym', '語源']];
    const groups = deckGroups(deck);

    const tabBtn = tabs.map(([d, l]) =>
      '<button type="button" data-go="decks" data-deck="' + d + '" aria-selected="' + (d === deck ? 'true' : 'false') + '" class="vf-tab ' +
      (d === deck ? 'is-active' : '') + '">' + l + '</button>').join('');

    const dueMap = allSectionDue(deck);

    let lastCat = null;
    const list = groups.map(g => {
      let header = '';
      if (deck === 'etym' && g.cat && g.cat !== lastCat) {
        lastCat = g.cat;
        header = '<h2 class="text-xs font-bold text-amber-300 mt-4 mb-1.5 px-1">' +
          esc(VF.catLabel(g.cat)) + '</h2>';
      }
      const d = dueMap[String(g.key)] || { due: 0, fresh: 0 };
      const pct = g.count ? Math.round(((g.count - d.fresh) / g.count) * 100) : 0;
      return header + '<button type="button" data-go="session" data-deck="' + deck + '" data-group="' + g.key + '" ' +
        'class="w-full flex items-center gap-3 bg-slate-800 hover:bg-slate-700 border border-slate-800 rounded-xl p-3.5 text-left transition">' +
        '<div class="flex-1 min-w-0"><div class="font-bold text-sm truncate">' + esc(g.label) + '</div>' +
        '<div class="text-xs text-slate-400 mt-0.5 vf-num">' + g.count + '語 ・ 未学習 ' + d.fresh +
          (d.due > 0 ? ' ・ <span class="text-rose-300 font-bold">復習 ' + d.due + '</span>' : '') + '</div>' +
        '<div class="mt-1.5 h-1.5 bg-slate-700 rounded-full overflow-hidden"><div class="h-full vf-heat-bar" style="width:' +
          pct + '%"></div></div></div>' +
        '<i class="fas fa-chevron-right text-xs text-slate-500" aria-hidden="true"></i></button>';
    }).join('');

    return '<div class="vf-page">' +
      '<header class="mb-4">' +
        '<h1 class="text-xl font-bold">デッキを選んで学習</h1>' +
        '<p class="text-xs text-slate-400 mt-0.5">復習が完了しているときは新規カードが出題されます</p>' +
      '</header>' +
      '<main>' +
        '<div class="vf-tab-row mb-3" role="tablist">' + tabBtn + '</div>' +
        '<button type="button" data-go="session" data-deck="' + deck + '" data-group="all" class="vf-btn-primary w-full mb-4">' +
          '<i class="fas fa-shuffle" aria-hidden="true"></i><span>全体からおまかせ出題</span></button>' +
        '<div class="bg-slate-900 border border-slate-800 rounded-2xl p-3 space-y-2">' + list + '</div>' +
      '</main>' +
      VF.nav('decks') +
    '</div>';
  };

  function deckGroups(deck) {
    const m = VF.DATA.meta;
    if (deck === 'etym') {
      return (m.etym_groups || []).map(g => ({
        key: g.key,
        cat: g.category,
        label: g.theme,
        count: g.count
      }));
    }
    if (deck === 'phrases') {
      if (VF.useFullPhrases()) {
        return (m.phrase_full_sections || []).map(s => ({
          key: s.section,
          label: '#' + String(s.section).padStart(2, '0') + ' ' + s.title,
          count: s.count
        }));
      }
      return (m.phrase_parts || []).map(p => ({
        key: p.section,
        label: p.code + '：' + p.title + '（' + p.range[0] + '–' + p.range[1] + '）',
        count: p.count
      }));
    }
    if (VF.useFullWords() && (m.word_full_sections || []).length) {
      return m.word_full_sections.map(s => ({
        key: s.section, label: s.title, count: s.count
      }));
    }
    const n = VF.wordSections();
    const out = [];
    for (let i = 1; i <= n; i++) {
      const arr = VF.deckCards(deck, i);
      const lbl = 'Section ' + i + '（' + ((i - 1) * 100 + 1) + '–' + ((i - 1) * 100 + arr.length) + '）';
      out.push({ key: i, label: lbl, count: arr.length });
    }
    return out;
  }

  function sectionDue(deck, group) {
    const cards = VF.deckCards(deck, group);
    const dueBefore = Store.dueLimit(Date.now());
    const states = Store.getAllCards();
    let due = 0, fresh = 0;
    cards.forEach(c => {
      const s = states[c.id];
      if (!s || s.state === 'new') fresh++;
      else if (s.due < dueBefore) due++;
    });
    return { due, fresh };
  }
  window.__sectionDue = sectionDue;

  function allSectionDue(deck) {
    const cards = VF.deckCards(deck);
    const dueBefore = Store.dueLimit(Date.now());
    const states = Store.getAllCards();
    const map = {};
    cards.forEach(c => {
      const k = String(c.group);
      const m = map[k] || (map[k] = { due: 0, fresh: 0 });
      const s = states[c.id];
      if (!s || s.state === 'new') m.fresh++;
      else if (s.due < dueBefore) m.due++;
    });
    return map;
  }
})();
