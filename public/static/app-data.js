/* 語彙データの保持・正規化・データセット切替 */
(function () {
  'use strict';
  const ns = (window.__VFApp = window.__VFApp || {});

  const DATA = { words: [], phrases: [], etym: [], meta: null, wordsFull: null, etymLinks: null };

  // 語彙JSONの配列・メタデータが差し替わったら再構築する。
  // 進捗や設定はここに保存せず、呼び出しごとに現在の設定でデータセットを選ぶ。
  const datasets = new Map();
  function dataset(rows, normalize, meta) {
    let current = datasets.get(normalize);
    if (!current || current.rows !== rows || current.meta !== meta) {
      current = { rows, normalize, meta, normalized: new Map() };
      datasets.set(normalize, current);
    }
    return current;
  }
  function rawCard(source, id) {
    if (!source.byId) {
      source.byId = new Map();
      for (const row of source.rows) {
        if (!source.byId.has(row.id)) source.byId.set(row.id, row);
      }
    }
    return source.byId.get(id);
  }
  function normalizedCard(source, row) {
    if (!source.normalized.has(row)) source.normalized.set(row, source.normalize(row));
    return source.normalized.get(row);
  }

  // ====== データ正規化 ======
  // すべてのカードを共通形 {id, term, meaning, hint, group, deck, sub} に変換
  // ターゲット1900：新DBから抽出済み（発音・品詞・補足・例文付き、並びはターゲット1900準拠）
  function normWord(w) {
    return { id: w.id, term: w.term, meaning: w.meaning, deck: 'words',
      group: w.section, groupLabel: (w.sectionCode || ('Section ' + w.section)),
      ipa: w.ipa, pos: w.pos, note: w.note, example: w.example, exampleJa: w.exampleJa, full: true };
  }
  // 全部バージョン（6560語）: 意味カテゴリ別 全53セクション（例「#01 重要な・ささいな」）
  function wordFullSectionTitle(sec) {
    const arr = (DATA.meta && DATA.meta.word_full_sections) || [];
    const s = arr.find(x => x.section === sec);
    return s ? s.title : ('Section ' + sec);
  }
  function normWordFull(w) {
    return { id: w.id, term: w.term, meaning: w.meaning, deck: 'words',
      group: w.section, groupLabel: wordFullSectionTitle(w.section),
      ipa: w.ipa, pos: w.pos, note: w.note, example: w.example, exampleJa: w.exampleJa,
      etym: w.etym, syn: w.syn, full: true };
  }
  // Leapモード: Leap収録語の並びで出題（セクションは100語区切り）
  function normWordLeap(w) {
    return { id: w.id, term: w.term, meaning: w.meaning, deck: 'words',
      group: w.leapSection, groupLabel: 'Leap Section ' + w.leapSection,
      ipa: w.ipa, pos: w.pos, note: w.note, example: w.example, exampleJa: w.exampleJa, full: true };
  }
  // 現在の設定に応じた単語DB（target1900 | full | leap）
  function useFullWords() {
    return Store.getSettings().wordDataset === 'full' && !!DATA.wordsFull;
  }
  function useLeapWords() {
    return Store.getSettings().wordDataset === 'leap' && !!DATA.wordsLeap;
  }
  function wordDataset() {
    const mode = Store.getSettings().wordDataset;
    if (mode === 'leap' && DATA.wordsLeap) return dataset(DATA.wordsLeap, normWordLeap);
    if (mode === 'full' && DATA.wordsFull) return dataset(DATA.wordsFull, normWordFull, DATA.meta);
    return dataset(DATA.words, normWord);
  }
  function wordSections() {
    const m = DATA.meta || {};
    if (useLeapWords()) return Math.ceil(DATA.wordsLeap.length / 100);
    return useFullWords() ? (m.words_full_sections || 53) : (m.word_sections || 19);
  }
  // 全部バージョンの遅延ロード（5MBのため必要時のみ）
  async function loadFullWords({ migrate = true } = {}) {
    if (DATA.wordsFull) return true;
    try {
      const r = await fetch('/static/data/words_full.json');
      DATA.wordsFull = await r.json();
      if (migrate) migrateSharedIds();
      return true;
    } catch (e) { return false; }
  }
  // Leapモードの遅延ロード（全部DB + Leap順序リスト）。
  // カードIDは全部DBと同一なので学習進捗は全モードで共有される。
  async function loadLeapWords() {
    if (DATA.wordsLeap) return true;
    const okFull = await loadFullWords();
    if (!okFull) return false;
    try {
      const r = await fetch('/static/data/words_leap.json');
      const leap = await r.json();
      const byId = {};
      // ターゲット1900を先に索引化し、全部DBで上書き。
      // （全部DBの再編成で削除された語もターゲット側から補完できる）
      (DATA.words || []).forEach(w => { byId[w.id] = w; });
      DATA.wordsFull.forEach(w => { byId[w.id] = w; });
      DATA.wordsLeap = leap.ids.filter(id => byId[id]).map((id, i) => Object.assign({}, byId[id], {
        leapNo: i + 1, leapSection: Math.floor(i / 100) + 1
      }));
      return true;
    } catch (e) { return false; }
  }
  // 旧仕様では全部バージョンの全カードが 'wf-番号' だったが、
  // 現仕様ではターゲット1900と共通の単語は 'w-N' を共有する。
  // 旧IDで残っている進捗（cards/seen/logs）を新IDへ付け替える。
  function migrateSharedIds() {
    if (!DATA.wordsFull || !Store.hasCardIdPrefix('wf-')) return;
    const mapping = {};
    for (const w of DATA.wordsFull) {
      if (w.id.indexOf('wf-') !== 0) mapping['wf-' + w.no] = w.id; // 共有語: 旧wf-番号 → w-N
    }
    const moved = Store.migrateCardIds(mapping);
    if (moved) console.info('[VF] dataset ID migration: ' + moved + ' cards merged');
  }
  // ターゲット1000：新DBから抽出済み（補足・例文付き、並びはターゲット1000準拠）
  function normPhrase(p) {
    return { id: p.id, term: p.term, meaning: p.meaning, deck: 'phrases',
      group: p.section, groupLabel: (p.sectionCode || ('Part ' + p.section)) +
        (p.sectionTitle ? '：' + p.sectionTitle : ''),
      note: p.note, example: p.example, exampleJa: p.exampleJa, full: true };
  }
  // 全部バージョンの熟語（補足・例文・例文訳付き・48セクション）
  function normPhraseFull(p) {
    return { id: p.id, term: p.term, meaning: p.meaning, deck: 'phrases',
      group: p.section, groupLabel: '#' + String(p.section).padStart(2, '0') + ' ' + (p.sectionTitle || ''),
      note: p.note, example: p.example, exampleJa: p.exampleJa, full: true };
  }
  // 現在の設定に応じた熟語DB（target1000 | full）
  function useFullPhrases() {
    return Store.getSettings().phraseDataset === 'full' && !!DATA.phrasesFull;
  }
  function phraseDataset() {
    return useFullPhrases() ? dataset(DATA.phrasesFull, normPhraseFull) : dataset(DATA.phrases, normPhrase);
  }
  // 全部バージョン熟語の遅延ロード
  async function loadFullPhrases() {
    if (DATA.phrasesFull) return true;
    try {
      const r = await fetch('/static/data/phrases_full.json');
      DATA.phrasesFull = await r.json();
      return true;
    } catch (e) { return false; }
  }
  // 語源は「語源そのもの」を覚えるカードにする: 表=見出し, 裏=コアの意味
  // 同じコア意味（例「場所」）を持つ接辞・語根が複数あるため、
  // 派生的な意味(derived)を併記して識別しやすくする。
  function etymMeaning(e) {
    const core = (e.core || '').trim();
    const derived = (e.derived || '').trim();
    // 「コア（派生1、派生2…）」の形に。派生が無ければコアのみ。
    if (derived && derived !== core) return core + '（' + derived + '）';
    return core;
  }
  function normEtym(e) {
    const head = (e.variants || e.headword || '').replace(/`/g,'');
    // 意味でグルーピング: group は「カテゴリ:テーマ大分類」の複合キー
    const tg = e.themeGroup || ((e.theme || '').split('＞')[0].trim()) || 'その他';
    const grp = e.group || (e.category + ':' + tg);
    // hint: 語源言語など、どの接辞/語根かを区別する補助情報
    const origin = (e.origin || '').replace(/`[^`]*`/g, '').replace(/\s*\/\s*$/,'').trim();
    return {
      id: e.id, term: head, meaning: etymMeaning(e), hint: origin,
      deck: 'etym', sub: e.category, themeGroup: tg,
      group: grp, groupLabel: catLabel(e.category) + '・' + tg,
      etymRef: e
    };
  }
  function catLabel(c){ return c==='prefix'?'接頭辞':c==='suffix'?'接尾辞':'語根'; }

  // ====== 語根テーマ索引 ======
  // 語根の意味テーマ15種類（etymology.json の category:'root' の themeGroup に対応）。
  const ROOT_THEMES = ['動作・運動', '自然・物質', '状態・存在', '身体', '言語・伝達',
    '思考・知識', '生命', '関係・社会', '形・構造', '数量・程度', '感覚', '時間',
    'その他', '価値・善悪', '方向・位置'];

  // { カードID: テーマ名 } の対応表。etymology.json を読んだ直後に1回だけ作る。
  // 事前生成した別JSONは持たない（元データを直したときにズレるので実行時に作る）。
  let _themeIndex = null;   // etymデッキ全体（語根・接頭辞・接尾辞）
  let _rootIndex = null;    // category==='root' のみ（ブースト判定用）
  function buildThemeIndex() {
    _themeIndex = Object.create(null);
    _rootIndex = Object.create(null);
    (DATA.etym || []).forEach(e => {
      if (!e || !e.id) return;
      const tg = e.themeGroup || ((e.theme || '').split('＞')[0].trim()) || 'その他';
      _themeIndex[e.id] = tg;
      if (e.category === 'root') _rootIndex[e.id] = tg;
    });
    return Object.keys(_themeIndex).length;
  }
  function themeIndex() { if (_themeIndex === null) buildThemeIndex(); return _themeIndex; }
  // カードIDからテーマ名を引く。語根以外のカード（単語・熟語）は null。
  function themeOf(cardId) {
    if (typeof cardId !== 'string' || !cardId) return null;
    const t = themeIndex()[cardId];
    return t === undefined ? null : t;
  }
  // 日次記録の themes（素材ステージのブースト判定）用。
  // 接頭辞・接尾辞は 15テーマ外の分類（品詞化・否定/反対）を持つため、
  // category==='root' のカードだけを対象にする。
  function rootThemeOf(cardId) {
    if (typeof cardId !== 'string' || !cardId) return null;
    if (_rootIndex === null) buildThemeIndex();
    const t = _rootIndex[cardId];
    return t === undefined ? null : t;
  }

  // デイリーミッション「異なるカテゴリ2種類以上」判定用のカテゴリ文字列。
  //   単語   → "単語:セクション名"
  //   熟語   → "熟語:グループ名"
  //   語根系 → "語根:テーマ名"
  // 引数はカードオブジェクト（deck/groupLabel を持つ）でもカードIDでもよい。
  function categoryOf(cardOrId) {
    if (!cardOrId) return null;
    if (typeof cardOrId === 'object') {
      const c = cardOrId;
      if (c.deck === 'etym') {
        const tg = c.themeGroup || themeOf(c.id);
        return tg ? ('語根:' + tg) : null;
      }
      const label = c.groupLabel || (c.group != null ? String(c.group) : '');
      if (!label) return null;
      return (c.deck === 'phrases' ? '熟語:' : '単語:') + label;
    }
    const tg = themeOf(cardOrId);
    if (tg) return '語根:' + tg;
    const map = categoryMap();
    return map[cardOrId] === undefined ? null : map[cardOrId];
  }

  let categoryCache;
  function categoryMap() {
    const words = wordDataset();
    const phrases = phraseDataset();
    if (!categoryCache || categoryCache.words !== words || categoryCache.phrases !== phrases) {
      const map = Object.create(null);
      allCards(words).forEach(c => { map[c.id] = '単語:' + (c.groupLabel || c.group); });
      allCards(phrases).forEach(c => { map[c.id] = '熟語:' + (c.groupLabel || c.group); });
      categoryCache = { words, phrases, map };
    }
    return categoryCache.map;
  }

  // 確認用: 語根テーマ15種類それぞれの件数をコンソールに出す（表示は変えない）。
  function debugThemeCounts() {
    if (_rootIndex === null) buildThemeIndex();
    const counts = {}, outside = {};
    ROOT_THEMES.forEach(t => { counts[t] = 0; });
    Object.keys(_rootIndex).forEach(id => {
      const t = _rootIndex[id];
      if (t in counts) counts[t]++; else outside[t] = (outside[t] || 0) + 1;
    });
    const rows = ROOT_THEMES.map(t => ({ テーマ: t, 件数: counts[t] }));
    console.log('[VF] 語根テーマ別件数（etymology.json / category=root）');
    if (console.table) console.table(rows);
    else rows.forEach(r => console.log('  ' + r.テーマ + ': ' + r.件数));
    console.log('[VF] 15テーマ合計: ' + ROOT_THEMES.reduce((s, t) => s + counts[t], 0) +
      ' / 語根総数: ' + Object.keys(_rootIndex).length +
      ' / etym総数: ' + Object.keys(themeIndex()).length);
    if (Object.keys(outside).length) console.log('[VF] 15テーマ外（未分類など）:', outside);
    return counts;
  }

  function deckDataset(deck) {
    if (deck === 'words') return wordDataset();
    if (deck === 'phrases') return phraseDataset();
    return dataset(DATA.etym, normEtym);
  }
  function allCards(source) {
    if (!source.cards) {
      const rows = source.normalize === normEtym ? source.rows.filter(e => e.learnable) : source.rows;
      source.cards = rows.map(row => normalizedCard(source, row));
    }
    return source.cards;
  }
  function deckCards(deck, group) {
    const cards = allCards(deckDataset(deck));
    return group != null && group !== 'all' ? cards.filter(c => String(c.group) === String(group)) : cards.slice();
  }
  function searchDeckCards(deck, query) {
    const source = deckDataset(deck);
    const cards = allCards(source);
    if (!query) return cards;
    if (source.query !== query) {
      if (!source.searchText) {
        source.searchText = cards.map(c => [c.term.toLowerCase(), (c.meaning || '').toLowerCase()]);
      }
      source.matches = cards.filter((c, i) => source.searchText[i].some(text => text.includes(query)));
      source.query = query;
    }
    return source.matches;
  }
  function cardDetail(id, deck) {
    const active = deckDataset(deck);
    const row = rawCard(active, id);
    if (deck !== 'words' && deck !== 'phrases') return row;
    if (row) return normalizedCard(active, row);
    // 混同検出などで、現在のデータセット外のカードを開くことがある。
    const full = deck === 'words'
      ? DATA.wordsFull && dataset(DATA.wordsFull, normWordFull, DATA.meta)
      : DATA.phrasesFull && dataset(DATA.phrasesFull, normPhraseFull);
    if (!full || full === active) return;
    const fallback = rawCard(full, id);
    return fallback && normalizedCard(full, fallback);
  }

  // 後続スクリプトで拡張
  // 単語カードID → 関連する語源カード（etymology.jsonのエントリ）の配列
  function etymCardsFor(cardId) {
    if (!DATA.etymLinks || !DATA.etym.length) return [];
    const ids = DATA.etymLinks[cardId];
    if (!ids) return [];
    const out = [];
    for (const id of ids) {
      const e = cardDetail(id, 'etym');
      if (e) out.push(e);
    }
    return out;
  }

  ns.DATA = DATA;
  ns.normWord = normWord;
  ns.wordFullSectionTitle = wordFullSectionTitle;
  ns.normWordFull = normWordFull;
  ns.normWordLeap = normWordLeap;
  ns.useFullWords = useFullWords;
  ns.useLeapWords = useLeapWords;
  ns.wordSections = wordSections;
  ns.loadFullWords = loadFullWords;
  ns.loadLeapWords = loadLeapWords;
  ns.migrateSharedIds = migrateSharedIds;
  ns.normPhrase = normPhrase;
  ns.normPhraseFull = normPhraseFull;
  ns.useFullPhrases = useFullPhrases;
  ns.loadFullPhrases = loadFullPhrases;
  ns.etymMeaning = etymMeaning;
  ns.normEtym = normEtym;
  ns.catLabel = catLabel;
  ns.deckCards = deckCards;
  ns.searchDeckCards = searchDeckCards;
  ns.cardDetail = cardDetail;
  ns.etymCardsFor = etymCardsFor;
  ns.ROOT_THEMES = ROOT_THEMES;
  ns.buildThemeIndex = buildThemeIndex;
  ns.themeOf = themeOf;
  ns.rootThemeOf = rootThemeOf;
  ns.categoryOf = categoryOf;
  ns.debugThemeCounts = debugThemeCounts;
})();
