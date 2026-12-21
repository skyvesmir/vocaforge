/* 学習セッション本体 — Forge UI 刷新版（学習ロジック・FSRS・キー操作は無変更） */
(function () {
  'use strict';
  const VF = window.VF;
  const esc = window.__esc;
  const br = s => esc(s).replace(/&lt;br&gt;/gi, '<br>');
  const app = document.getElementById('app');

  const ns = (window.__VFSession = window.__VFSession || {});
  const WEAK_SESSION_SIZE = ns.WEAK_SESSION_SIZE;
  const buildQueue = ns.buildQueue;
  const weakPool = ns.weakPool;
  const pickFormat = ns.pickFormat;
  const applyGrade = ns.applyGrade;

  const WEAK_FORMAT = 'mc-ej';

  function startWeak() {
    const settings = Store.getSettings();
    const weak = weakPool();
    const queue = Quiz.shuffle(weak.slice(0, WEAK_SESSION_SIZE));
    if (queue.length === 0) {
      VF.STATE.route = 'session-message';
      app.innerHTML =
        '<main class="max-w-xl mx-auto min-h-screen flex flex-col items-center justify-center px-6 text-center">' +
        '<div class="w-16 h-16 rounded-2xl vf-badge-brass flex items-center justify-center mb-4"><i class="fas fa-medal text-3xl" aria-hidden="true"></i></div>' +
        '<h1 class="text-xl font-bold mb-1">今は集中練習の対象はありません</h1>' +
        '<p class="text-slate-400 text-sm mb-6">くり返し練習するカードは、いまのところありません。</p>' +
        '<button type="button" id="back-btn" class="vf-btn-primary px-8">戻る</button></main>';
      bindBack();
      return;
    }
    const pool = [].concat(VF.deckCards('words'), VF.deckCards('phrases'), VF.deckCards('etym'));
    VF.STATE.route = 'session';
    VF.STATE.session = {
      deck: 'weak', group: null, pool, settings,
      queue, idx: 0, total: queue.length,
      correct: 0, answered: 0, startTs: Date.now(),
      reAdd: [],
      againIds: {},
      formatLock: WEAK_FORMAT
    };
    nextCard();
  }

  function start(deck, group) {
    if (deck === 'weak') return startWeak();
    const { queue, pool, settings, reviewOnly, hiddenDue } = buildQueue(deck, group);
    if (queue.length === 0) {
      VF.STATE.route = 'session-message';
      const gDue = ns.globalDueTotal ? ns.globalDueTotal() : 0;
      const reason = hiddenDue > 0 ? 'cap' : (gDue > 0 ? 'otherDue' : 'done');
      app.innerHTML = emptyState(reviewOnly, reason, reason === 'cap' ? Math.max(hiddenDue, gDue) : gDue, settings);
      bindBack();
      const eb = $('#extra-btn');
      if (eb) eb.onclick = () => ns.continueReview();
      return;
    }
    VF.STATE.route = 'session';
    VF.STATE.session = {
      deck, group, pool, settings,
      queue, idx: 0, total: queue.length,
      correct: 0, answered: 0, startTs: Date.now(),
      reAdd: [],
      againIds: {}
    };
    nextCard();
  }
  window.__startSession = start;

  function nextCard() {
    const s = VF.STATE.session;
    if (s.idx >= s.queue.length) {
      if (s.reAdd.length) { s.queue = s.queue.concat(s.reAdd); s.reAdd = []; }
      if (s.idx >= s.queue.length) return finish();
    }
    const card = s.queue[s.idx];
    const cardState = Store.getCard(card.id);
    const isReview = !!(cardState && cardState.state && cardState.state !== 'new');
    const format = s.formatLock
      ? s.formatLock
      : ((s.againIds && s.againIds[card.id]) ? 'type-je' : pickFormat(s.settings, isReview, card));
    let pool = s.pool;
    if (card.deck) pool = s.pool.filter(p => p.deck === card.deck);
    if (pool.length < 4) pool = s.pool;
    const q = Quiz.makeQuestion(card, format, pool);
    s.current = { card, q, shownAt: Date.now() };
    renderQuestion(q, card);
  }

  // ====== 出題描画 ======
  // 出題・重複判定用の短縮表記とは分け、表示は辞書にある順序・品詞・訳を保つ。
  // 品詞ラベルが同じ行に続く資料もある。タグとして扱うのは改行だけ。
  function meaningHtml(meaning, pos) {
    const text = meaning || '';
    const prefix = pos && !text.includes('【') ? '【' + pos + '】' : '';
    const lines = text.split(/<br\s*\/?\s*>|\r?\n|(?=【[^】]+】)/i);
    const html = lines.map(line =>
      esc(line).replace(/^(【[^】]+】)/, '<span class="whitespace-nowrap font-bold">$1</span>')
    ).join('<br>');
    return '<span class="inline-block max-w-full text-left [overflow-wrap:anywhere]" data-meaning>' +
      esc(prefix) + html + '</span>';
  }
  ns.meaningHtml = meaningHtml;

  // Older rows may store the part of speech separately. Look up only
  // unlabelled choices in the same pool from which the question was made.
  function optionMeaning(option, card, session) {
    const meaning = option.full || option.meaning;
    const source = option.cardId === card.id ? card :
      (!meaning?.includes('【') && option.deck !== 'etym'
        ? session.pool.find(c => c.id === option.cardId && c.deck === option.deck) : null);
    return meaningHtml(meaning, source?.pos);
  }

  function meaningPrompt(q, card) {
    const meaning = q.promptFull || q.prompt;
    // 長い訳は小さな端末でキーボードと競合するので、行間と文字サイズを調整する。
    const size = meaning.length > 26
      ? 'text-base min-[380px]:text-lg sm:text-2xl leading-snug'
      : 'text-xl min-[360px]:text-2xl sm:text-3xl leading-relaxed text-balance';
    return '<div class="font-bold ' + size + '">' + meaningHtml(meaning, card.pos) + '</div>';
  }

  function renderQuestion(q, card) {
    const s = VF.STATE.session;
    const progress = Math.round((s.idx / Math.max(1, s.total)) * 100);
    const tag = card.deck === 'words' ? '英単語' : card.deck === 'phrases' ? '英熟語' : (VF.catLabel(card.sub) + (card.themeGroup ? '・' + card.themeGroup : ''));
    const tagIcon = card.deck === 'words' ? 'fa-font' : card.deck === 'phrases' ? 'fa-link' : 'fa-dna';
    const tagBadgeCls = card.deck === 'words' ? 'vf-badge-steel' : card.deck === 'phrases' ? 'vf-badge-quench' : 'vf-badge-brass';

    const head =
      '<header class="sticky top-0 bg-slate-950/90 z-10 px-4 pt-3 pb-2.5">' +
        '<div class="max-w-xl mx-auto">' +
          '<div class="flex items-center gap-3">' +
            '<button type="button" id="sess-quit" class="vf-iconbtn text-slate-400 hover:text-white" aria-label="出題をやめる"><i class="fas fa-xmark text-xl" aria-hidden="true"></i></button>' +
            '<div class="flex-1 h-2 bg-slate-800 rounded-full overflow-hidden">' +
              '<div class="h-full vf-heat-bar" style="width:' + progress + '%"></div>' +
            '</div>' +
            '<span class="text-xs font-bold text-slate-300 vf-num">' + Math.min(s.idx + 1, s.total) + ' / ' + s.total + '</span>' +
          '</div>' +
        '</div>' +
      '</header>';

    const metaRow =
      '<div class="flex flex-wrap items-center justify-center gap-2 mb-3">' +
        '<span class="inline-flex items-center gap-1.5 text-xs font-bold px-3 py-1 rounded-full ' + tagBadgeCls + '">' +
          '<i class="fas ' + tagIcon + '" aria-hidden="true"></i>' + esc(tag) + '</span>' +
        '<span class="text-xs font-medium px-3 py-1 rounded-full bg-slate-800 text-slate-300">' + esc(q.questionLabel) + '</span>' +
      '</div>';

    const osk = (q.format === 'cloze' || q.format === 'type-je') && useOnScreenKeyboard(s);

    let stageHtml, controlsHtml;
    if (q.format === 'cloze') {
      stageHtml =
        '<div class="vf-sess-stage">' +
          metaRow +
          '<div class="bg-slate-900 border border-slate-800 rounded-2xl p-5">' +
            '<div class="text-xl font-bold leading-relaxed text-left vf-word">' + br(q.prompt) + '</div>' +
            (q.promptJa ? '<div class="text-sm text-slate-300 mt-3 pt-3 border-t border-slate-800 text-left leading-relaxed">' + br(q.promptJa) + '</div>' : '') +
            (q.formNote ? '<div class="text-xs text-amber-300 mt-2.5 text-left font-medium"><i class="fas fa-pen mr-1.5" aria-hidden="true"></i>形に注意: ' + esc(q.formNote) + '</div>' : '') +
          '</div>' +
        '</div>';
      controlsHtml = '<div class="vf-sess-controls">' + typeControls('空欄の英語を入力…', osk) + '</div>';
    } else if (q.format === 'type-je') {
      stageHtml =
        '<div class="vf-sess-stage text-center">' +
          metaRow +
          '<div class="py-3">' +
            meaningPrompt(q, card) +
            (q.sub ? '<div class="text-xs text-slate-400 mt-2.5"><i class="fas fa-lightbulb mr-1 text-amber-300" aria-hidden="true"></i>' + esc(q.sub) + '</div>' : '') +
          '</div>' +
        '</div>';
      controlsHtml = '<div class="vf-sess-controls">' + typeControls('英語を入力…', osk) + '</div>';
    } else {
      const promptBig = q.format === 'mc-ej'
        ? '<div class="text-3xl sm:text-4xl font-bold vf-word tracking-tight">' + esc(q.prompt) + '</div>'
        : meaningPrompt(q, card);
      const opts = q.options.map((o, i) =>
        '<button type="button" data-opt="' + i + '" class="opt bg-slate-900 hover:bg-slate-800 border border-slate-800 font-medium active:scale-[0.99]">' +
          '<span class="vf-opt-key" data-opt-badge>' + 'ABCD'[i] + '</span>' +
          '<span class="flex-1 min-w-0 [overflow-wrap:anywhere]">' +
            (q.format === 'mc-ej' ? optionMeaning(o, card, s) : esc(o.t)) + '</span>' +
        '</button>').join('');
      stageHtml =
        '<div class="vf-sess-stage text-center">' +
          metaRow +
          '<div class="py-3">' + promptBig + '</div>' +
        '</div>';
      controlsHtml =
        '<div class="vf-sess-controls space-y-2.5">' + opts + '</div>';
    }

    app.innerHTML =
      '<div class="vf-sess-shell">' +
        head +
        '<main id="sess-body" class="vf-sess-main">' +
          stageHtml +
          controlsHtml +
          '<div id="feedback" class="[overflow-wrap:anywhere]"></div>' +
        '</main>' +
        (osk ? keyboardHtml(q.format === 'cloze' ? '空欄の英語を入力…' : '英語を入力…') : '') +
      '</div>';

    if (window.scrollY) window.scrollTo(0, 0);
    bindQuestion(q, card);
  }

  // ====== 画面キーボード ======
  const KB_MAXLEN = 60;
  function useOnScreenKeyboard(s) {
    if (s.settings && s.settings.onScreenKeyboard === false) return false;
    try { return window.matchMedia('(pointer: coarse)').matches; } catch (e) { return false; }
  }

  function typeControls(placeholder, osk) {
    if (osk) return '';
    return '<input id="type-input" type="text" aria-label="' + placeholder + '" autocomplete="off" autocapitalize="off" autocorrect="off" spellcheck="false" placeholder="' + placeholder + '" ' +
      'class="w-full bg-slate-900 border-2 border-slate-700 focus:border-brand rounded-2xl px-4 py-3.5 text-lg text-center vf-word focus:outline-none">' +
      '<div class="flex gap-2.5 mt-3">' +
        '<button type="button" id="type-dontknow" class="vf-btn-secondary px-5 text-sm">わからない</button>' +
        '<button type="button" id="type-submit" class="vf-cta flex-1">解答する</button>' +
      '</div>';
  }

  const KB_PREF_KEY = 'vf-kb-prefs';
  const KB_DEFAULT = { h: 48, gap: 5, edge: true, hit: true, lift: 0, width: 100, align: 'center' };
  const KB_RANGE = { h: [36, 64], gap: [2, 10], lift: [0, 120], width: [70, 100] };
  function kbPrefs() {
    let raw = {};
    try { raw = JSON.parse(window.__vfPrefs.getItem(KB_PREF_KEY)) || {}; } catch (e) { raw = {}; }
    const p = Object.assign({}, KB_DEFAULT);
    Object.keys(KB_RANGE).forEach(k => {
      const n = Number(raw[k]);
      if (raw[k] != null && isFinite(n)) p[k] = Math.min(KB_RANGE[k][1], Math.max(KB_RANGE[k][0], Math.round(n)));
    });
    if (typeof raw.edge === 'boolean') p.edge = raw.edge;
    if (typeof raw.hit === 'boolean') p.hit = raw.hit;
    if (raw.align === 'left' || raw.align === 'right' || raw.align === 'center') p.align = raw.align;
    return p;
  }
  function setKbPrefs(patch) {
    const p = Object.assign(kbPrefs(), patch || {});
    try { window.__vfPrefs.setItem(KB_PREF_KEY, JSON.stringify(p)); } catch (e) {}
    return kbPrefs();
  }
  window.__kbPrefs = kbPrefs;
  window.__setKbPrefs = setKbPrefs;
  window.__kbDefaults = function () { return Object.assign({}, KB_DEFAULT); };
  window.__kbPreviewHtml = function () {
    return keyboardHtml('試し打ち')
      .replace('id="vf-kb"', 'id="vf-kb" data-preview="1"')
      .replace(' id="type-input"', '').replace(' id="kb-dontknow"', '').replace(' id="kb-submit"', '');
  };

  function keyboardHtml(placeholder) {
    const P = kbPrefs();
    const e = P.edge ? 1.2 : 1;
    const T = 8 + 2 * e;
    const lw = (T - 2.3) / 7;
    const w4 = 3.6 + e;
    const key = (k, label, w, aria) =>
      '<button type="button" class="kb-key" data-k="' + k + '" style="flex:' + w + ' 1 0"' +
      (aria ? ' aria-label="' + aria + '"' : '') + '><span class="kb-face">' + label + '</span></button>';
    const cells = (str, wFirst, wLast, wMid) => str.split('').map((c, i) =>
      key(c, c, i === 0 ? wFirst : i === str.length - 1 ? wLast : wMid)).join('');
    const gapL = (w) => '<span class="kb-gap kb-gap-l" style="flex:' + w + ' 1 0"></span>';
    const gapR = (w) => '<span class="kb-gap kb-gap-r" style="flex:' + w + ' 1 0"></span>';
    const style = '--kb-h-pref:' + P.h + 'px;--kb-gap:' + P.gap + 'px;bottom:' + P.lift + 'px;';
    const inner = 'width:' + P.width + '%;margin:' +
      (P.align === 'left' ? '0 auto 0 0' : P.align === 'right' ? '0 0 0 auto' : '0 auto');
    return '<div id="vf-kb" class="' + (P.hit ? 'kb-hit' : '') + '" role="group" aria-label="画面キーボード" style="' + style + '">' +
      '<div class="kb-inner" style="' + inner + '">' +
        '<div class="kb-bar">' +
          '<input id="type-input" class="kb-display" aria-label="入力欄" readonly inputmode="none" tabindex="-1" ' +
            'autocomplete="off" autocapitalize="off" autocorrect="off" spellcheck="false" placeholder="' + placeholder + '">' +
          '<button type="button" id="kb-dontknow" class="kb-skip">わからない</button>' +
        '</div>' +
        '<div class="kb-body">' +
          '<div class="kb-row">' + cells('qwertyuiop', e, e, 1) + '</div>' +
          '<div class="kb-row">' + gapL(0.5) + cells('asdfghjkl', e, e, 1) + gapR(0.5) + '</div>' +
          '<div class="kb-row">' + gapL(0.5) + cells('zxcvbnm', lw, lw, lw) +
            key('Backspace', '<i class="fas fa-delete-left" aria-hidden="true"></i>', 1.8, '1文字削除') + '</div>' +
          '<div class="kb-row kb-row-last">' +
            key('-', '-', e, 'ハイフン') + key("'", "'", 1, 'アポストロフィ') + key('/', '/', 1, 'スラッシュ') +
            key('Space', '&nbsp;', w4, 'スペース') +
            '<button type="button" id="kb-submit" class="kb-key kb-primary" style="flex:2.4 1 0"><span class="kb-face">解答する</span></button>' +
          '</div>' +
        '</div>' +
      '</div></div>';
  }

  function fitBodyToKeyboard() {
    const kb = $('#vf-kb'), body = $('#sess-body');
    if (kb && body) body.style.paddingBottom = (kb.offsetHeight + (parseInt(kb.style.bottom, 10) || 0) + 18) + 'px';
  }

  function swapKeyboardForGrading(gradingHtml) {
    const kb = $('#vf-kb');
    const body = kb && kb.querySelector('.kb-body');
    if (!body) return;
    body.style.minHeight = body.offsetHeight + 'px';
    body.classList.add('kb-grading');
    body.innerHTML = gradingHtml;
    const skip = $('#kb-dontknow'); if (skip) skip.style.visibility = 'hidden';
    kb.classList.add('kb-lock');
    setTimeout(() => kb.classList.remove('kb-lock'), 400);
  }

  function ensureAboveKeyboard(el) {
    const kb = $('#vf-kb');
    if (!kb || !el) return;
    const limit = kb.getBoundingClientRect().top - 12;
    const r = el.getBoundingClientRect();
    const need = r.top + Math.min(r.height, 170);
    if (need > limit) window.scrollBy(0, need - limit);
  }

  function dropKeyHandler(s) {
    if (s && s._keyHandler) { document.removeEventListener('keydown', s._keyHandler); s._keyHandler = null; }
  }

  function bindOnScreenKeyboard(q, card, input) {
    const s = VF.STATE.session;
    const kb = $('#vf-kb');
    fitBodyToKeyboard();
    if (window.ResizeObserver) new ResizeObserver(fitBodyToKeyboard).observe(kb);

    const press = (k) => {
      if (k === 'Backspace') { input.value = input.value.slice(0, -1); return; }
      if (input.value.length >= KB_MAXLEN) return;
      if (k === 'Space') { if (input.value && !input.value.endsWith(' ')) input.value += ' '; return; }
      input.value += k;
    };
    const submit = () => {
      const val = input.value;
      if (!val.trim()) return;
      revealTyped(q, card, Quiz.gradeTyped(val, q), val);
    };

    let holdT = null, holdI = null;
    const stopHold = () => { clearTimeout(holdT); clearInterval(holdI); holdT = holdI = null; };
    const release = () => {
      stopHold();
      kb.querySelectorAll('.kb-key.is-down').forEach(b => b.classList.remove('is-down'));
    };
    kb.addEventListener('pointerdown', (e) => {
      const btn = e.target.closest('.kb-key[data-k]');
      if (!btn) return;
      e.preventDefault();
      btn.classList.add('is-down');
      const k = btn.getAttribute('data-k');
      press(k);
      if (k === 'Backspace') {
        stopHold();
        holdT = setTimeout(() => { holdI = setInterval(() => press('Backspace'), 55); }, 380);
      }
    });
    ['pointerup', 'pointercancel'].forEach(t => kb.addEventListener(t, release));
    kb.addEventListener('pointerleave', release);

    $('#kb-submit').onclick = submit;
    $('#kb-dontknow').onclick = () => revealTyped(q, card, false, '');

    s._keyHandler = (e) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const k = e.key;
      if (k === 'Enter') { e.preventDefault(); submit(); }
      else if (k === 'Backspace') { e.preventDefault(); press('Backspace'); }
      else if (k === ' ') { e.preventDefault(); press('Space'); }
      else if (/^[a-zA-Z'\/-]$/.test(k)) { e.preventDefault(); press(k.toLowerCase()); }
    };
    document.addEventListener('keydown', s._keyHandler);
  }

  function bindQuestion(q, card) {
    $('#sess-quit').onclick = quit;
    if (q.format === 'type-je' || q.format === 'cloze') {
      const input = $('#type-input');
      if ($('#vf-kb')) return bindOnScreenKeyboard(q, card, input);
      input.focus();
      const submit = () => {
        const val = input.value;
        if (!val.trim()) { input.focus(); return; }
        const ok = Quiz.gradeTyped(val, q);
        revealTyped(q, card, ok, val);
      };
      $('#type-submit').onclick = submit;
      input.addEventListener('keydown', e => { if (e.key === 'Enter') submit(); });
      $('#type-dontknow').onclick = () => revealTyped(q, card, false, '');
    } else {
      document.querySelectorAll('.opt').forEach((b, i) => {
        b.onclick = () => revealMC(q, card, i);
      });
    }
  }

  // ====== 採点・フィードバック（選択式 — 色だけでなく記号・ラベルでも正誤を示す） ======
  function revealMC(q, card, chosenIdx) {
    const chosen = q.options[chosenIdx];
    const correct = chosen.correct;
    document.querySelectorAll('.opt').forEach((b, i) => {
      b.disabled = true;
      const o = q.options[i];
      const badge = b.querySelector('[data-opt-badge]');
      if (o.correct) {
        b.className = 'opt border-2 font-bold is-correct';
        if (badge) badge.innerHTML = '<i class="fas fa-check text-xs" aria-hidden="true"></i>';
      } else if (i === chosenIdx) {
        b.className = 'opt border-2 font-medium is-wrong';
        if (badge) badge.innerHTML = '<i class="fas fa-xmark text-xs" aria-hidden="true"></i>';
      } else {
        b.className = 'opt bg-slate-900 border border-slate-800 font-medium is-dim';
      }
    });
    showGrading(card, q, correct, correct ? 3 : 1, correct ? {} : { wrongPick: chosen });
  }

  function findConfusedEntry(input, card) {
    const ni = Quiz.normalize(input);
    if (!ni || ni.length < 2) return null;
    const words = VF.DATA.wordsFull || VF.DATA.words || [];
    for (let i = 0; i < words.length; i++) {
      const w = words[i];
      if (w.id !== card.id && Quiz.normalize(w.term) === ni)
        return { id: w.id, deck: 'words', term: w.term, meaning: w.meaning, pos: w.pos };
    }
    const phrases = VF.DATA.phrasesFull || VF.DATA.phrases || [];
    for (let i = 0; i < phrases.length; i++) {
      const p = phrases[i];
      if (p.id === card.id) continue;
      const acc = Quiz.acceptableAnswers(p.term);
      for (let j = 0; j < acc.length; j++) {
        if (Quiz.normalize(acc[j]) === ni)
          return { id: p.id, deck: 'phrases', term: p.term, meaning: p.meaning, pos: p.pos };
      }
    }
    return null;
  }

  function revealTyped(q, card, ok, val) {
    const input = $('#type-input');
    if (input && $('#vf-kb')) {
      input.classList.add(ok ? 'kb-ok' : 'kb-ng');
    } else if (input) {
      input.disabled = true;
      input.className = 'w-full border-2 rounded-2xl px-4 py-3.5 text-lg text-center vf-word ' +
        (ok ? 'vf-badge-quench' : 'vf-badge-danger');
    }
    const sb = $('#type-submit'); if (sb) sb.style.display = 'none';
    const dk = $('#type-dontknow'); if (dk) dk.style.display = 'none';
    dropKeyHandler(VF.STATE.session);
    const confused = (!ok && val) ? findConfusedEntry(val, card) : null;
    const close = !ok && !confused && !!val && Quiz.isCloseTypo(val, q);
    q.judge = ok ? 'ok' : (confused ? 'confused' : (close ? 'close' : 'wrong'));
    showGrading(card, q, ok, ok ? 3 : 1, { typed: val, close, confused });
  }

  function showGrading(card, q, correct, autoGrade, extra) {
    extra = extra || {};
    const s = VF.STATE.session;
    const detailBtn = card.deck === 'etym'
      ? '<button type="button" id="etym-more" class="mt-3 vf-etym-chip"><i class="fas fa-dna" aria-hidden="true"></i>語源の詳細を見る</button>' : '';
    const answerMoreBtn = (!correct && card.deck !== 'etym')
      ? '<button type="button" id="answer-more" class="mt-3 vf-fc-tool"><i class="fas fa-magnifying-glass" aria-hidden="true"></i>「' + esc(card.term) + '」の詳細を見る</button>' : '';

    const wp = extra.wrongPick;
    const wrongPickBlock = (wp && wp.cardId)
      ? '<div class="mt-3 rounded-xl border p-3 vf-badge-danger">' +
          '<div class="flex items-center gap-2 text-xs font-bold mb-1">' +
            '<i class="fas fa-hand-pointer" aria-hidden="true"></i>選んだのは別の語です</div>' +
          '<div class="text-sm text-slate-200">' +
            '<div class="font-bold vf-word">' + esc(wp.term) + '</div>' + optionMeaning(wp, card, s) + '</div>' +
          '<button type="button" id="wrongpick-more" class="mt-2 vf-fc-tool">' +
            '<i class="fas fa-magnifying-glass" aria-hidden="true"></i>「' + esc(wp.term) + '」の詳細を見る</button>' +
        '</div>'
      : '';

    const etymChips = (card.deck === 'words' && window.__etymLinkChips) ? window.__etymLinkChips(card.id) : '';
    const confusedBlock = extra.confused
      ? '<div class="mt-3 rounded-xl border p-3 vf-badge-brass">' +
          '<div class="flex items-center gap-2 text-xs font-bold mb-1">' +
            '<i class="fas fa-shuffle" aria-hidden="true"></i>混同しているかも？</div>' +
          '<div class="text-sm text-slate-200">入力した「<span class="font-bold vf-word">' + esc(extra.confused.term) + '</span>」は別の' +
            (extra.confused.deck === 'phrases' ? '熟語' : '単語') + 'です。<br>' +
            meaningHtml(extra.confused.meaning, extra.confused.pos) + '</div>' +
          '<button type="button" id="confused-more" class="mt-2 vf-fc-tool">' +
            '<i class="fas fa-magnifying-glass" aria-hidden="true"></i>「' + esc(extra.confused.term) + '」の詳細を見る</button>' +
        '</div>'
      : '';

    const clozeBlock = (q.format === 'cloze' && card.example)
      ? '<div class="mt-3 text-sm text-slate-200 bg-slate-800/60 rounded-xl px-3.5 py-2.5 leading-relaxed">' +
          esc(card.example).replace(new RegExp('(' + esc(q.answer).replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + ')', 'i'),
            '<span class="text-emerald-300 font-bold underline">$1</span>')
            .replace(/&lt;br&gt;/gi, '<br>') +
          (card.exampleJa ? '<div class="text-xs text-slate-400 mt-1">' + br(card.exampleJa) + '</div>' : '') +
        '</div>'
      : '';

    const answerBlock =
      '<div class="mt-4 bg-slate-900 rounded-2xl border ' + (correct ? 'border-emerald-500/40' : 'border-rose-500/40') + ' p-4">' +
        '<div class="flex items-center gap-2 mb-1.5 ' + (correct ? 'text-emerald-300' : 'text-rose-300') + '">' +
          '<i class="fas ' + (correct ? 'fa-circle-check' : 'fa-circle-xmark') + '" aria-hidden="true"></i>' +
          '<span class="font-bold text-sm">' + (correct ? '正解！' : (extra.close ? 'おしい！1文字違い（打ち間違いなら「できた」を選択）' : '不正解')) + '</span></div>' +
        '<div class="text-xl font-bold vf-word">' + esc(card.term) + '</div>' +
        '<div class="text-sm text-slate-300 mt-1 leading-relaxed">' + meaningHtml(card.meaning, card.pos) + '</div>' +
        clozeBlock +
        etymChips +
        detailBtn +
        answerMoreBtn +
        wrongPickBlock +
        confusedBlock +
      '</div>';

    const st = Store.getCard(card.id);
    const pv = FSRS.preview(st, s.settings.requestRetention);
    const isDrill = s.deck === 'weak';
    const def = correct ? 3 : 1;
    const gradeBtn = (g, label, cls) =>
      '<button type="button" data-grade="' + g + '" class="vf-grade-btn ' + cls + (g === def ? ' is-recommended' : '') + '">' +
        '<span>' + label + '</span>' +
        (isDrill
          ? (g === def ? '<span class="vf-grade-ivl">推奨</span>' : '')
          : '<span class="vf-grade-ivl">' + fmtIvl(pv[g]) + '</span>') +
      '</button>';

    const gradeNote = isDrill
      ? '手応えを選択（練習中のため復習予定日は変わりません）'
      : '手応えは？（次回の復習間隔が変わります）';
    const grading =
      '<div class="mt-4">' +
        '<div class="text-xs text-slate-400 text-center mb-2">' + gradeNote + '</div>' +
        '<div class="vf-grade-grid">' +
          gradeBtn(1, 'もう一度', 'vf-badge-danger') +
          gradeBtn(2, '難しい', 'vf-badge-brass') +
          gradeBtn(3, 'できた', 'vf-badge-quench') +
          gradeBtn(4, '簡単', 'vf-badge-steel') +
        '</div>' +
      '</div>';

    const karoRow = window.VFKaro ? window.VFKaro.html(isDrill ? 'gradingDrill' : 'grading', { inline: true }) : '';

    if ($('#vf-kb')) {
      $('#feedback').innerHTML = answerBlock + karoRow;
      swapKeyboardForGrading(grading);
      ensureAboveKeyboard($('#feedback'));
    } else {
      $('#feedback').innerHTML = answerBlock + karoRow + grading;
      $('#feedback').scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
    if (window.VFKaro) window.VFKaro.bind($('#feedback'));
    if (window.__bindEtymChips) window.__bindEtymChips($('#feedback'));

    document.querySelectorAll('[data-grade]').forEach(b => {
      b.onclick = () => applyGrade(card, q, parseInt(b.getAttribute('data-grade'), 10), correct);
    });
    const em = $('#etym-more');
    if (em) em.onclick = () => showEtymDetail(card.etymRef, em);
    const am = $('#answer-more');
    if (am) am.onclick = () => window.__showCardDetail(card.id, card.deck, am);
    const wm = $('#wrongpick-more');
    if (wm) wm.onclick = () => window.__showCardDetail(wp.cardId, wp.deck, wm);
    const cm = $('#confused-more');
    if (cm) cm.onclick = () => window.__showCardDetail(extra.confused.id, extra.confused.deck, cm);

    s._keyHandler = (e) => {
      if (e.key >= '1' && e.key <= '4') {
        applyGrade(card, q, parseInt(e.key, 10), correct);
      }
    };
    document.addEventListener('keydown', s._keyHandler);
  }

  // ====== 完了画面 ======
  function finish() {
    const s = VF.STATE.session;
    const acc = s.answered ? Math.round(s.correct / s.answered * 100) : 0;
    const mins = Math.max(1, Math.round((Date.now() - s.startTs) / 60000));
    VF.STATE.route = 'session-result';
    // カロのヒントが有効なら、カロが祝う。切っている端末では、これまでどおりのチェック表示
    const karo = window.VFKaro && window.VFKaro.finishHtml ? window.VFKaro.finishHtml() : null;
    app.innerHTML =
      '<div class="max-w-xl mx-auto min-h-screen flex flex-col items-center justify-center px-6 text-center">' +
        (karo ? karo.html :
          '<div class="w-20 h-20 rounded-full bg-emerald-500/20 flex items-center justify-center mb-5">' +
          '<i class="fas fa-check text-4xl text-emerald-400"></i></div>') +
        '<h1 class="text-2xl font-extrabold mb-1">セッション完了！</h1>' +
        '<p class="text-slate-400 text-sm mb-6">' + (karo ? karo.line : 'よく頑張りました。継続が記憶を作ります。') + '</p>' +
        '<div class="grid grid-cols-3 gap-3 w-full mb-8">' +
          stat(s.answered, '解答数') + stat(acc + '%', '正答率') + stat(mins + '分', '学習時間') +
        '</div>' +
        '<button id="again-btn" class="w-full bg-brand hover:bg-brand-dark text-white font-bold rounded-xl py-3.5 mb-2">続けて学習</button>' +
        '<button id="home-btn" class="w-full bg-slate-800 text-slate-200 font-bold rounded-xl py-3.5">ホームへ</button>' +
      '</div>';
    $('#home-btn').onclick = () => VF.go('home');
    $('#again-btn').onclick = () => start(s.deck, s.group);
  }
  function stat(v, l) {
    return '<div class="bg-slate-900 border border-slate-800 rounded-xl py-4"><div class="text-2xl font-extrabold">' + v + '</div><div class="text-xs text-slate-400 mt-0.5">' + l + '</div></div>';
  }

  function emptyState(reviewOnly, reason, dueLeft, settings) {
    let title, msg;
    if (reason === 'cap') {
      title = '今日の復習の上限に達しました';
      msg = '復習期限が来たカードが ' + dueLeft + ' 件残っています。復習枠を追加しない場合、期限はそのままで明日以降に繰り越します。1日の復習上限（' +
        ((settings && settings.reviewPerDay) || 200) + '件）は設定で変えられます。';
    } else if (reason === 'otherDue') {
      title = reviewOnly ? '復習は完了！' : '先に復習を終わらせましょう';
      msg = reviewOnly
        ? '復習期限のカードはありません。お疲れさま！新規学習はホームから始められます。'
        : 'ほかのデッキに期限切れの復習が ' + dueLeft + ' 件あります。復習が終わると新規学習が解禁されます。';
    } else {
      title = reviewOnly ? '復習は完了！' : '今日の分は完了！';
      msg = reviewOnly
        ? '復習期限のカードはありません。お疲れさま！新規学習はホームから始められます。'
        : '復習も新規もありません。新規カードの上限は設定で増やせます。';
    }
    return '<main class="max-w-xl mx-auto min-h-screen flex flex-col items-center justify-center px-6 text-center">' +
      '<div class="w-16 h-16 rounded-2xl vf-badge-steel flex items-center justify-center mb-4"><i class="fas fa-fire-burner text-2xl" aria-hidden="true"></i></div>' +
      '<h1 class="text-xl font-bold mb-1">' + title + '</h1>' +
      '<p class="text-slate-400 text-sm mb-6 leading-relaxed">' + esc(msg) + '</p>' +
      (reason === 'cap'
        ? '<button type="button" id="extra-btn" class="vf-btn-primary px-8 mb-3">' +
            '<i class="fas fa-forward" aria-hidden="true"></i><span>あと' + Math.min(20, dueLeft) + '件続ける</span></button>'
        : '') +
      '<button type="button" id="back-btn" class="' + (reason === 'cap' ? 'vf-btn-secondary px-8' : 'vf-btn-primary px-8') + '">ホームへ戻る</button></main>';
  }
  function bindBack() { const b = $('#back-btn'); if (b) b.onclick = () => VF.go('home'); }

  async function quit() {
    const session = VF.STATE.session;
    if (session?.answered > 0 && !await window.__VFApp.dialog('学習を終了しますか？（ここまでの進捗は保存済みです）',
      { title: '今回の学習', action: '終了する' })) return;
    if (VF.STATE.session === session) VF.go('home');
  }

  function showEtymDetail(e, opener) {
    if (!e) return;
    const ex = (e.examples || []).map(x =>
      '<div class="flex items-center justify-between gap-2 py-2 border-b border-slate-800/60 text-sm">' +
      '<span class="font-bold vf-word">' + esc(x.word) + '</span>' +
      '<span class="text-slate-400 text-xs text-right">' + br(x.ja) + ' ・ ' + esc(x.level) + '</span></div>').join('');
    const html =
      '<div id="etym-modal" class="fixed inset-0 z-50 bg-black/70 flex items-end sm:items-center justify-center p-0 sm:p-4">' +
        '<div class="bg-slate-900 w-full max-w-xl rounded-t-3xl sm:rounded-3xl border border-slate-800 max-h-[85vh] overflow-y-auto">' +
          '<div class="sticky top-0 bg-slate-900 px-5 py-4 border-b border-slate-800 flex items-center justify-between">' +
            '<div><span class="text-xs font-bold px-2.5 py-0.5 rounded-full vf-badge-brass">' + VF.catLabel(e.category) + '</span> ' +
            '<span class="font-bold text-lg ml-1.5 vf-word">' + esc((e.variants || e.headword).replace(/`/g, '')) + '</span></div>' +
            '<button type="button" id="close-modal" class="vf-iconbtn vf-iconbtn-end text-slate-400" aria-label="閉じる"><i class="fas fa-xmark text-xl" aria-hidden="true"></i></button></div>' +
          '<div class="px-5 py-4 space-y-3 text-sm">' +
            row('コアの意味', e.core) + row('派生的な意味', e.derived) + row('語源', e.origin) +
            (e.image_hint ? '<div class="bg-slate-800/50 rounded-xl p-3"><div class="text-xs text-slate-400 mb-1">イメージ</div>' + esc(e.image_hint) + '</div>' : '') +
            (ex ? '<div><div class="text-xs text-slate-400 mb-1">代表的な派生語</div>' + ex + '</div>' : '') +
            (e.tips ? row('覚え方', e.tips) : '') + (e.confusion ? row('混同注意', e.confusion) : '') +
          '</div></div></div>';
    document.body.insertAdjacentHTML('beforeend', html);
    window.__attachModal($('#etym-modal'), $('#close-modal'), (e.headword || '').replace(/`/g, ''), { opener });
  }
  function row(label, val) {
    if (!val) return '';
    return '<div><div class="text-xs text-slate-400">' + label + '</div><div class="mt-0.5">' + esc(val) + '</div></div>';
  }
  window.__showEtymDetail = showEtymDetail;

  function $(s, el) { return (el || document).querySelector(s); }
  function fmtIvl(d) {
    if (d == null) return '';
    if (d < 1) return '今日';
    if (d === 1) return '1日後';
    if (d < 30) return d + '日後';
    if (d < 365) return Math.round(d / 30) + 'ヶ月後';
    return (Math.round(d / 36.5) / 10) + '年後';
  }

  ns.nextCard = nextCard;
  ns.cleanupKeys = () => dropKeyHandler(VF.STATE.session);
  ns.leave = () => VF.go('home');
})();
