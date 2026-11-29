/* 画面描画（ホーム/デッキ/一覧/統計/設定） */
(function () {
  'use strict';
  const VF = window.VF;
  const esc = s => (s == null ? '' : String(s)).replace(/[&<>"]/g, c => ({ '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;' }[c]));
  window.__esc = esc;

  // ====== ホーム ======
  function dueCounts(deck, group) {
    const cards = VF.deckCards(deck, group);
    const dueBefore = Store.dueLimit(Date.now());   // 期限は日単位で判定（store.js dueLimit 参照）
    const states = Store.getAllCards();
    let due = 0, fresh = 0;
    cards.forEach(c => {
      const s = states[c.id];
      if (!s || s.state === 'new') fresh++;
      else if (s.due < dueBefore) due++;
    });
    return { total: cards.length, due, fresh };
  }

  window.renderHome = function () {
    if (window.VFStudyTime && window.VFStudyTime.flush) window.VFStudyTime.flush();   // 数えている分を先に保存
    const m = VF.DATA.meta;
    const allIds = [].concat(
      VF.deckCards('words').map(c => c.id),
      VF.deckCards('phrases').map(c => c.id),
      VF.deckCards('etym').map(c => c.id)
    );
    const st = Store.stats(allIds);
    const wd = dueCounts('words'), pd = dueCounts('phrases'), ed = dueCounts('etym');
    const totalDue = wd.due + pd.due + ed.due;
    // 今日の上限（reviewPerDay）までに出せる件数と、上限のため明日以降に回る件数を分けて見せる
    const reviewCap = Store.getSettings().reviewPerDay || 200;
    // 「あと20件続ける」で足した今日だけの枠（上限そのものは変えない）
    const extraToday = Store.getReviewExtra ? Store.getReviewExtra(Date.now()) : 0;
    const capOn = Store.getSettings().reviewCapEnabled !== false;
    const todayDue = capOn ? Math.min(totalDue, Math.max(0, reviewCap + extraToday - Store.getDaily(Date.now()).review)) : totalDue;
    const carryDue = totalDue - todayDue;

    const card = (deck, title, icon, color, d) =>
      '<button data-go="decks" data-deck="' + deck + '" class="text-left bg-slate-900 hover:bg-slate-800 transition rounded-2xl p-4 border border-slate-800">' +
        '<div class="flex items-center justify-between mb-2">' +
          '<span class="w-9 h-9 rounded-xl flex items-center justify-center ' + color + '"><i class="fas ' + icon + '"></i></span>' +
          (d.due > 0 ? '<span class="text-xs font-bold bg-rose-500/20 text-rose-300 px-2 py-0.5 rounded-full">復習 ' + d.due + '</span>' : '') +
        '</div>' +
        '<div class="font-bold">' + title + '</div>' +
        '<div class="text-xs text-slate-400 mt-1">' + d.total + '語 ・ 未学習 ' + d.fresh + '</div>' +
        '<div class="mt-2 h-1.5 bg-slate-800 rounded-full overflow-hidden"><div class="h-full bg-brand" style="width:' +
          (d.total ? Math.round((d.total - d.fresh) / d.total * 100) : 0) + '%"></div></div>' +
      '</button>';

    return '<div class="max-w-xl mx-auto pb-24 px-4 pt-6">' +
      '<header class="flex items-center justify-between mb-5">' +
        '<div><h1 class="text-2xl font-extrabold tracking-tight"><span class="text-brand vf-logo-voca">Voca</span>Forge</h1>' +
        '<p class="text-xs text-slate-400">英語語彙 超強化トレーナー</p></div>' +
        '<div class="text-right"><div class="text-2xl font-extrabold text-amber-400">' +
          (st.streak > 0 ? '<i class="fas fa-fire vf-ember text-xl mr-1.5 align-[-1px]" aria-hidden="true"></i>' : '') +
          st.streak + '<span class="text-sm">日</span></div>' +
        '<div class="text-xs text-slate-400">連続学習</div></div>' +
      '</header>' +

      // 今日のおすすめ（復習優先 → 復習ゼロで新規解禁）
      '<div class="bg-gradient-to-br from-indigo-600 to-violet-600 rounded-2xl p-5 mb-5 shadow-lg shadow-indigo-900/40">' +
        '<div class="flex items-center justify-between">' +
          '<div><div class="text-sm opacity-90">今日の学習</div>' +
          '<div class="text-3xl font-extrabold">復習 ' + todayDue + ' 件</div>' +
          '<div class="text-xs opacity-90 mt-1">' +
            (totalDue === 0 ? '復習は完了。新規学習を始めましょう'
              : todayDue === 0 ? '今日の復習の上限（' + reviewCap + '件）に達しました。残り ' + carryDue + ' 件は明日以降に回ります'
              : 'まず復習から。終わると新規学習が解禁されます' + (carryDue > 0 ? '（上限のため ' + carryDue + ' 件は明日以降）' : '')) + '</div></div>' +
          '<i class="fas fa-bolt text-4xl opacity-30"></i>' +
        '</div>' +
        (totalDue > 0
          ? (todayDue > 0
              ? '<button data-go="session" data-deck="mix" data-group="due" class="mt-4 w-full bg-white text-indigo-700 font-bold rounded-xl py-3 active:scale-95 transition">' +
                  '<i class="fas fa-play mr-2"></i>復習を開始（' + todayDue + '件）</button>'
              : '<div class="mt-4 w-full bg-white/20 text-white font-bold rounded-xl py-3 text-center text-sm">' +
                  '<i class="fas fa-check mr-2"></i>今日の復習はここまで</div>' +
                '<button data-extra-review class="mt-2 w-full bg-white text-indigo-700 font-bold rounded-xl py-3 active:scale-95 transition">' +
                  '<i class="fas fa-forward mr-2"></i>あと' + Math.min(20, carryDue) + '件続ける</button>') +
            '<button data-go="decks" class="mt-2 w-full bg-white/15 text-white font-bold rounded-xl py-2.5 active:scale-95 transition text-sm">' +
              '<i class="fas fa-lock mr-2 opacity-70"></i>新規学習（復習後に解禁）</button>'
          : '<button data-go="decks" class="mt-4 w-full bg-white text-indigo-700 font-bold rounded-xl py-3 active:scale-95 transition">' +
              '<i class="fas fa-plus mr-2"></i>新規学習を開始</button>') +
      '</div>' +

      // サマリ
      '<div class="grid grid-cols-3 gap-2 mb-5 text-center">' +
        miniStat('学習済み', st.learned + '/' + st.total, 'fa-book') +
        miniStat('定着(成熟)', st.nMature, 'fa-seedling') +
        miniStat('保持率', st.retention == null ? '—' : st.retention + '%', 'fa-bullseye') +
      '</div>' +

      // 勉強時間（解いている間だけ自動で数える。study-timer.js）
      (function () {
        const T = window.VFStudyTime;
        if (!T || !T.today) return '';
        return '<div class="flex items-center justify-between bg-slate-900 border border-slate-800 rounded-xl px-4 py-2.5 mb-5 text-sm">' +
          '<span class="text-slate-400"><i class="fas fa-clock mr-2 text-slate-500"></i>勉強時間</span>' +
          '<span>今日 <b>' + T.fmtDur(T.today()) + '</b><span class="text-slate-600 mx-2">/</span>' +
          '<span class="text-slate-400">直近7日 ' + T.fmtDur(T.recent(7)) + '</span></span></div>';
      })() +

      // 成長するカロ（学習済みの語数で姿が変わる。karo.js）
      (window.VFKaro ? window.VFKaro.growthHtml(st.learned) : '') +

      // 弱点集中モード（リーチ語のドリル）
      (function () {
        const n = window.__weakCount ? window.__weakCount() : 0;
        if (!n) return '';
        return '<button data-go="session" data-deck="weak" class="w-full text-left bg-gradient-to-br from-rose-700/90 to-orange-700/90 rounded-2xl p-4 mb-5 border border-rose-500/40 active:scale-[0.99] transition">' +
          '<div class="flex items-center justify-between">' +
            '<div class="flex items-center gap-3">' +
              '<span class="w-10 h-10 rounded-xl bg-white/15 flex items-center justify-center"><i class="fas fa-dumbbell text-lg"></i></span>' +
              '<div><div class="font-bold">弱点集中モード</div>' +
              '<div class="text-xs mt-0.5">苦手カード ' + n + ' 語を集中ドリル（英→日のみ・最大15語/回）</div></div>' +
            '</div>' +
            '<i class="fas fa-chevron-right opacity-60"></i>' +
          '</div></button>';
      })() +

      '<h2 class="text-sm font-bold text-slate-300 mb-2">デッキ</h2>' +
      '<div class="grid grid-cols-2 gap-3">' +
        card('words', '英単語' + (VF.useFullWords() ? '（全部）' : ''), 'fa-font', 'bg-indigo-500/20 text-indigo-300', wd) +
        card('phrases', '英熟語', 'fa-quote-right', 'bg-emerald-500/20 text-emerald-300', pd) +
        card('etym', '語源（接辞・語根）', 'fa-dna', 'bg-amber-500/20 text-amber-300', ed) +
        '<button data-go="stats" class="text-left bg-slate-900 hover:bg-slate-800 transition rounded-2xl p-4 border border-slate-800">' +
          '<span class="w-9 h-9 rounded-xl flex items-center justify-center bg-sky-500/20 text-sky-300 mb-2"><i class="fas fa-chart-line"></i></span>' +
          '<div class="font-bold">学習統計</div><div class="text-xs text-slate-400 mt-1">進捗・保持率を確認</div></button>' +
      '</div>' +
      // テスター版だけ: 開発者への意見フォーム（config.js の FEEDBACK_URL があるときのみ）
      (function () {
        const url = window.VF_CONFIG && window.VF_CONFIG.FEEDBACK_URL;
        if (!url || !/^https:\/\/docs\.google\.com\/forms\//.test(url)) return '';
        // 押すと、カロが「協力お願いします！」と言うお願い画面（karo.js の renderFeedback）へ。フォームへはそこから開く
        return '<button data-go="feedback" class="block w-full text-left mt-5 bg-slate-900 hover:bg-slate-800 transition rounded-2xl p-4 border border-slate-800">' +
          '<div class="flex items-center justify-between">' +
            '<div class="flex items-center gap-3">' +
              '<span class="w-10 h-10 rounded-xl bg-brand/20 text-brand flex items-center justify-center"><i class="fas fa-envelope text-lg"></i></span>' +
              '<div><div class="font-bold">開発者へメッセージ</div>' +
              '<div class="text-xs text-slate-400 mt-0.5">不便な点・追加してほしい単語や熟語を送る</div></div>' +
            '</div>' +
            '<i class="fas fa-chevron-right text-slate-500"></i>' +
          '</div></button>';
      })() +
      (window.VFKaro ? window.VFKaro.html('home') : '') +
      VF.nav('home') + '</div>';
  };

  function miniStat(label, val, icon) {
    return '<div class="bg-slate-900 border border-slate-800 rounded-xl py-3">' +
      '<i class="fas ' + icon + ' text-slate-500 text-xs"></i>' +
      '<div class="text-lg font-extrabold mt-0.5">' + val + '</div>' +
      '<div class="text-xs text-slate-400">' + label + '</div></div>';
  }

  // ====== デッキ選択（セクション一覧） ======
  window.renderDecks = function (deck) {
    deck = deck || 'words';
    const tabs = [['words','英単語'],['phrases','英熟語'],['etym','語源']];
    const groups = deckGroups(deck);

    const tabBtn = tabs.map(([d, l]) =>
      '<button data-go="decks" data-deck="' + d + '" class="px-4 py-2 rounded-full text-sm font-bold whitespace-nowrap ' +
      (d === deck ? 'bg-brand text-white' : 'bg-slate-800 text-slate-300') + '">' + l + '</button>').join('');

    // セクション別 due/fresh を1パスで一括集計（従来はセクション毎に
    // 全カード走査＋Store.getAllCards() 再パースで O(sections×N) だった）
    const dueMap = allSectionDue(deck);

    let lastCat = null;
    const list = groups.map(g => {
      let header = '';
      if (deck === 'etym' && g.cat && g.cat !== lastCat) {
        lastCat = g.cat;
        header = '<div class="text-xs font-bold text-amber-300 mt-3 mb-1 px-1">' +
          esc(VF.catLabel(g.cat)) + '</div>';
      }
      const d = dueMap[String(g.key)] || { due: 0, fresh: 0 };
      return header + '<button data-go="session" data-deck="' + deck + '" data-group="' + g.key + '" ' +
        'class="w-full flex items-center gap-3 bg-slate-900 hover:bg-slate-800 border border-slate-800 rounded-xl p-3 text-left">' +
        '<div class="flex-1"><div class="font-semibold text-sm">' + esc(g.label) + '</div>' +
        '<div class="text-xs text-slate-400 mt-0.5">' + g.count + '語 ・ 未学習 ' + d.fresh +
          (d.due > 0 ? ' ・ <span class="text-rose-300">復習 ' + d.due + '</span>' : '') + '</div>' +
        '<div class="mt-1.5 h-1 bg-slate-800 rounded-full overflow-hidden"><div class="h-full bg-brand" style="width:' +
          (g.count ? Math.round((g.count - d.fresh) / g.count * 100) : 0) + '%"></div></div></div>' +
        '<i class="fas fa-chevron-right text-slate-600"></i></button>';
    }).join('');

    return '<div class="max-w-xl mx-auto pb-24 px-4 pt-6">' +
      '<h1 class="text-xl font-extrabold mb-3">学習する</h1>' +
      '<div class="flex gap-2 overflow-x-auto pb-2 mb-3 no-scrollbar">' + tabBtn + '</div>' +
      '<button data-go="session" data-deck="' + deck + '" data-group="all" class="w-full bg-brand hover:bg-brand-dark text-white font-bold rounded-xl py-3 mb-3 active:scale-95 transition">' +
        '<i class="fas fa-shuffle mr-2"></i>全体からおまかせ出題</button>' +
      '<div class="space-y-2">' + list + '</div>' +
      VF.nav('decks') + '</div>';
  };

  function deckGroups(deck) {
    const m = VF.DATA.meta;
    if (deck === 'etym') {
      // 接頭辞・接尾辞・語根それぞれを意味（テーマ大分類）でグルーピング
      return (m.etym_groups || []).map(g => ({
        key: g.key,
        cat: g.category,
        label: g.theme,
        count: g.count
      }));
    }
    if (deck === 'phrases') {
      // 全部バージョン: 意味カテゴリ別48セクション
      if (VF.useFullPhrases()) {
        return (m.phrase_full_sections || []).map(s => ({
          key: s.section,
          label: '#' + String(s.section).padStart(2, '0') + ' ' + s.title,
          count: s.count
        }));
      }
      // 英熟語ターゲット1000 公式パート構成に準拠
      return (m.phrase_parts || []).map(p => ({
        key: p.section,
        label: p.code + '：' + p.title + '（' + p.range[0] + '–' + p.range[1] + '）',
        count: p.count
      }));
    }
    // 単語・全部バージョン: 意味カテゴリ別53セクション（名前付き・可変長）
    if (VF.useFullWords() && (m.word_full_sections || []).length) {
      return m.word_full_sections.map(s => ({
        key: s.section, label: s.title, count: s.count
      }));
    }
    const n = VF.wordSections();
    const out = [];
    for (let i = 1; i <= n; i++) {
      const arr = VF.deckCards(deck, i);
      const lbl = 'Section ' + i + '（' + ((i-1)*100+1) + '–' + ((i-1)*100+arr.length) + '）';
      out.push({ key: i, label: lbl, count: arr.length });
    }
    return out;
  }

  function sectionDue(deck, group) {
    const cards = VF.deckCards(deck, group);
    const dueBefore = Store.dueLimit(Date.now());   // 期限は日単位で判定（store.js dueLimit 参照）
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

  // 全セクションの due/fresh を1回の走査で集計: { groupKey: {due, fresh} }
  // 従来はセクション毎に deckCards()（全カード正規化＋filter）と
  // Store.getAllCards()（604KB JSON.parse）を繰り返し O(sections×N) だった。
  // カード取得・状態パースとも描画毎に1回で済む。
  function allSectionDue(deck) {
    const cards = VF.deckCards(deck); // group未指定 = 全カード（group属性付き）
    const dueBefore = Store.dueLimit(Date.now());   // 期限は日単位で判定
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
