/* 一覧（ブラウズ）ビュー — 混成版: Bundle4 の見た目（.vb-* は browse.css） */
(function () {
  'use strict';
  const VF = window.VF;
  const esc = window.__esc;

  // ====== 一覧（ブラウズ） ======
  const BROWSE_PAGE = 100;
  const browseFilter = { deck: 'words', q: '', limit: BROWSE_PAGE };
  function renderBrowseResults() {
    const d = browseFilter.deck;
    const cards = VF.searchDeckCards(d, browseFilter.q.trim().toLowerCase());
    const states = Store.getAllCards();
    const shown = cards.slice(0, browseFilter.limit);

    const rows = shown.map(c => {
      const s = states[c.id];
      const badge = !s || s.state === 'new'
        ? '<span class="text-xs text-slate-400 shrink-0">未</span>'
        : (VF.displayNumber(s.stability) >= 21 ? '<span class="text-xs font-bold text-emerald-300 shrink-0">成熟</span>'
          : '<span class="text-xs font-bold text-sky-300 shrink-0">学習中</span>');
      const meta = c.full ?
        '<span class="text-xs text-slate-400 ml-1.5">' + esc((c.ipa || '').split('<br>')[0]) + '</span>' +
        (c.pos ? '<span class="text-xs px-1.5 py-0.5 rounded bg-slate-800 text-slate-300 ml-1">' + esc(c.pos) + '</span>' : '')
        : '';
      const meaning1 = (c.meaning || '').replace(/<br\s*\/?>/gi, ' ／ ');
      return '<button data-detail="' + esc(c.id) + '" data-deck="' + esc(d) + '" class="w-full min-h-[52px] text-left flex items-center gap-3 px-3.5 py-2.5 hover:bg-slate-800 border-b border-slate-800/60">' +
        '<div class="flex-1 min-w-0"><div class="font-bold text-sm truncate text-slate-100">' + esc(c.term) + meta + '</div>' +
        '<div class="text-xs text-slate-400 truncate mt-0.5">' + esc(meaning1) + '</div></div>' + badge + '</button>';
    }).join('');

    return '<div class="text-xs text-slate-400 mb-2">' + cards.length + ' 件' + (cards.length > browseFilter.limit ? '（先頭' + browseFilter.limit + '件表示）' : '') + '</div>' +
      '<div class="bg-slate-900 border border-slate-800 rounded-xl overflow-hidden">' + (rows || '<div class="p-6 text-center text-slate-400 text-sm">該当なし</div>') + '</div>' +
      (cards.length > browseFilter.limit
        ? '<button id="browse-more" class="w-full mt-3 bg-slate-900 border border-slate-800 rounded-xl py-3 text-sm font-bold text-slate-300 active:scale-[0.99] transition">さらに' + Math.min(BROWSE_PAGE, cards.length - browseFilter.limit) + '件表示 <i class="fas fa-chevron-down ml-1"></i></button>'
        : '');
  }
  window.renderBrowse = function (deck) {
    if (deck) { browseFilter.deck = deck; browseFilter.limit = BROWSE_PAGE; }
    const tabs = [['words','英単語'],['phrases','英熟語'],['etym','語源']];
    const tabBtn = tabs.map(([k, l]) =>
      '<button type="button" data-browse-tab="' + k + '" aria-pressed="' + (k === browseFilter.deck) + '" class="vb-seg-btn ' +
      (k === browseFilter.deck ? 'is-active' : '') + '">' + l + '</button>').join('');

    return '<div class="vb-browse max-w-xl lg:max-w-3xl mx-auto pb-28 px-4 pt-5">' +
      '<h1 class="text-xl font-bold mb-3">語彙一覧</h1>' +
      // フラッシュカードモード入口（高コントラスト真鍮ジョイントガラス）
      '<button id="flash-entry" class="bg-slate-900 hover:bg-slate-800 border border-slate-800 vb-flash-entry mb-4">' +
        '<span class="vb-flash-icon" aria-hidden="true"><i class="fas fa-clone text-lg"></i></span>' +
        '<span class="flex-1 min-w-0"><span class="block font-bold text-sm text-slate-100">フラッシュカードモード</span>' +
          '<span class="block text-xs text-slate-400 mt-0.5">セクションを選んでめくる</span></span>' +
        '<i class="fas fa-chevron-right shrink-0 text-slate-400" aria-hidden="true"></i>' +
      '</button>' +
      '<div class="bg-slate-900 vb-assembly mb-3"><div class="vb-rail-3" role="group" aria-label="デッキ">' + tabBtn + '</div></div>' +
      '<div class="relative mb-3"><i class="fas fa-search absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 text-sm"></i>' +
      '<input id="browse-q" value="' + esc(browseFilter.q) + '" placeholder="検索（英語・日本語）" aria-label="語彙を検索（英語・日本語）" ' +
      'class="w-full bg-slate-900 border border-slate-800 rounded-xl pl-9 pr-3 py-2.5 text-sm"></div>' +
      '<div id="browse-results">' + renderBrowseResults() + '</div>' +
      VF.nav('browse') + '</div>';
  };

  window.renderBrowseResults = renderBrowseResults;
  window.__browseFilter = browseFilter;
  window.__browsePage = BROWSE_PAGE;
})();
