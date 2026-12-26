// node scripts/test-browse.mjs
// 画面遷移とIMEイベントはDOMの最小スタブ、データ選択と進捗は実装本体で確認する。
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const storage = new Map();
const timers = new Map();
let timerId = 0;
let html;
let input;
let results;
let scrollCalls = 0;
let focusedSelector;
const phrasesTab = { dataset: { browseTab: 'phrases' } };
const homeNav = { dataset: { nav: 'home' } };
const app = {
  querySelectorAll: selector => selector === '[data-nav]' ? [homeNav] : [],
  querySelector: selector => ({ focus() { focusedSelector = selector; } }),
  set innerHTML(value) {
    html = value;
    if (input) input.isConnected = false;
    input = null;
    if (!value.includes('id="browse-q"')) { results = null; return; }
    const listeners = new Map();
    input = {
      value: '',
      isConnected: true,
      addEventListener: (type, listener) => listeners.set(type, listener),
      emit: type => listeners.get(type)()
    };
    results = { innerHTML: value };
  }
};
const document = {
  addEventListener() {},
  getElementById: id => ({app, 'browse-q': input, 'browse-results': results})[id],
  querySelectorAll: selector => selector === '[data-browse-tab]' ? [phrasesTab] : []
};
const win = {
  document,
  scrollTo() { scrollCalls++; },
  renderHome: () => 'home',
  renderDecks: deck => 'decks:' + deck,
  setTimeout(fn) { timers.set(++timerId, fn); return timerId; },
  clearTimeout: id => timers.delete(id),
  VFVault: {
    read: (key, fallback) => structuredClone(storage.get(key) ?? fallback),
    write: (key, value) => storage.set(key, structuredClone(value))
  }
};
win.VFUI = {render(host, html) {host.innerHTML = html;}};
win.VFDialogs = {active: () => false, closeAll() {}};
win.window = win;
vm.createContext(win);
const run = file => vm.runInContext(readFileSync(new URL('../public/static/' + file, import.meta.url), 'utf8'), win);
for (const file of ['store.js', 'app-data.js', 'app-router.js', 'views.js', 'views2-browse.js']) {
  run(file);
  if (file === 'views.js') {
    win.renderHome = () => 'home';
    win.renderDecks = deck => 'decks:' + deck;
  }
}
const { Store, VF, __VFApp: data, __browseFilter: filter, renderBrowseResults } = win;
data.bindSettings = () => {};
const { DATA } = VF;
let targetNormalizations = 0;
let fullNormalizations = 0;
DATA.words = [
  { id: 'w-1', get term() { targetNormalizations++; return 'first'; }, meaning: '勉強する', section: 1 },
  { id: 'w-2', get term() { targetNormalizations++; return 'second'; }, meaning: '二番', section: 2 }
];
DATA.wordsFull = [
  { id: 'w-1', get term() { fullNormalizations++; return 'first full'; }, meaning: '最初', section: 1 },
  { id: 'wf-2', get term() { fullNormalizations++; return 'full only'; }, meaning: '全部', section: 2 }
];
DATA.wordsLeap = [{ id: 'w-1', term: 'first leap', leapSection: 5 }];
DATA.phrases = [{ id: 'p-1', term: 'a phrase', meaning: '熟語' }];
DATA.phrasesFull = [{ id: 'pf-1', term: 'full phrase', meaning: '全部の熟語' }];
DATA.etym = [{ id: 'e-1', headword: 'first root', learnable: true }, { id: 'e-2', headword: 'related root' }];
DATA.etymLinks = { 'w-1': ['e-2', 'e-1'] };
DATA.meta = { word_full_sections: [{ section: 2, title: '全部セクション' }] };

assert.equal(data.cardDetail('w-1', 'words').term, 'first');
assert.equal(targetNormalizations, 1, '詳細のために他のカードを正規化しない');
assert.equal(data.cardDetail('wf-2', 'words').groupLabel, '全部セクション');
assert.equal(fullNormalizations, 1);
assert.equal(data.cardDetail('pf-1', 'phrases').term, 'full phrase');
assert.equal(data.cardDetail('missing', 'words'), undefined);
assert.equal(data.cardDetail('missing', 'etym'), undefined);
assert.equal(VF.etymCardsFor('w-1').map(e => e.id).join(','), 'e-2,e-1');
assert.equal(VF.deckCards('etym').length, 1);
assert.equal(VF.deckCards('words', '2')[0].id, 'w-2');
for (let i = 0; i < 2; i++) {
  assert.equal(VF.deckCards('words').length, 2);
  assert.equal(VF.searchDeckCards('words', '勉強').length, 1);
}
assert.equal(targetNormalizations, 2, '全件を正規化してからは再利用する');

Store.setSettings({ wordDataset: 'full', phraseDataset: 'full' });
assert.equal(VF.deckCards('words')[0].term, 'first full');
assert.equal(VF.deckCards('phrases')[0].id, 'pf-1');
assert.equal(fullNormalizations, 2);
DATA.meta = { word_full_sections: [{ section: 2, title: '更新したセクション' }] };
assert.equal(data.cardDetail('wf-2', 'words').groupLabel, '更新したセクション');
Store.setSettings({ wordDataset: 'leap' });
assert.equal(data.cardDetail('w-1', 'words').group, 5);
assert.equal(data.cardDetail('wf-2', 'words').term, 'full only');

// Simulate the projection exposed after a validated restore or pull.
// Actual parsing and atomic restore run in the persistence and browser suites.
Store.setSettings({ wordDataset: 'target1900', phraseDataset: 'target1000' });
Store.setCard('w-1', { state: 'review', stability: 2, last_review: 1 });
assert.equal(data.cardDetail('w-1', 'words').term, 'first');
assert.equal(VF.deckCards('phrases')[0].id, 'p-1');
assert.match(renderBrowseResults(), /学習中/);
Store.setCard('w-1', { state: 'review', stability: 25, last_review: 2 });
assert.match(renderBrowseResults(), /成熟/);
Store.setSettings({ wordDataset: 'full' });
Store.setCard('w-1', { state: 'review', stability: 1, last_review: 3 });
assert.equal(data.cardDetail('w-1', 'words').term, 'first full');
assert.match(renderBrowseResults(), /学習中/);

Store.setSettings({ wordDataset: 'target1900' });
DATA.words = [{ id: 'w-3', term: 'new word', meaning: '勉強する' }];
assert.equal(data.cardDetail('w-1', 'words').term, 'first full');
assert.equal(VF.searchDeckCards('words', '勉強')[0].id, 'w-3');
DATA.words = [{ id: 'w-4', term: 'another word', meaning: '勉強する' }];
assert.equal(VF.searchDeckCards('words', '勉強')[0].id, 'w-4');

function flushTimers() {
  const tasks = Array.from(timers.values());
  timers.clear();
  tasks.forEach(fn => fn());
}
function type(value, isComposing = false) {
  input.value = value;
  input.oninput({ isComposing });
}

for (const route of ['home', 'decks']) {
  VF.go('browse', { deck: 'words' });
  type('previous query');
  VF.go(route);
  flushTimers();
  assert.equal(VF.STATE.route, route, '検索待ちから一覧へ戻らない');
}
VF.go('browse', { deck: 'words' });
type('previous query');
phrasesTab.onclick({ detail: 1 });
flushTimers();
assert.equal(filter.deck, 'phrases');
assert.equal(filter.q, '');
assert.match(html, /aria-label="語彙を検索（英語・日本語）"/);

VF.go('browse', { deck: 'words' });
const stableInput = input;
type('uncommitted');
input.emit('compositionstart');
type('べん', true);
flushTimers();
assert.equal(filter.q, '');
input.value = '勉強';
input.emit('compositionend');
flushTimers();
assert.equal(filter.q, '勉強');
assert.equal(input, stableInput);
assert.match(results.innerHTML, /another word/);
// 同期完了時に cloud-sync.js が使う画面更新の入口。
VF.go('decks', { deck: 'phrases' });
document.activeElement = { closest: () => ({ dataset: { deck: 'etym' } }) };
win.__go(VF.STATE.route);
assert.equal(html, 'decks:phrases');
assert.equal(focusedSelector, '.vf-tab[data-deck="etym"]');
document.activeElement = null;

VF.go('browse', { deck: 'words' });
const refreshingInput = input;
input.emit('compositionstart');
type('べん', true);
win.__go(VF.STATE.route);
assert.equal(input, refreshingInput, '同期で変換中の入力欄を差し替えない');
assert.equal(input.value, 'べん');

for (const route of ['flash-pick', 'flash', 'flash-message', 'flash-result', 'session', 'session-message', 'session-result']) {
  VF.STATE.route = route;
  app.innerHTML = 'screen:' + route;
  const before = scrollCalls;
  win.__go(VF.STATE.route);
  assert.equal(html, 'screen:' + route);
  assert.equal(scrollCalls, before);
}
// PM-02: 同期による一覧再描画で、同じカードが残れば戻し、消失すれば検索欄へ。
VF.go('browse', { deck: 'words' });
const fakeRow = (id, deck) => {
  const row = {
    dataset: { detail: id, deck },
    closest: selector => selector === '[data-detail]' ? row : null,
    focus() { document.activeElement = row; }
  };
  return row;
};
const oldRow = fakeRow('w-4', 'words');
const replacementRow = fakeRow('w-4', 'words');
const otherDeck = fakeRow('w-4', 'phrases');
results.contains = el => [oldRow, replacementRow].includes(el);
results.querySelectorAll = selector => selector === '[data-detail]' ? [otherDeck, replacementRow] : [];
results.querySelector = () => null;
input.focus = () => { document.activeElement = input; };
document.activeElement = oldRow;
win.__go(VF.STATE.route);
assert.equal(document.activeElement, replacementRow, '同期後は同一カード・同一デッキに戻す');

results.querySelectorAll = () => [];
type('no match');
flushTimers();
assert.equal(document.activeElement, input, '遅延検索で対象行が消えたら検索欄へ戻す');
const external = { closest: () => null };
document.activeElement = external;
win.__go(VF.STATE.route);
assert.equal(document.activeElement, external, '一覧外のフォーカスを奪わない');
document.activeElement = null;

VF.go('home');
const homeScrollCalls = scrollCalls;
win.__go(VF.STATE.route);
assert.equal(scrollCalls, homeScrollCalls, '同期によるホーム更新ではスクロールを保つ');
homeNav.onclick();
assert.equal(scrollCalls, homeScrollCalls + 1, 'ホームボタンの再選択では従来どおり先頭へ戻る');
console.log('一覧の検索・IME・データセット・進捗・同期完了時の画面更新の回帰テスト成功');
