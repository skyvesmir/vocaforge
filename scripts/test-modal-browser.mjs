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
  // The SDK freezes the background after paint and keeps the closing pane
  // mounted until its exit transition finishes. Keep testing the final DOM.
  function waitFor(expression) {
    return until(() => evaluate(expression), expression);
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
  await send('Network.setBlockedURLs', { urls: ['https://*'] });
  async function load() {
    await send('Page.navigate', { url: url.href });
    await until(() => evaluate('Boolean(window.VF?.DATA.words.length && document.querySelector("[data-nav]"))'), 'app boot');
  }

  await load();
  await evaluate(`Store.setSettings({ formats: { 'mc-ej': true, 'mc-je': false, 'type-je': false, cloze: false } });
    __startSession('words', 1);
    const wrong = VF.STATE.session.current.q.options.findIndex(option => !option.correct);
    document.querySelectorAll('.opt')[wrong].click();
    document.querySelector('#answer-more').focus();
    document.querySelector('#answer-more').click();`);
  const snapshot = () => evaluate(`({ index: VF.STATE.session.idx, answered: VF.STATE.session.answered,
    logs: Store.getLogs().length, cards: Object.keys(Store.getAllCards()).length })`);

  await check('A-02/A-04 / initial focus, inert, and both Tab directions', async () => {
    await waitFor('document.querySelector("#app").inert && document.activeElement.id === "vf-modal"');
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

  await check('A-04 / held Escape dismisses only the confirmation above a detail', async () => {
    const before = await snapshot();
    await evaluate(`window.confirmResult = null;
      VFDialogs.confirm('学習を終了しますか？').then(ok => { window.confirmResult = ok; });`);
    await waitFor('document.querySelector("#vf-modal")?.inert && document.activeElement.textContent === "キャンセル"');
    await key('3', 'Digit3');
    await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
    await waitFor('!document.querySelector("[role=alertdialog]")');
    await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27, autoRepeat: true });
    await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
    assert(await evaluate(`confirmResult === false && document.querySelector("#app").inert &&
      document.querySelector("#vf-modal[data-open]")?.contains(document.activeElement)`));
    assert.deepEqual(await snapshot(), before);
  });

  await check('A-04 / focus returns and normal grading resumes', async () => {
    await key('Escape');
    await waitFor('!document.querySelector("#vf-modal")');
    assert(await evaluate('!document.querySelector("#vf-modal") && document.activeElement.id === "answer-more"'));
    const before = await snapshot();
    await key('3', 'Digit3');
    await until(async () => (await snapshot()).answered > before.answered, 'durable grade');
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
    await waitFor('!document.querySelector("#etym-modal")');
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
      const getCard = Store.getCard, getSettings = Store.getSettings;
      const marker = '<vf-audit-marker>' + String.fromCharCode(34, 39, 38);
      const id = VF.DATA.words[0].id;
      try {
        const fixture = JSON.parse(JSON.stringify(original));
        fixture.data.cards[id] = {state:'review', stability:2, difficulty:5, lapses:marker};
        fixture.data.settings = {...fixture.data.settings, newPerDay:marker, reviewPerDay:marker, sectionNewLimit:marker, fsrsWeights:[1], fsrsOptimizedReviews:marker};
        let rejected = false;
        try { VFSchema.readBackup(fixture,original.owner); } catch { rejected = true; }
        // Still check escaping in the view independently of the new rejection.
        Store.getCard = () => fixture.data.cards[id];
        Store.getSettings = () => ({...getSettings(), ...fixture.data.settings});
        VF.go('browse',{deck:'words'});
        __showCardDetail(id,'words');
        const dialog = document.querySelector('#vf-modal');
        const detail = dialog.textContent.includes(marker) && !dialog.querySelector('vf-audit-marker');
        VF.go('settings',{});
        const settings = ['np-val','rp-val','snl-val'].every(id => document.getElementById(id)?.textContent === marker);
        const attributes = ['newPerDay','reviewPerDay','sectionNewLimit'].every(key =>
          document.querySelector('[data-set="' + key + '"]').getAttribute('value') === marker);
        const optimizer = document.querySelector('button#fsrs-opt-btn').parentElement.textContent.includes(marker);
        return {rejected, detail, settings, attributes, optimizer, noMarkup: !document.querySelector('vf-audit-marker')};
      } finally { Store.getCard = getCard; Store.getSettings = getSettings; VF.go('home',{}); }
    })()`);
    assert.deepEqual(result,{rejected:true,detail:true,settings:true,attributes:true,optimizer:true,noMarkup:true});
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
    await waitFor('document.querySelector("#etym-modal")?.inert && document.activeElement.dataset.srd === "resume"');
    assert(await evaluate('document.querySelector("#etym-modal").inert'));
    await key('Escape');
    assert(await evaluate('Boolean(document.querySelector("#study-return-dialog"))'));
    assert.equal(await evaluate('document.activeElement.dataset.srd'), 'resume');
    await key('Enter');
    await waitFor('!document.querySelector("#study-return-dialog")');
    assert(await evaluate('!document.querySelector("#study-return-dialog") && !document.querySelector("#etym-modal").inert'));
    assert.equal(await evaluate('document.activeElement.id'), 'etym-modal');
    await key('Escape');
    await waitFor('!document.querySelector("#etym-modal")');
    assert.equal(await evaluate('VF.STATE.route'), 'flash');
  });

  await check('A-04 / ending study also closes underlying dialogs', async () => {
    await load();
    await openStudyReturnDialog();
    await evaluate(`document.querySelector('[data-srd="end"]').click(); document.querySelector('[data-srd="home"]').click();`);
    assert(await evaluate('VF.STATE.route === "home" && !document.querySelector("#app").inert && !document.querySelector("#etym-modal")'));
  });

  await check('A-04 / keyboard focus follows the study summary', async () => {
    // Reset the monotonic study clock after the preceding synthetic absence.
    await load();
    await openStudyReturnDialog();
    await evaluate(`document.querySelector('[data-srd="end"]').click();`);
    await waitFor('document.activeElement.dataset.srd === "home"');
    await key('Enter');
    assert(await evaluate('VF.STATE.route === "home" && !document.querySelector("#app").inert && !document.querySelector("#etym-modal")'));
  });

  await check('A-04 / cancel preserves a pre-existing background lock', async () => {
    try {
      await evaluate(`document.querySelector('#app').inert = true; window.confirmResult = null;
        VFDialogs.confirm('確認').then(ok => { window.confirmResult = ok; });`);
      await waitFor('document.querySelector("[role=alertdialog]")?.contains(document.activeElement)');
      await key('Escape');
      await waitFor('!document.querySelector("[role=alertdialog]")');
      assert(await evaluate('confirmResult === false && document.querySelector("#app").inert'));
    } finally {
      await evaluate('document.querySelector("#app").inert = false');
    }
  });

  await check('A-04 / changed browse results restore focus to the search field', async () => {
    await evaluate(`VF.go('browse', { deck: 'words' });
      const input = document.querySelector('#browse-q');
      input.value = 'no-such-english-word-000';
      input.dispatchEvent(new Event('input', { bubbles: true }));
      document.querySelector('[data-detail]').click();`);
    await until(() => evaluate('!document.querySelector("[data-detail]")'), 'search results');
    await key('Escape');
    await waitFor('!document.querySelector("#vf-modal")');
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

  for (const failure of failures) console.error('FAIL ' + failure);
  assert.equal(failures.length, 0);
} finally {
  if (socket) socket.close();
  chrome.kill();
  await closed;
  await rm(profile, { recursive: true, force: true, maxRetries: 5 });
}
