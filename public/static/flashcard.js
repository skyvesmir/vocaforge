/* フラッシュカードモード
 * - デッキ（単語/熟語/語源）とセクションを選択
 * - カードをめくって表⇄裏を確認（自己採点なしの自由閲覧）
 * - 表裏の向き（英→日 / 日→英）切替、シャッフル、苦手チェック
 * 学習科学ガイド: 想起を促すため、まず表で「思い出してから」裏を見る運用を推奨
 */
(function () {
  'use strict';
  const VF = window.VF;
  const esc = window.__esc;
  const app = document.getElementById('app');

  const FC = {
    deck: 'words',
    group: null,
    front: 'term',   // 'term'(英→日) or 'meaning'(日→英)
    cards: [],
    idx: 0,
    flipped: false,
    shuffled: false,
    starred: {}      // このセッション内の「あとで」マーク
  };

  // ====== セクション選択画面 ======
  function setFlashRoute(route) {
    VF.STATE.route = route;
    window.VFStudyTime?.routeChanged();
  }

  function openPicker(deck) {
    FC.deck = deck || FC.deck;
    setFlashRoute('flash-pick');
    app.innerHTML = renderPicker();
    bindPicker();
    window.scrollTo(0, 0);
  }
  window.__openFlash = openPicker;

  function groups(deck) {
    const m = VF.DATA.meta;
    if (deck === 'etym') {
      // 接頭辞・接尾辞・語根それぞれを意味（テーマ大分類）でグルーピング
      return (m.etym_groups || []).map(g => ({
        key: g.key, cat: g.category, label: g.theme,
        count: g.count, sub: VF.catLabel(g.category)
      }));
    }
    if (deck === 'phrases') {
      // 全部バージョン: 意味カテゴリ刅48セクション
      if (VF.useFullPhrases()) {
        return (m.phrase_full_sections || []).map(s => ({
          key: s.section, label: '#' + String(s.section).padStart(2, '0') + ' ' + s.title, count: s.count, sub: ''
        }));
      }
      return (m.phrase_parts || []).map(p => ({
        key: p.section, label: p.code + '：' + p.title, count: p.count, sub: p.range[0] + '–' + p.range[1]
      }));
    }
    // 単語・全部バージョン: 意味カテゴリ別セクション（名前付き・可変長）
    if (VF.useFullWords() && (m.word_full_sections || []).length) {
      return m.word_full_sections.map(s => ({
        key: s.section, label: s.title, count: s.count, sub: ''
      }));
    }
    const out = [];
    for (let i = 1; i <= VF.wordSections(); i++) {
      const arr = VF.deckCards('words', i);
      out.push({ key: i, label: 'Section ' + i, count: arr.length, sub: ((i-1)*100+1) + '–' + ((i-1)*100+arr.length) });
    }
    return out;
  }

  function renderPicker() {
    const tabs = [['words', '英単語'], ['phrases', '英熟語'], ['etym', '語源']];
    const tabBtn = tabs.map(([d, l]) =>
      '<button type="button" data-fc-tab="' + d + '" aria-pressed="' + (d === FC.deck ? 'true' : 'false') + '" class="vb-seg-btn ' +
      (d === FC.deck ? 'is-active' : '') + '">' + l + '</button>').join('');

    const gs = groups(FC.deck);
    let lastCat = null;
    const list = gs.map(g => {
      let header = '';
      if (FC.deck === 'etym' && g.cat && g.cat !== lastCat) {
        lastCat = g.cat;
        header = '<h2 class="text-xs font-bold text-amber-300 mt-3 mb-1 px-1">' + esc(VF.catLabel(g.cat)) + '</h2>';
      }
      return header +
      '<button type="button" data-fc-sec="' + esc(g.key) + '" class="w-full flex items-center gap-3 bg-slate-800 hover:bg-slate-700 border border-slate-800 rounded-xl p-3.5 text-left transition">' +
        '<span class="w-9 h-9 rounded-lg vf-badge-ember flex items-center justify-center shrink-0"><i class="fas fa-clone" aria-hidden="true"></i></span>' +
        '<div class="flex-1 min-w-0"><div class="font-bold text-sm truncate">' + esc(g.label) + '</div>' +
        '<div class="text-xs text-slate-400 vf-num">' + esc(g.count) + '枚' + (g.sub ? ' ・ ' + esc(g.sub) : '') + '</div></div>' +
        '<i class="fas fa-chevron-right text-xs text-slate-500" aria-hidden="true"></i></button>';
    }).join('');

    // 枠・見出し・タブ・「全セクション」はBundle4、Sectionの並びだけBundle5
    return '<div class="vb-browse max-w-xl lg:max-w-3xl mx-auto pb-28 px-4 pt-5">' +
      '<div class="flex items-center gap-3 mb-3">' +
        '<button type="button" id="fc-back" class="vf-iconbtn text-slate-400 hover:text-white" aria-label="戻る"><i class="fas fa-arrow-left text-lg" aria-hidden="true"></i></button>' +
        '<h1 class="text-xl font-bold"><i class="fas fa-clone mr-1.5" style="color:var(--vf-heat)" aria-hidden="true"></i>フラッシュカード</h1></div>' +
      '<p class="text-xs text-slate-400 leading-relaxed mb-4">セクションを選ぶとカードをめくって学習できます。まず表で思い出してから裏を確認しましょう（能動的想起）。</p>' +
      '<div class="bg-slate-900 vb-assembly mb-3"><div class="vb-rail-3" role="group" aria-label="デッキ">' + tabBtn + '</div></div>' +
      '<button type="button" data-fc-sec="all" class="w-full min-h-[48px] mb-4 bg-slate-900 hover:bg-slate-800 border border-slate-800 vb-bar-brass font-bold rounded-2xl py-3 transition-colors" style="color:var(--vf-heat)">' +
        '<i class="fas fa-layer-group mr-2" aria-hidden="true"></i>全セクションまとめて</button>' +
      '<div class="bg-slate-900 border border-slate-800 rounded-2xl p-3 space-y-2">' + list + '</div>' +
      VF.nav('browse') + '</div>';
  }

  function bindPicker() {
    document.getElementById('fc-back').onclick = () => VF.go('browse', { deck: FC.deck });
    document.querySelectorAll('[data-fc-tab]').forEach(b => {
      b.onclick = event => {
        openPicker(b.dataset.fcTab);
        if (event.detail === 0) app.querySelector('[data-fc-tab][aria-pressed="true"]').focus({ preventScroll: true });
      };
    });
    document.querySelectorAll('[data-fc-sec]').forEach(b => {
      b.onclick = () => startFlash(FC.deck, b.getAttribute('data-fc-sec'));
    });
    VF.bindNavigation(app);
  }

  // ====== フラッシュカード本体 ======
  function startFlash(deck, group) {
    FC.deck = deck;
    FC.group = group;
    FC.cards = VF.deckCards(deck, group);
    FC.idx = 0;
    FC.flipped = false;
    FC.shuffled = false;
    FC.starred = {};
    // 語源は英→日（接辞→コア意味）をデフォルトに
    renderCard();
  }

  function currentLabel() {
    if (FC.deck === 'etym') {
      if (FC.group === 'all') return '全グループ';
      const c = FC.cards[FC.idx];
      return c ? (VF.catLabel(c.sub) + '・' + c.themeGroup) : FC.group;
    }
    const m = VF.DATA.meta;
    if (FC.group === 'all') return FC.deck === 'words' ? '全Section' : '全Part';
    if (FC.deck === 'phrases') {
      if (VF.useFullPhrases()) {
        const s = (m.phrase_full_sections || []).find(x => String(x.section) === String(FC.group));
        return s ? '#' + String(s.section).padStart(2, '0') + ' ' + s.title : '#' + FC.group;
      }
      const p = (m.phrase_parts || []).find(x => String(x.section) === String(FC.group));
      return p ? p.code : 'Part ' + FC.group;
    }
    if (VF.useFullWords()) {
      const s = (m.word_full_sections || []).find(x => String(x.section) === String(FC.group));
      if (s) return s.title;
    }
    return 'Section ' + FC.group;
  }

  function renderCard() {
    const total = FC.cards.length;
    if (total === 0) {
      cleanupKey();
      setFlashRoute('flash-message');
      app.innerHTML = '<div class="p-10 text-center text-slate-400">カードがありません' +
        '<button type="button" id="fc-empty-back" class="vf-btn-secondary mt-4 w-full">一覧へ戻る</button></div>';
      document.getElementById('fc-empty-back').onclick = () => VF.go('browse', { deck: FC.deck });
      return;
    }
    if (VF.STATE.route !== 'flash') setFlashRoute('flash');
    const card = FC.cards[FC.idx];
    const st = Store.getCard(card.id);
    const learned = st && st.state !== 'new';

    const frontBig = FC.front === 'term';
    const meaning = window.__VFSession.meaningHtml(card.meaning, card.pos);
    const meaningSize = (card.meaning || '').length > 26 ? 'text-base sm:text-xl' : 'text-xl sm:text-2xl';
    const frontHtml = frontBig ? esc(card.term) : meaning;
    const backHtml = frontBig ? meaning : esc(card.term);

    const dirLabel = FC.front === 'term' ? '英 → 日' : '日 → 英';
    const star = FC.starred[card.id];

    const head =
      '<header class="sticky top-0 bg-slate-950/90 backdrop-blur z-10 px-4 pt-4 pb-2">' +
        '<div class="max-w-xl mx-auto flex items-center gap-3">' +
          '<button type="button" id="fc-exit" class="vf-iconbtn text-slate-400 hover:text-white" aria-label="フラッシュカードをやめる"><i class="fas fa-xmark text-xl" aria-hidden="true"></i></button>' +
          '<div class="flex-1"><div class="text-xs text-slate-400">' + esc(currentLabel()) + '</div>' +
            '<div class="h-1.5 mt-1 bg-slate-800 rounded-full overflow-hidden"><div class="h-full vf-heat-bar" style="width:' + Math.round(((FC.idx + 1) / total) * 100) + '%"></div></div></div>' +
          '<span class="text-xs text-slate-300 font-bold vf-num">' + (FC.idx + 1) + '/' + total + '</span>' +
        '</div></header>';

    const toolbar =
      '<div class="flex items-center justify-center gap-2 mb-4 flex-wrap">' +
        '<button type="button" id="fc-dir" class="vf-fc-tool"><i class="fas fa-right-left" aria-hidden="true"></i><span>' + dirLabel + '</span></button>' +
        '<button type="button" id="fc-shuffle" aria-pressed="' + (FC.shuffled ? 'true' : 'false') + '" class="vf-fc-tool ' + (FC.shuffled ? 'is-on' : '') + '"><i class="fas fa-shuffle" aria-hidden="true"></i><span>シャッフル</span></button>' +
        '<button type="button" id="fc-star" aria-pressed="' + (star ? 'true' : 'false') + '" class="vf-fc-tool ' + (star ? 'is-on' : '') + '"><i class="fa' + (star ? 's' : 'r') + ' fa-star" aria-hidden="true"></i><span>あとで</span></button>' +
      '</div>';

    const etymHint = (card.deck === 'etym' && card.etymRef && FC.flipped)
      ? '<div class="mt-3 text-xs text-amber-300">タップで詳細（派生語・覚え方）</div>' : '';
    const br = s => esc(s).replace(/&lt;br&gt;/gi, '<br>');
    const fullBack = (FC.flipped && card.full) ?
      ((card.ipa ? '<div class="mt-2 text-sm text-slate-400">' + br(card.ipa) +
          (card.pos ? ' <span class="text-xs px-2 py-0.5 rounded-full bg-slate-800 ml-1">' + esc(card.pos) + '</span>' : '') + '</div>' : '') +
       (card.example ? '<div class="mt-4 text-left bg-slate-800/50 rounded-xl p-3 text-xs leading-relaxed">' +
          '<div class="text-xs text-slate-400 font-bold mb-1"><i class="fas fa-quote-left mr-1" aria-hidden="true"></i>例文</div>' +
          '<div class="text-slate-200 vf-word">' + br(card.example) + '</div>' +
          (card.exampleJa ? '<div class="text-slate-400 mt-1.5">' + br(card.exampleJa) + '</div>' : '') + '</div>' : '') +
       (card.note ? '<div class="mt-2 text-left bg-slate-800/50 rounded-xl p-3 text-xs text-slate-300 leading-relaxed">' +
          '<div class="text-xs text-slate-400 font-bold mb-1"><i class="fas fa-circle-info mr-1" aria-hidden="true"></i>補足</div>' + br(card.note) + '</div>' : ''))
      : '';
    // 長い裏面では上下の自動マージンをゼロにして、スクロール先頭の文字を隠さない。
    const faceClass = 'text-center w-full min-w-0 my-auto [overflow-wrap:anywhere]';
    const cardFace = !FC.flipped
      ? '<div class="' + faceClass + '">' +
          '<div class="text-xs text-slate-400 mb-3">' + (FC.front === 'term' ? '英語' : '意味') + '</div>' +
          '<div class="' + (frontBig ? 'text-4xl vf-word' : meaningSize) + ' font-bold leading-snug">' + frontHtml + '</div>' +
          '<div class="mt-6 text-xs text-slate-400"><i class="fas fa-hand-pointer mr-1" aria-hidden="true"></i>タップして答えを見る</div></div>'
      : '<div class="' + faceClass + '">' +
          '<div class="text-xs text-slate-400 mb-2">' + (FC.front === 'term' ? '意味' : '英語') + '</div>' +
          '<div class="' + (!frontBig ? 'text-3xl vf-word' : meaningSize) + ' font-bold leading-snug">' + backHtml + '</div>' +
          fullBack +
          '<div class="mt-4 pt-4 border-t border-slate-800 text-sm text-slate-400 vf-word">' + frontHtml + '</div>' +
          etymHint + '</div>';

    const cardBox =
      '<div id="fc-card" role="button" tabindex="0" class="relative bg-slate-900 border-2 ' + (FC.flipped ? 'border-amber-500/40' : 'border-slate-800') + ' rounded-3xl px-3 pb-4 pt-8 sm:px-6 sm:pb-8 vf-fc-card overflow-y-auto flex items-start justify-center cursor-pointer select-none active:scale-[0.99] transition">' +
        cardFace +
        (learned ? '<span class="absolute top-3.5 right-3.5 text-xs font-bold px-2.5 py-0.5 rounded-full ' + (st.stability >= 21 ? 'vf-badge-quench' : 'vf-badge-steel') + '">' + (st.stability >= 21 ? '成熟' : '鍛錬中') + '</span>' : '') +
      '</div>';

    const controls =
      '<div class="flex items-center gap-3 mt-5">' +
        '<button type="button" id="fc-prev" class="vf-btn-secondary flex-1" ' + (FC.idx === 0 ? 'disabled' : '') + '><i class="fas fa-chevron-left text-xs" aria-hidden="true"></i><span>前へ</span></button>' +
        '<button type="button" id="fc-flip" class="vf-btn-primary flex-[1.4]">' + (FC.flipped ? '<i class="fas fa-rotate-left text-xs" aria-hidden="true"></i><span>表に戻す</span>' : '<i class="fas fa-sync-alt text-xs" aria-hidden="true"></i><span>めくる</span>') + '</button>' +
        '<button type="button" id="fc-next" class="vf-btn-secondary flex-1"><span>' + (FC.idx === total - 1 ? '完了' : '次へ') + '</span><i class="fas fa-chevron-right text-xs" aria-hidden="true"></i></button>' +
      '</div>' +
      '<div class="text-center text-xs text-slate-400 mt-3">← → キーで移動 ／ スペース・Enterでめくる</div>';

    const focused = document.activeElement?.closest('#fc-card,#fc-flip,#fc-dir,#fc-star,#fc-shuffle,#fc-prev,#fc-next');
    app.innerHTML = head +
      '<div class="max-w-xl mx-auto px-4 pt-3 pb-10 vf-fc-wrap">' + toolbar + cardBox + controls + '</div>';
    bindCard(card);
    if (focused) {
      const next = document.getElementById(focused.id);
      (next.disabled ? document.getElementById('fc-card') : next).focus({ preventScroll:true });
    }
  }

  function bindCard(card) {
    const total = FC.cards.length;
    const flip = () => {
      FC.flipped = !FC.flipped;
      renderCard();
    };
    const next = () => {
      if (FC.idx < total - 1) { FC.idx++; FC.flipped = false; renderCard(); }
      else finishFlash();
    };
    const prev = () => { if (FC.idx > 0) { FC.idx--; FC.flipped = false; renderCard(); } };

    document.getElementById('fc-exit').onclick = exit;
    document.getElementById('fc-flip').onclick = flip;
    document.getElementById('fc-next').onclick = next;
    document.getElementById('fc-prev').onclick = prev;
    const fcCard = document.getElementById('fc-card');
    fcCard.onclick = () => {
      if (FC.flipped && card.deck === 'etym' && card.etymRef) {
        window.__showEtymDetail(card.etymRef, fcCard);
        return;
      }
      flip();
    };
    document.getElementById('fc-dir').onclick = () => {
      FC.front = FC.front === 'term' ? 'meaning' : 'term'; FC.flipped = false; renderCard();
    };
    document.getElementById('fc-shuffle').onclick = () => {
      if (!FC.shuffled) { FC.cards = Quiz.shuffle(FC.cards); FC.shuffled = true; }
      else { FC.cards = VF.deckCards(FC.deck, FC.group); FC.shuffled = false; }
      FC.idx = 0; FC.flipped = false; renderCard();
    };
    document.getElementById('fc-star').onclick = () => {
      FC.starred[card.id] = !FC.starred[card.id]; renderCard();
    };

    // キーボード
    cleanupKey();
    FC._key = (e) => {
      if (e.key === 'ArrowRight') { e.preventDefault(); next(); }
      else if (e.key === 'ArrowLeft') { e.preventDefault(); prev(); }
      else if (e.key === ' ' || e.key === 'Enter') {
        if (e.target.closest?.('button')) return;
        e.preventDefault();
        if (e.target === fcCard) fcCard.click(); else flip();
      }
      else if (e.key === 'Escape' && !e.repeat) exit();
    };
    document.addEventListener('keydown', FC._key);
  }

  function cleanupKey() {
    if (FC._key) document.removeEventListener('keydown', FC._key);
    FC._key = null;
  }
  window.__flashCleanup = cleanupKey;

  function exit() { cleanupKey(); openPicker(FC.deck); }

  function finishFlash() {
    cleanupKey();
    setFlashRoute('flash-result');
    const starred = Object.keys(FC.starred).filter(k => FC.starred[k]).length;
    app.innerHTML =
      '<div class="max-w-xl mx-auto min-h-screen flex flex-col items-center justify-center px-6 text-center">' +
        '<div class="w-20 h-20 rounded-full bg-amber-500/20 flex items-center justify-center mb-5">' +
          '<i class="fas fa-clone text-3xl text-amber-400"></i></div>' +
        '<h1 class="text-2xl font-extrabold mb-1">ひと通り確認完了！</h1>' +
        '<p class="text-slate-400 text-sm mb-2">' + FC.cards.length + ' 枚を確認しました。</p>' +
        (starred ? '<p class="text-amber-300 text-sm mb-6"><i class="fas fa-star mr-1"></i>「あとで」マーク ' + starred + ' 枚</p>' : '<div class="mb-6"></div>') +
        '<button id="fc-quiz" class="w-full bg-brand hover:bg-brand-dark text-white font-bold rounded-xl py-3.5 mb-2"><i class="fas fa-pen mr-2"></i>このセクションをテストで定着</button>' +
        (starred ? '<button id="fc-review-star" class="w-full bg-amber-500/15 text-amber-200 border border-amber-500/30 font-bold rounded-xl py-3.5 mb-2">「あとで」だけもう一度</button>' : '') +
        '<button id="fc-again" class="w-full bg-slate-800 text-slate-200 font-bold rounded-xl py-3.5 mb-2">もう一度めくる</button>' +
        '<button id="fc-home" class="w-full text-slate-400 font-bold py-3">一覧へ戻る</button>' +
      '</div>';
    document.getElementById('fc-again').onclick = () => startFlash(FC.deck, FC.group);
    document.getElementById('fc-home').onclick = () => VF.go('browse', { deck: FC.deck });
    document.getElementById('fc-quiz').onclick = () => window.__startSession(FC.deck, FC.group);
    const rs = document.getElementById('fc-review-star');
    if (rs) rs.onclick = () => {
      FC.cards = FC.cards.filter(c => FC.starred[c.id]);
      FC.idx = 0; FC.flipped = false; FC.starred = {};
      renderCard();
    };
  }
})();
