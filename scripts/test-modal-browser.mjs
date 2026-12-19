// Run against a local VocaForge server: node scripts/test-modal-browser.mjs http://localhost:3000/
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

const url = new URL(process.argv[2] || 'http://localhost:3000/');
assert(['localhost', '127.0.0.1'].includes(url.hostname), 'Use an isolated local app server');
const profile = await mkdtemp(join(tmpdir(), 'vocaforge-modal-'));
const chrome = spawn(process.env.CHROMIUM_BIN || 'chromium', [
  '--headless', '--no-sandbox', '--disable-dev-shm-usage', '--disable-background-networking',
  '--remote-debugging-port=0', '--user-data-dir=' + profile, 'about:blank'
], { stdio: 'ignore' });
const closed = new Promise(resolve => chrome.once('close', resolve));

async function until(fn, description) {
  for (let i = 0; i < 150; i++) {
    const value = await fn();
    if (value) return value;
    await delay(100);
  }
  throw new Error('Timed out waiting for ' + description);
}

let socket;
try {
  const port = await until(async () => {
    try {
      return (await readFile(join(profile, 'DevToolsActivePort'), 'utf8')).split('\n')[0];
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
  }, 'Chromium');
  const [page] = await fetch('http://127.0.0.1:' + port + '/json/list').then(r => r.json());
  socket = new WebSocket(page.webSocketDebuggerUrl);
  let id = 0;
  const pending = new Map();
  socket.addEventListener('message', ({ data }) => {
    const message = JSON.parse(data);
    const handle = pending.get(message.id);
    if (!handle) return;
    pending.delete(message.id);
    if (message.error) handle.reject(new Error(message.error.message));
    else handle.resolve(message.result);
  });
  await new Promise((resolve, reject) => {
    socket.addEventListener('open', resolve, { once: true });
    socket.addEventListener('error', reject, { once: true });
  });
  function send(method, params = {}) {
    return new Promise((resolve, reject) => {
      pending.set(++id, { resolve, reject });
      socket.send(JSON.stringify({ id, method, params }));
    });
  }
  async function evaluate(expression) {
    const response = await send('Runtime.evaluate', { expression, returnByValue: true });
    if (response.exceptionDetails) throw new Error(response.result.description);
    return response.result.value;
  }
  async function key(key, code = key, modifiers = 0) {
    const codes = { Tab: 9, Escape: 27, Enter: 13, Digit3: 51, ArrowRight: 39 };
    const args = { key, code, modifiers, windowsVirtualKeyCode: codes[code] };
    await send('Input.dispatchKeyEvent', { type: 'keyDown', ...args, text: key === 'Enter' ? '\r' : undefined });
    await send('Input.dispatchKeyEvent', { type: 'keyUp', ...args });
  }

  const failures = [];
  async function check(label, test) {
    try {
      await test();
      console.log('PASS ' + label);
    } catch (error) {
      failures.push(label + ': ' + error.message);
    }
  }
  await send('Network.enable');
  await send('Network.setBlockedURLs', { urls: ['https://*/*'] });
  async function load() {
    await send('Page.navigate', { url: url.href });
    await until(() => evaluate('Boolean(window.VF?.DATA.words.length && document.querySelector("[data-nav]"))'), 'app boot');
  }

  await load();
  await check('Tailwind utilities render with all external CDNs blocked', async () => {
    assert.deepEqual(await evaluate(`(() => {
      const nav = document.querySelector('[data-nav]');
      const local = document.querySelector('link[href="/static/tailwind.css"]');
      const cdn = document.querySelector('script[src*="tailwindcss.com"]');
      return [Boolean(local?.sheet), Boolean(cdn), getComputedStyle(nav).display,
        getComputedStyle(document.body).overflowX];
    })()`), [true, false, 'flex', 'clip']);
  });
  await evaluate(`Store.setSettings({ formats: { 'mc-ej': true, 'mc-je': false, 'type-je': false, cloze: false } });
    __startSession('words', 1);
    const wrong = VF.STATE.session.current.q.options.findIndex(option => !option.correct);
    document.querySelectorAll('.opt')[wrong].click();
    document.querySelector('#answer-more').focus();
    document.querySelector('#answer-more').click();`);
  const snapshot = () => evaluate(`({ index: VF.STATE.session.idx, answered: VF.STATE.session.answered,
    logs: Store.getLogs().length, cards: Object.keys(Store.getAllCards()).length })`);

  await check('A-02/A-04 / initial focus, inert, and both Tab directions', async () => {
    for (const modifiers of [0, 8]) {
      for (let i = 0; i < 4; i++) {
        await key('Tab', 'Tab', modifiers);
        assert(await evaluate('document.querySelector("#vf-modal").contains(document.activeElement)'), 'focus escaped the modal');
      }
    }
    assert(await evaluate('document.querySelector("#app").inert'), 'background is interactive');
  });

  await check('A-01 / digit leaves progress, saved cards and logs unchanged', async () => {
    const before = await snapshot();
    await key('3', 'Digit3');
    assert.deepEqual(await snapshot(), before);
  });

  await check('A-04 / focus returns and normal grading resumes', async () => {
    await key('Escape');
    assert(await evaluate('!document.querySelector("#vf-modal") && document.activeElement.id === "answer-more"'));
    const before = await snapshot();
    await key('3', 'Digit3');
    const after = await snapshot();
    assert.equal(after.answered, before.answered + 1);
    assert.equal(after.logs, before.logs + 1);
  });

  await load();
  await evaluate(`__openFlash('etym'); document.querySelector('[data-fc-sec="all"]').click();
    document.querySelector('#fc-card').focus();`);
  await key('Enter');
  await key('Enter');
  await check('A-03 / Escape dismisses the etymology dialog only', async () => {
    assert(await evaluate('Boolean(document.querySelector("#etym-modal"))'));
    await key('Escape');
    assert.deepEqual(await evaluate('[Boolean(document.querySelector("#etym-modal")), VF.STATE.route]'), [false, 'flash']);
    assert.equal(await evaluate('document.activeElement.id'), 'fc-card');
    await key('ArrowRight');
    assert(!await evaluate('Boolean(document.querySelector("#etym-modal"))'));
    await key('Escape');
    assert.equal(await evaluate('VF.STATE.route'), 'flash-pick');
  });

  await check('render escaping / imported text is not interpreted as markup', async () => {
    await load();
    const result = await evaluate(`(() => {
      const original = JSON.parse(JSON.stringify(Store.exportData()));
      const marker = '<vf-audit-marker>' + String.fromCharCode(34, 39, 38);
      const id = VF.DATA.words[0].id;
      try {
        const fixture = JSON.parse(JSON.stringify(original));
        fixture.data.cards[id] = {state:'review', stability:2, difficulty:5, lapses:marker};
        fixture.data.settings = {...fixture.data.settings, newPerDay:marker, reviewPerDay:marker, sectionNewLimit:marker, fsrsWeights:[1], fsrsOptimizedReviews:marker};
        const imported = Store.importData(fixture,'replace').ok;
        VF.go('browse',{deck:'words'});
        __showCardDetail(id,'words');
        const dialog = document.querySelector('#vf-modal');
        const detail = dialog.textContent.includes(marker) && !dialog.querySelector('vf-audit-marker');
        VF.go('settings',{});
        const settings = ['np-val','rp-val','snl-val'].every(id => document.getElementById(id)?.textContent === marker);
        const attributes = ['newPerDay','reviewPerDay','sectionNewLimit'].every(key =>
          document.querySelector('[data-set="' + key + '"]').getAttribute('value') === marker);
        const optimizer = document.querySelector('button#fsrs-opt-btn').parentElement.textContent.includes(marker);
        return {imported, detail, settings, attributes, optimizer, noMarkup: !document.querySelector('vf-audit-marker')};
      } finally { Store.importData(original,'replace'); VF.go('home',{}); }
    })()`);
    assert.deepEqual(result,{imported:true,detail:true,settings:true,attributes:true,optimizer:true,noMarkup:true});
  });

  await check('render types / imported malformed numeric fields and null logs preserve usable pages', async () => {
    await load();
    const result = await evaluate(`(() => {
      const original = JSON.parse(JSON.stringify(Store.exportData()));
      const snapshot = Store.exportData();
      const id = VF.deckCards('words')[0].id;
      const other = VF.deckCards('words')[1].id;
      const malformed = {toString: null};
      try {
        snapshot.data.cards = {
          [id]: {state: 'review', due: malformed, stability: malformed, difficulty: '8.5', lapses: 2},
          [other]: {state: 'review', stability: 1.2, difficulty: { unexpected: true }}
        };
        snapshot.data.settings = {...snapshot.data.settings,
          requestRetention: malformed, newPerDay: malformed, reviewPerDay: malformed,
          fsrsWeights: [1], fsrsOptimizedReviews: malformed, fsrsOptimizedAt: malformed};
        snapshot.data.logs = [null];
        const imported = Store.importData(snapshot, 'replace').ok;
        const stored = JSON.stringify(Store.exportData().data);
        const pages = {};
        for (const route of ['home', 'stats', 'settings']) {
          VF.go(route);
          pages[route] = Boolean(document.querySelector('[data-nav="' + route + '"][aria-current="page"]'));
        }
        VF.go('stats');
        const stats = document.querySelector('#app').textContent;
        VF.go('browse', { deck: 'words' });
        __showCardDetail(id, 'words');
        const detail = Boolean(document.querySelector('#vf-modal'));
        return { imported, pages, detail, difficulty: stats.includes('難8.5') && stats.includes('難—'),
          unchanged: JSON.stringify(Store.exportData().data) === stored };
      } finally { Store.importData(original, 'replace'); VF.go('home'); }
    })()`);
    assert.deepEqual(result, {
      imported: true, pages: { home: true, stats: true, settings: true }, detail: true, difficulty: true, unchanged: true
    });
  });

  async function openStudyReturnDialog() {
    await evaluate(`{ __openFlash('etym'); document.querySelector('[data-fc-sec="all"]').click();
      document.querySelector('#fc-flip').click(); document.querySelector('#fc-card').click();
      Store.setSettings({ studyTimeAskOnReturn: true });
      window.dispatchEvent(new PageTransitionEvent('pagehide'));
      const now = Date.now;
      Date.now = () => now() + VFStudyTime.ASK_MIN_AWAY_MS + 1000;
      window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }));
      Date.now = now; }`);
  }

  await check('A-04 / return-to-study dialog preserves the underlying modal', async () => {
    await openStudyReturnDialog();
    assert(await evaluate('document.querySelector("#etym-modal").inert'));
    await key('Escape');
    assert(await evaluate('Boolean(document.querySelector("#study-return-dialog"))'));
    assert.equal(await evaluate('document.activeElement.dataset.srd'), 'resume');
    await key('Enter');
    assert(await evaluate('!document.querySelector("#study-return-dialog") && !document.querySelector("#etym-modal").inert'));
    assert.equal(await evaluate('document.activeElement.id'), 'etym-modal');
    await key('Escape');
    assert.equal(await evaluate('VF.STATE.route'), 'flash');
  });

  await check('A-04 / ending study also closes underlying dialogs', async () => {
    await load();
    await openStudyReturnDialog();
    await evaluate(`document.querySelector('[data-srd="end"]').click(); document.querySelector('[data-srd="home"]').click();`);
    assert(await evaluate('VF.STATE.route === "home" && !document.querySelector("#app").inert && !document.querySelector("#etym-modal")'));
  });

  await check('A-04 / changed browse results restore focus to the search field', async () => {
    await evaluate(`VF.go('browse', { deck: 'words' });
      const input = document.querySelector('#browse-q');
      input.value = 'no-such-english-word-000';
      input.dispatchEvent(new Event('input', { bubbles: true }));
      document.querySelector('[data-detail]').click();`);
    await until(() => evaluate('!document.querySelector("[data-detail]")'), 'search results');
    await key('Escape');
    assert.equal(await evaluate('document.activeElement.id'), 'browse-q');
  });

  await check('PM-01 / forced dialog exit resumes counting in the next study', async () => {
    await load();
    const result = await evaluate(`(() => {
      const originalNow = Date.now;
      let clock = originalNow() + 60000;
      if (Store.todayStr(clock) !== Store.todayStr(clock+60000)) clock += 60000;
      Date.now = () => clock;
      try {
        Store.setSettings({ studyTimeAskOnReturn: true });
        __openFlash('words');
        document.querySelector('[data-fc-sec="all"]').click();
        window.dispatchEvent(new Event('pointerdown'));
        window.dispatchEvent(new PageTransitionEvent('pagehide'));
        clock += VFStudyTime.ASK_MIN_AWAY_MS + 1000;
        window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }));
        const shown = Boolean(document.querySelector('#study-return-dialog'));
        VF.go('home', {});
        const closed = !document.querySelector('#study-return-dialog') && !document.querySelector('#app').inert;
        const before = Store.getStudyMs(clock);
        __openFlash('words');
        document.querySelector('[data-fc-sec="all"]').click();
        window.dispatchEvent(new Event('pointerdown'));
        clock += 10000;
        window.dispatchEvent(new PageTransitionEvent('pagehide'));
        return {shown, closed, delta: Store.getStudyMs(clock)-before};
      } finally { Date.now = originalNow; }
    })()`);
    assert.deepEqual(result, {shown: true, closed: true, delta: 10000});
  });

  await check('PM-03 / flash result and empty views are not study routes', async () => {
    await load();
    const result = await evaluate(`(() => {
      const original = VF.DATA.words;
      const originalNow = Date.now;
      let clock = originalNow() + 60000;
      if (Store.todayStr(clock) !== Store.todayStr(clock + 60000)) clock += 60000;
      Date.now = () => clock;
      try {
        Store.setSettings({wordDataset: 'target1900'});
        VF.DATA.words = [{id:'vf-test-single',term:'one',meaning:'一',section:1}];
        __openFlash('words');
        document.querySelector('[data-fc-sec="all"]').click();
        window.dispatchEvent(new Event('pointerdown'));
        const before = Store.getStudyMs(clock);
        clock += 6000;
        document.querySelector('#fc-next').click();
        const done = VF.STATE.route;
        clock += 11000;
        document.querySelector('#fc-again').click();
        const again = VF.STATE.route;
        window.dispatchEvent(new Event('pointerdown'));
        clock += 4000;
        VF.go('home', {});
        VF.DATA.words = [];
        __openFlash('words');
        document.querySelector('[data-fc-sec="all"]').click();
        const empty = VF.STATE.route;
        clock += 7000;
        document.querySelector('#fc-empty-back').click();
        VFStudyTime.flush();
        return {done, again, empty, back: VF.STATE.route, elapsed: Store.getStudyMs(clock) - before};
      } finally { VF.DATA.words = original; VF.go('home', {}); Date.now = originalNow; }
    })()`);
    assert.deepEqual(result, {done:'flash-result', again:'flash', empty:'flash-message', back:'browse', elapsed:10000});
  });

  await check('SB-01/04 / quarantine, owner hold, safe conflict details and stale click', async () => {
    await load();
    const result = await evaluate(`(() => {
      const calls = [];
      const marker = '<vf-audit-marker>test</vf-audit-marker>';
      const user = {uid:'a', email:'a@example.invalid'};
      window.VFAuth = {current:()=>user};
      window.confirm = () => true;
      window.VFSync = {
        status:'saved',
        snapshot:()=>({settingsConflict:{local:{reviewPerDay:150, extra:marker},remote:{reviewPerDay:250},token:'observed'}}),
        recoveryStatus:()=>({quarantined:2, pending:3, requiresConfirmation:true, token:'queue', localCounts:{log:2}}),
        resolveSettingsConflict:(choice,token)=>calls.push([choice,token]),
        confirmRecovery:(id,token)=>calls.push([id,token])
      };
      VF.go('settings',{});
      const panel = document.querySelector('[data-sec="account"]');
      const text = panel.textContent;
      document.getElementById('sync-confirm').click();
      document.getElementById('sync-local').click();
      user.uid = 'b';
      document.getElementById('sync-cloud').click();
      VFSync.lastError = 'local-data-belongs-to-another-account';
      __VFApp.showSyncHold();
      const hidden = document.getElementById('app').inert && !!document.getElementById('sync-hold');
      let guarded = false;
      try { Store.setSettings({reviewPerDay:100}); } catch { guarded = true; }
      VFSync.lastError = null;
      __VFApp.showSyncHold();
      return {calls, hidden, guarded, shown: !document.getElementById('app').hidden,
        safe: !panel.querySelector('vf-audit-marker') && text.includes(marker),
        status: text.includes('同期未完了') && !text.includes('保存済み') && text.includes('150') && text.includes('250')};
    })()`);
    assert.deepEqual(result, {calls:[['a','queue'],['local','observed']], hidden:true, guarded:true, shown:true, safe:true, status:true});
  });

  for (const failure of failures) console.error('FAIL ' + failure);
  assert.equal(failures.length, 0);
} finally {
  if (socket) socket.close();
  chrome.kill();
  await closed;
  await rm(profile, { recursive: true, force: true, maxRetries: 5 });
}
