/* 画面遷移・描画・ナビ・カード詳細（app.js から切り出し／内容は無変更）
 * 注: window.VF の公開はこのファイルで行う。views.js / session*.js /
 *     flashcard.js は読み込み時に window.VF を捕捉するため、
 *     それらより前に実行される必要がある（app.js は最後に読み込まれる）。
 */
(function () {
  'use strict';
  const ns = (window.__VFApp = window.__VFApp || {});
  const app = document.getElementById('app');
  const esc = s => (s == null ? '' : String(s)).replace(/[&<>"]/g, c => ({ '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;' }[c]));
  window.__esc = esc;
  const DATA = ns.DATA;
  const deckCards = ns.deckCards;
  const searchDeckCards = ns.searchDeckCards;
  const cardDetail = ns.cardDetail;
  const catLabel = ns.catLabel;
  const wordSections = ns.wordSections;
  const useFullWords = ns.useFullWords;
  const loadFullWords = ns.loadFullWords;
  const loadLeapWords = ns.loadLeapWords;
  const useFullPhrases = ns.useFullPhrases;
  const loadFullPhrases = ns.loadFullPhrases;
  const etymCardsFor = ns.etymCardsFor;
  const themeOf = ns.themeOf;
  const rootThemeOf = ns.rootThemeOf;
  const categoryOf = ns.categoryOf;
  const debugThemeCounts = ns.debugThemeCounts;
  // 遅延解決ブリッジ: bindSettings は app-settings.js（後読み込み）で定義される
  function bindSettings() { return ns.bindSettings.apply(null, arguments); }

  const STATE = { route: 'home', opts: {}, session: null };
  let browseSearchTimer;

  // ====== ルーター ======
  function go(route, opts) {
    const refresh = route === STATE.route && opts == null;
    if (route !== STATE.route) {
      while (modalStack.length) modalStack[modalStack.length - 1].close('route-change');
      if (STATE.route === 'session') window.__VFSession?.cleanupKeys();
      if (STATE.route === 'flash') window.__flashCleanup?.();
    }
    if (!refresh) {
      STATE.route = route;
      STATE.opts = opts || {};
      window.VFStudyTime?.routeChanged();
    }
    if (refresh && route === 'browse') {
      const results = document.getElementById('browse-results');
      if (results) {
        refreshBrowseResults(results);
        return;
      }
    }
    render(refresh);
  }
  window.__go = go;

  function render(keepScroll = false) {
    clearTimeout(browseSearchTimer);
    const focused = document.activeElement;
    const setting = STATE.route === 'settings' && ['data-theme','data-kb-align','data-dataset',
      'data-phrase-dataset','data-kb-reset'].find(name => focused?.hasAttribute(name));
    const focusedDeck = keepScroll && STATE.route === 'decks'
      ? document.activeElement?.closest('.vf-tab')?.dataset.deck
      : null;
    if (STATE.route === 'home') app.innerHTML = renderHome();
    else if (STATE.route === 'decks') app.innerHTML = renderDecks(STATE.opts.deck);
    else if (STATE.route === 'stats') app.innerHTML = renderStats();
    else if (STATE.route === 'browse') app.innerHTML = renderBrowse(STATE.opts.deck);
    else if (STATE.route === 'settings') app.innerHTML = renderSettings();
    else if (STATE.route === 'feedback') app.innerHTML = window.renderFeedback ? window.renderFeedback() : renderHome();
    else return; // セッションとフラッシュカードは自前描画
    bindGlobal();
    if (focusedDeck) {
      app.querySelector('.vf-tab[data-deck="' + focusedDeck + '"]')?.focus({ preventScroll: true });
    }
    if (setting) {
      const row = app.querySelector('[' + setting + '="' + CSS.escape(focused.getAttribute(setting)) + '"]');
      row?.focus({ preventScroll:true });
      if (row) return;
    }
    if (!keepScroll) window.scrollTo(0, 0);
  }

  // ナビ
  function nav(active) {
    const item = (id, icon, label) =>
      '<button type="button" data-nav="' + id + '"' + (active === id ? ' aria-current="page"' : '') +
      ' class="flex-1 min-h-[50px] flex flex-col items-center justify-center gap-0.5 py-2 ' +
      (active === id ? 'text-brand font-bold' : 'text-slate-400') + '">' +
      '<i class="fas ' + icon + ' text-base" aria-hidden="true"></i><span class="text-xs font-medium">' + label + '</span></button>';
    return '<nav aria-label="メインナビゲーション" class="fixed bottom-0 inset-x-0 z-40 bg-slate-900/95 backdrop-blur border-t border-slate-800 flex max-w-xl mx-auto">' +
      item('home', 'fa-house', 'ホーム') +
      item('decks', 'fa-layer-group', '学習') +
      item('browse', 'fa-list', '一覧') +
      item('stats', 'fa-chart-line', '統計') +
      item('settings', 'fa-gear', '設定') +
      '</nav>';
  }

  function bindNavigation(root) {
    root.querySelectorAll('[data-nav]').forEach(b => {
      b.onclick = event => {
        const route = b.dataset.nav;
        const opts = route === 'decks' || route === 'browse' ? { deck: 'words' } : {};
        go(route, opts);
        if (event?.detail === 0) app.querySelector('nav [aria-current=page]')?.focus({ preventScroll:true });
      };
    });
  }

  function bindGlobal() {
    bindNavigation(app);
    document.querySelectorAll('[data-go]').forEach(b => {
      b.onclick = event => {
        const r = b.getAttribute('data-go');
        const d = b.getAttribute('data-deck');
        const g = b.getAttribute('data-group');
        if (r === 'session') { window.__startSession(d, g); return; }
        go(r, { deck: d, group: g });
        if (r === 'decks' && event.detail === 0 && b.matches('.vf-tab')) {
          app.querySelector('.vf-tab[aria-pressed="true"]')?.focus({ preventScroll: true });
        }
      };
    });

    // 上限到達後の「あと20件続ける」
    document.querySelectorAll('[data-extra-review]').forEach(b => {
      b.onclick = () => { if (window.__VFSession && window.__VFSession.continueReview) window.__VFSession.continueReview(); };
    });

    // フラッシュカードモード入口
    const fe = document.getElementById('flash-entry');
    if (fe) fe.onclick = () => window.__openFlash(window.__browseFilter.deck);

    // 一覧: タブ切替・検索・詳細
    const bq = document.getElementById('browse-q');
    if (bq) bindBrowse(bq);
    else document.querySelectorAll('[data-detail]').forEach(b => {
      b.onclick = () => showDetail(b.dataset.detail, b.dataset.deck, b);
    });

    // 設定操作
    bindSettings();
    // カロ（案内役）。最初に見た画面だけ自動で開く
    if (window.VFKaro) window.VFKaro.bind(app);
  }

  // 検索待ちや同期で行を再生成するとき、実際に一覧内にあったフォーカスだけを戻す。
  // IME中の入力欄や表示中のモーダルからフォーカスを奪わない。
  function refreshBrowseResults(results) {
    const active = document.activeElement;
    const row = active?.closest?.('[data-detail]');
    const key = row && results.contains(row) ? { id: row.dataset.detail, deck: row.dataset.deck } : null;
    const more = active?.id === 'browse-more' && results.contains(active);
    results.innerHTML = window.renderBrowseResults();
    if ((!key && !more) || modalStack.length) return;
    const replacement = key
      ? Array.from(results.querySelectorAll('[data-detail]')).find(el => el.dataset.detail === key.id && el.dataset.deck === key.deck)
      : results.querySelector('#browse-more');
    (replacement || document.getElementById('browse-q'))?.focus();
  }

  function bindBrowse(input) {
    const filter = window.__browseFilter;
    const pageSize = window.__browsePage;
    const results = document.getElementById('browse-results');
    let composing = false;
    function scheduleSearch() {
      clearTimeout(browseSearchTimer);
      browseSearchTimer = setTimeout(() => {
        if (STATE.route !== 'browse' || !input.isConnected || composing) return;
        filter.q = input.value;
        filter.limit = pageSize;
        refreshBrowseResults(results);
      }, 200);
    }
    input.oninput = event => {
      if (!composing && !event.isComposing) scheduleSearch();
    };
    input.addEventListener('compositionstart', () => {
      composing = true;
      clearTimeout(browseSearchTimer);
    });
    input.addEventListener('compositionend', () => {
      composing = false;
      scheduleSearch();
    });

    document.querySelectorAll('[data-browse-tab]').forEach(b => {
      b.onclick = event => {
        filter.q = '';
        const tab = b.dataset.browseTab;
        go('browse', { deck: tab });
        if (event.detail === 0) app.querySelector('[data-browse-tab="' + tab + '"]').focus({ preventScroll: true });
      };
    });
    results.onclick = event => {
      const card = event.target.closest('[data-detail]');
      if (card) showDetail(card.dataset.detail, card.dataset.deck, card);
      const more = event.target.closest('#browse-more');
      if (more) {
        const firstNewRow = filter.limit;
        const byKeyboard = event.detail === 0 && document.activeElement === more;
        filter.limit += pageSize;
        results.innerHTML = window.renderBrowseResults();
        if (byKeyboard) {
          results.querySelectorAll('[data-detail]')[firstNewRow]?.focus({ preventScroll: true });
        }
      }
    };
  }

  function showDetail(id, deck, opener) {
    const card = cardDetail(id, deck);
    if (!card) return;
    if (deck !== 'words' && deck !== 'phrases') {
      window.__showEtymDetail(card, opener);
      return;
    }
    const st = Store.getCard(id);
    // <br>を活かして複数品詞の改行を再現（エスケープ後に戻す）
    const br = s => esc(s).replace(/&lt;br&gt;/gi, '<br>');
    const stateLabel = !st || st.state === 'new' ? '未学習'
      : (st.stability >= 21 ? '成熟（記憶定着）' : '学習中');
    // 全部バージョン：CSVの列（発音記号・品詞・意味・補足・例文・例文訳）をそのまま表示
    const etymLinks = card.full ? renderEtymLinkChips(etymCardsFor(card.id)) : '';
    const fullInfo = card.full ?
      ((card.ipa ? '<div class="text-sm text-slate-400 mt-1">' + br(card.ipa) + (card.pos ? ' <span class="text-xs px-2 py-0.5 rounded-full bg-slate-800 ml-1">' + esc(card.pos) + '</span>' : '') + '</div>' : '') +
       '<div class="text-slate-200 mt-2 leading-relaxed">' + br(card.meaning) + '</div>' +
       (card.note ? '<div class="mt-3 bg-slate-800/50 rounded-xl p-3 text-xs text-slate-300 leading-relaxed"><div class="text-xs text-slate-400 font-bold mb-1"><i class="fas fa-circle-info mr-1" aria-hidden="true"></i>補足</div>' + br(card.note) + '</div>' : '') +
       (card.example ? '<div class="mt-3 bg-slate-800/50 rounded-xl p-3 text-xs leading-relaxed"><div class="text-xs text-slate-400 font-bold mb-1"><i class="fas fa-quote-left mr-1" aria-hidden="true"></i>例文</div>' +
         '<div class="text-slate-200 vf-word">' + br(card.example) + '</div>' +
         (card.exampleJa ? '<div class="text-slate-400 mt-1.5">' + br(card.exampleJa) + '</div>' : '') + '</div>' : '') +
       (card.etym || etymLinks ? '<div class="mt-3 bg-slate-800/50 rounded-xl p-3 text-xs text-slate-300 leading-relaxed"><div class="text-xs text-slate-400 font-bold mb-1"><i class="fas fa-dna mr-1" aria-hidden="true"></i>語源</div>' + (card.etym ? br(card.etym) : '') + etymLinks + '</div>' : '') +
       (card.syn ? '<div class="mt-3 bg-slate-800/50 rounded-xl p-3 text-xs text-slate-300 leading-relaxed"><div class="text-xs text-slate-400 font-bold mb-1"><i class="fas fa-tags mr-1" aria-hidden="true"></i>類義語グループ</div>' + br(card.syn) + '</div>' : ''))
      : '<div class="text-slate-200 mt-2">' + br(card.meaning) + '</div>';
    const html =
      '<div id="vf-modal" class="fixed inset-0 z-50 bg-black/70 flex items-end sm:items-center justify-center">' +
        '<div class="bg-slate-900 w-full max-w-xl rounded-t-3xl sm:rounded-3xl border border-slate-800 p-6 max-h-[85vh] overflow-y-auto">' +
          '<div class="flex justify-between items-start mb-3"><div class="min-w-0 flex-1">' +
            '<div class="text-2xl font-bold vf-word">' + esc(card.term) + '</div>' +
            fullInfo + '</div>' +
            '<button type="button" id="vf-close" class="vf-iconbtn vf-iconbtn-end text-slate-400" aria-label="閉じる"><i class="fas fa-xmark text-xl" aria-hidden="true"></i></button></div>' +
          '<div class="flex gap-2 text-xs mt-4 flex-wrap">' +
            '<span class="px-2.5 py-1 rounded-full bg-slate-800">' + stateLabel + '</span>' +
            (st && st.due ? '<span class="px-2.5 py-1 rounded-full bg-slate-800 vf-num">次回: ' + new Date(st.due).toLocaleDateString('ja-JP') + '</span>' : '') +
            (st && st.lapses ? '<span class="px-2.5 py-1 rounded-full vf-badge-danger vf-num">間違い ' + esc(st.lapses) + '回</span>' : '') +
          '</div></div></div>';
    document.body.insertAdjacentHTML('beforeend', html);
    window.__attachModal(document.getElementById('vf-modal'), document.getElementById('vf-close'), card.term, { opener });
    bindEtymChips(document.getElementById('vf-modal'));
  }

  // モーダルを重ねた場合も、背面とそのショートカットを非活性にする。
  const modalStack = [];
  window.__attachModal = function (modal, closeBtn, label, { dismissible = true, opener = document.activeElement, onClose } = {}) {
    if (!modal) return function () {};
    const previous = modalStack[modalStack.length - 1];
    const siblings = previous ? [previous.modal] : [...document.body.children];
    const background = siblings.filter(el => el !== modal && !el.inert);
    background.forEach(el => { el.inert = true; });
    modal.setAttribute('role', 'dialog');
    modal.setAttribute('aria-modal', 'true');
    if (label) modal.setAttribute('aria-label', label);
    modal.tabIndex = -1;
    const entry = { modal, dismissible, close };
    modalStack.push(entry);
    // Storage failure can replace the whole shell during a decision. Clear
    // detached layers from the top down so no hidden trap survives a stop.
    const observer = new MutationObserver(() => {
      while (modalStack.length && !modalStack[modalStack.length - 1].modal.isConnected) {
        modalStack[modalStack.length - 1].close('route-change');
      }
    });
    observer.observe(document.body, { childList:true });

    function close(reason) {
      if (modalStack[modalStack.length - 1] !== entry) return;
      observer.disconnect();
      modalStack.pop();
      modal.dispatchEvent(new Event('vf-before-dismiss', { bubbles: true }));
      modal.remove();
      background.forEach(el => { el.inert = false; });
      if (opener !== document.body && opener?.isConnected && typeof opener.focus === 'function') {
        opener.focus({ preventScroll: true });
      }
      if (document.activeElement === document.body) {
        const fallback = previous?.modal || document.getElementById('browse-q') || app;
        if (fallback === app) app.tabIndex = -1;
        fallback.focus({ preventScroll: true });
      }
      if (onClose) onClose(reason);
    }

    if (closeBtn) closeBtn.onclick = close;
    if (dismissible) modal.onclick = e => { if (e.target === modal) close(); };
    modal.addEventListener('keydown', e => e.stopPropagation());
    modal.focus({ preventScroll: true });
    return close;
  };

  document.addEventListener('keydown', e => {
    const top = modalStack[modalStack.length - 1];
    if (!top) return;
    if (e.key === 'Escape' || e.key === 'Tab' || !top.modal.contains(e.target)) {
      e.stopImmediatePropagation();
      e.preventDefault();
    }
    if (e.key === 'Escape' && top.dismissible && !e.repeat) top.close();
    if (e.key !== 'Tab') return;
    // Re-evaluate after zoom or rotation, when a short notice may overflow.
    const body = top.modal.querySelector('.vf-dialog-panel p');
    if (body) body.tabIndex = body.scrollHeight > body.clientHeight ? 0 : -1;
    const controls = [...top.modal.querySelectorAll('button, a[href], input, select, textarea, [tabindex]')]
      .filter(el => el.tabIndex >= 0 && !el.matches(':disabled') &&
        el.getClientRects().length && getComputedStyle(el).visibility !== 'hidden');
    const index = controls.indexOf(document.activeElement);
    const next = e.shiftKey ? (index <= 0 ? controls.length - 1 : index - 1)
      : (index + 1) % controls.length;
    (controls[next] || top.modal).focus();
  }, true);

  // The recovery editor can be inert before we open. Mount beside it, using
  // the same focus trap, shortcuts, dismissals and glass surface as details.
  let dialogId = 0;
  ns.dialog = function (message, { title = 'お知らせ', action, alternative, danger = false } = {}) {
    if (!app.isConnected) {
      // A failed storage transaction replaces the app with a terminal alert.
      // Preserve the recovery notice there, without offering further actions.
      const alert = document.querySelector('body > main[role="alert"]');
      if (alert && !action) {
        const note = document.createElement('p');
        note.textContent = message;
        alert.prepend(note);
      }
      return Promise.resolve(false);
    }
    return new Promise(resolve => {
      const modal = document.createElement('div');
      const id = 'vf-dialog-' + ++dialogId;
      modal.className = 'vf-dialog';
      modal.setAttribute('aria-labelledby', id + '-title');
      modal.setAttribute('aria-describedby', id + '-body');
      modal.innerHTML =
        '<div class="vf-dialog-panel bg-slate-900">' +
          '<header><span aria-hidden="true" class="' + (danger ? 'vf-badge-danger' : 'vf-badge-steel') +
          '"><i class="fas ' + (danger ? 'fa-triangle-exclamation' : 'fa-circle-info') + '"></i></span>' +
          '<h2 id="' + id + '-title"></h2></header>' +
          '<p id="' + id + '-body"></p><footer></footer>' +
        '</div>';
      modal.querySelector('h2').textContent = title;
      modal.querySelector('p').textContent = message;
      const actions = modal.querySelector('footer');
      function button(key, label) {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = key === 'accept' ? 'vf-btn-primary' : 'vf-btn-secondary';
        b.dataset.dialog = key;
        b.textContent = label;
        b.onclick = e => { if (e.detail < 2) close(key); };
        actions.append(b);
      }
      if (action) button('cancel', 'キャンセル');
      if (alternative) button('alternative', alternative);
      button('accept', action || '閉じる');
      modal.addEventListener('keydown', e => {
        if (e.repeat && (e.key === 'Enter' || e.key === ' ')) e.preventDefault();
      });
      document.body.append(modal);
      const close = window.__attachModal(modal, null, null, {
        onClose(reason) {
          if (!app.isConnected) return resolve(false);
          resolve(reason === 'alternative' ? 'alternative' : reason === 'accept');
        }
      });
      const body = modal.querySelector('p');
      if (body.scrollHeight > body.clientHeight) body.tabIndex = 0;
      actions.firstElementChild.focus();
    });
  };

  // 語源カードへのリンクチップ（タップで語源詳細モーダルを開く）
  function etymLinkChips(cardId) {
    return renderEtymLinkChips(etymCardsFor(cardId));
  }
  function renderEtymLinkChips(list) {
    if (!list.length) return '';
    return '<div class="flex flex-wrap gap-2 mt-2">' + list.map(e =>
      '<button type="button" data-etym-link="' + esc(e.id) + '" class="vf-etym-chip">' +
        '<i class="fas fa-dna text-xs" aria-hidden="true"></i>' + esc((e.headword || '').split('（')[0]) +
        '<span class="font-normal">' + esc((e.core || '').slice(0, 8)) + '</span></button>').join('') + '</div>';
  }
  window.__etymLinkChips = etymLinkChips;
  // チップのクリックをバインド（root要素配下の [data-etym-link] 全て）
  function bindEtymChips(root) {
    if (!root) return;
    root.querySelectorAll('[data-etym-link]').forEach(b => {
      b.onclick = (ev) => {
        ev.stopPropagation();
        const e = cardDetail(b.dataset.etymLink, 'etym');
        if (e && window.__showEtymDetail) window.__showEtymDetail(e, b);
      };
    });
  }
  window.__bindEtymChips = bindEtymChips;

  window.VF = { DATA, STATE, go, deckCards, searchDeckCards, catLabel, nav, bindNavigation, wordSections, useFullWords, loadFullWords, loadLeapWords, useFullPhrases, loadFullPhrases, etymCardsFor,
    // 語根テーマ索引（app-data.js）。themeOf は語根以外（単語・熟語）で null を返す。
    themeOf, rootThemeOf, categoryOf, debugThemeCounts };
  window.__showCardDetail = showDetail;

  ns.STATE = STATE;
  ns.go = go;
  ns.render = render;
  ns.nav = nav;
  ns.bindGlobal = bindGlobal;
  ns.showDetail = showDetail;
  ns.etymLinkChips = etymLinkChips;
  ns.bindEtymChips = bindEtymChips;
})();
