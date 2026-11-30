// 全画面の撮影＋実測（VocaForge 用）。
//   node d2/shoot.cjs <dark|light> <m400|m360|pc> [reduce] [--out <出力フォルダ>]
//   前提: アプリが VF_PORT（既定 5199）で動いていること（リポジトリで `npx vite --port 5199 --host 127.0.0.1`）。
//   出力: <出力フォルダ>/<mode>-<theme>/*.png（見る用）と <出力フォルダ>/meas/<mode>-<theme>.json（測る用）
//   出力フォルダの既定は d2/shots。変更前は --out out/shots/before、変更後は --out out/shots/after にする。
//   外への通信は、Tailwind・FontAwesome・Google Fonts だけ手元のファイルに差し替える（それ以外は遮断）。
const { launch } = require('./browser.cjs');
const fs = require('fs');
const { execFileSync } = require('node:child_process');
const SP = __dirname, NM = SP + '/node_modules';
const argv = process.argv.slice(2);
const oi = argv.indexOf('--out');
const OUTROOT = require('path').resolve(oi >= 0 ? argv[oi + 1] : (process.env.SHOT_OUT || SP + '/shots'));
if (oi >= 0) argv.splice(oi, 2);
const PORT = process.env.VF_PORT || '5199';
// 撮影で使う書体（Google Fonts の代わりに、手元の @fontsource から出す）。書体を変えたら d2/fonts.json に足す（README）。
const FONTS = (() => { try { return JSON.parse(fs.readFileSync(SP + '/fonts.json', 'utf8')); } catch (e) { return [['inter', [400, 600, 800]], ['noto-sans-jp', [400, 500, 700]]]; } })();
// 一部の画面だけ撮り直す: ONLY='^(01|04)-' node d2/shoot.cjs dark m400 --out ...（画面名の正規表現。実測は、既存の meas/*.json に足される）
const ONLY = process.env.ONLY ? new RegExp(process.env.ONLY) : null;
if (!process.env.NO_TW) { try { execFileSync('node', [SP + '/build-tw.cjs'], { stdio: 'pipe' }); } catch (e) { console.error('tw.css を作れなかった（古い tw.css があればそれを使う）:', String(e.stderr || e.message).slice(0, 200)); } }
const theme = argv[0] || 'dark';
const mode = argv[1] || 'm400';
const reduce = argv[2] === 'reduce';
const VP = { m400: [400, 860], m360: [360, 640], pc: [1280, 800] }[mode];
const DPR = mode === 'm400' ? 2 : 1;
const tag = mode + '-' + theme + (reduce ? '-reduce' : '');
const OUT = `${OUTROOT}/${tag}`; fs.mkdirSync(OUT, { recursive: true });
fs.mkdirSync(`${OUTROOT}/meas`, { recursive: true });
const meas = { tag, vp: VP, dpr: DPR, shots: {}, notes: {} };

(async () => {
  const browser = await launch();
  const ctx = await browser.newContext({
    viewport: { width: VP[0], height: VP[1] }, deviceScaleFactor: DPR, colorScheme: theme,
    isMobile: mode !== 'pc', hasTouch: mode !== 'pc', reducedMotion: reduce ? 'reduce' : 'no-preference'
  });
  const page = await ctx.newPage();
  page.setDefaultTimeout(5000); // 見つからない要素で30秒止まらない
  const errs = [];
  page.on('pageerror', e => errs.push('pageerror: ' + e.message));
  const tw = fs.readFileSync(SP + '/tw.css', 'utf8');
  await page.route(/cdn\.tailwindcss\.com/, r => r.fulfill({ contentType: 'text/javascript', body:
    'window.tailwind={};var s=document.createElement("style");s.textContent=' + JSON.stringify(tw) + ';document.head.appendChild(s);' }));
  await page.route(/cdn\.jsdelivr\.net\/npm\/@fortawesome\/fontawesome-free@6\.4\.0\/(.*)/, r => {
    const rel = r.request().url().split('fontawesome-free@6.4.0/')[1];
    const f = NM + '/@fortawesome/fontawesome-free/' + rel;
    if (!fs.existsSync(f)) return r.abort();
    r.fulfill({ path: f, contentType: f.endsWith('.css') ? 'text/css' : 'font/woff2' });
  });
  await page.route(/fonts\.googleapis\.com/, r => {
    let css = '';
    for (const [pkg, ws] of FONTS)
      for (const w of ws) css += fs.readFileSync(`${NM}/@fontsource/${pkg}/${w}.css`, 'utf8').replace(/url\(\.\/files\//g, `url(/__f/${pkg}/`);
    r.fulfill({ contentType: 'text/css', body: css });
  });
  await page.route(/\/__f\//, r => {
    const m = r.request().url().match(/__f\/([^/]+)\/(.+)$/);
    const f = `${NM}/@fontsource/${m[1]}/files/${m[2]}`;
    fs.existsSync(f) ? r.fulfill({ path: f, contentType: 'font/woff2' }) : r.abort();
  });
  await page.route(/^https?:\/\/(?!127\.0\.0\.1)(?!.*fonts\.|.*tailwindcss|.*fontawesome)/, r => r.abort());
  await page.addInitScript(t => { try { localStorage.setItem('vf-theme', t); } catch (e) {} }, theme);

  const wait = ms => page.waitForTimeout(ms);
  await page.goto(`http://127.0.0.1:${PORT}/`);
  await page.waitForFunction(() => window.VF && window.Store && window.renderSettings && document.fonts && VF.DATA && VF.DATA.words, null, { timeout: 30000 });
  await wait(800);

  // ---------- 学習履歴を入れる（現実的な使いはじめ数か月の状態）----------
  const seeded = await page.evaluate(() => {
    const DAY = 86400000, now = Date.now();
    const words = VF.deckCards('words'), phrases = VF.deckCards('phrases'), etym = VF.deckCards('etym');
    const pick = (arr, n) => arr.slice(0, n);
    const mk = (i, over) => Object.assign({
      state: 'review', stability: 3 + (i % 17) * 4, difficulty: 3 + (i % 7), reps: 3 + (i % 6), lapses: i % 11 === 0 ? 2 : 0,
      last_review: now - (2 + (i % 20)) * DAY, due: now + (1 + (i % 30)) * DAY, is_leech: false, suspended: false
    }, over || {});
    let nDue = 0, nLeech = 0;
    const setAll = (arr, n, dueEvery, leechEvery) => pick(arr, n).forEach((c, i) => {
      const o = {};
      if (i % dueEvery === 0) { o.due = now - (i % 4) * DAY - 3600000; nDue++; }
      if (i % leechEvery === 0 && i > 0) { Object.assign(o, { stability: 0.4, reps: 7, lapses: 5, state: 'relearning' }); nLeech++; }
      Store.setCard(c.id, mk(i, o)); Store.markSeen && Store.markSeen(c.id);
    });
    setAll(words, 640, 7, 53);
    setAll(phrases, 260, 9, 61);
    setAll(etym, 120, 11, 70);
    // 復習ログ（保持率が出る）
    for (let k = 0; k < 260; k++) {
      const c = words[k % 640];
      Store.addLog({ card_id: c.id, reviewed_at: new Date(now - (k % 28) * DAY).toISOString(), grade: k % 9 === 0 ? 1 : (k % 4 === 0 ? 4 : 3),
        elapsed_days: 1 + (k % 12), duration_ms: 2500 + (k % 9) * 700, s_before: 4, d_before: 5, s_after: 9, d_after: 5, correct: k % 9 !== 0 });
    }
    // 直近14日の学習量と勉強時間（連続13日）
    const vols = [24, 31, 18, 40, 27, 35, 22, 0, 29, 45, 33, 26, 38, 21];
    for (let d = 13; d >= 0; d--) {
      Store.updateDaily(now - d * DAY, r => { r.new = Math.round(vols[13 - d] * 0.35); r.review = vols[13 - d] - Math.round(vols[13 - d] * 0.35); r.studyMs = vols[13 - d] * 38000; r.weakDone = 0; });
    }
    Store.updateDaily(now, r => { r.new = 6; r.review = 14; r.studyMs = 11 * 60000; });
    // 初回のヒントはいったん見たことにする（隠れ方を別に測る）
    return { nDue, nLeech, learned: Store.stats(words.concat(phrases, etym).map(c => c.id)).learned };
  });
  meas.notes.seeded = seeded;

  // ---------- 撮影ヘルパ ----------
  const measure = () => page.evaluate(() => {
    const vw = innerWidth, vh = innerHeight;
    const out = { vw, vh, sw: document.documentElement.scrollWidth, sh: document.documentElement.scrollHeight, sy: Math.round(scrollY),
      texts: [], taps: [], bfN: 0, bfArea: 0, noName: [], hs: document.querySelectorAll('h1,h2,h3').length, main: !!document.querySelector('main,[role=main]') };
    const skip = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'svg', 'path', 'filter', 'feImage', 'feDisplacementMap']);
    const inView = r => !(r.bottom < 0 || r.top > vh || r.right < 0 || r.left > vw) && r.width >= 1 && r.height >= 1;
    for (const el of document.body.querySelectorAll('*')) {
      if (skip.has(el.tagName)) continue;
      const cs = getComputedStyle(el);
      if (cs.display === 'none' || cs.visibility === 'hidden') continue;
      const r = el.getBoundingClientRect();
      if (!inView(r)) continue;
      const bf = cs.backdropFilter && cs.backdropFilter !== 'none' ? cs.backdropFilter : (cs.webkitBackdropFilter && cs.webkitBackdropFilter !== 'none' ? cs.webkitBackdropFilter : '');
      if (bf) { out.bfN++; out.bfArea += Math.max(0, Math.min(r.right, vw) - Math.max(r.left, 0)) * Math.max(0, Math.min(r.bottom, vh) - Math.max(r.top, 0)); }
      const own = [...el.childNodes].filter(n => n.nodeType === 3 && n.textContent.trim()).map(n => n.textContent.trim()).join(' ');
      if (own) {
        let op = 1; for (let p = el; p && p !== document.documentElement; p = p.parentElement) op *= parseFloat(getComputedStyle(p).opacity);
        out.texts.push({ t: own.slice(0, 26), x: r.left, y: r.top, w: r.width, h: r.height, color: cs.color, fs: parseFloat(cs.fontSize), fw: parseInt(cs.fontWeight) || 400, op, ff: cs.fontFamily.split(',')[0].replace(/"/g, '') });
      }
      if (el.matches('button, a[href], [data-go], [data-nav], input:not([type=hidden]), summary, select, [role=button]')) {
        const label = (el.getAttribute('aria-label') || el.innerText || el.value || el.title || '').trim().replace(/\s+/g, ' ').slice(0, 22);
        out.taps.push({ tag: el.tagName.toLowerCase() + (el.type ? ':' + el.type : '') + (el.classList.contains('toggle') ? '.toggle' : ''), label, w: Math.round(r.width), h: Math.round(r.height), x: Math.round(r.left), y: Math.round(r.top) });
        if (!label && !(el.id && document.querySelector('label[for="' + el.id + '"]'))) out.noName.push({ tag: el.tagName.toLowerCase(), cls: (el.className || '').toString().slice(0, 50), id: el.id || '' });
      }
    }
    return out;
  });
  const shotN = {};
  const shot = async (name, opt = {}) => {
    if (ONLY && !ONLY.test(name)) return; // ONLY に合わない画面は撮らない（画面の移動は、そのまま進む）
    await wait(opt.wait || 450);
    const file = `${OUT}/${name}.png`;
    await page.screenshot({ path: file, timeout: 90000 }); // 重いガラス表現は、ソフトウェア描画だと数秒かかる
    meas.shots[name] = await measure();
  };
  const scrollShots = async (name, maxN = 3) => {
    const sh = await page.evaluate(() => document.documentElement.scrollHeight), vh = VP[1];
    const step = vh - 140, n = Math.min(maxN, Math.max(1, Math.ceil((sh - vh) / step) + 1));
    for (let i = 0; i < n; i++) {
      await page.evaluate(y => window.scrollTo(0, y), i * step); await wait(250);
      await shot(`${name}-${i + 1}`, { wait: 200 });
    }
    await page.evaluate(() => window.scrollTo(0, 0));
  };
  const go = async (route, opts) => { await page.evaluate(() => document.querySelectorAll('#vf-modal,#vf-karo-modal').forEach(e => e.remove())); await page.evaluate(([r, o]) => VF.go(r, o), [route, opts || {}]); await wait(700); await page.evaluate(() => window.scrollTo(0, 0)); };
  const clickOpt = async (i) => {
    await page.locator('.opt').nth(i).click({ force: true, timeout: 1500 }).catch(async () => { await page.evaluate(i => { const b = document.querySelectorAll('.opt')[i]; if (b) b.click(); }, i); });
  };
  const tryDo = async (label, fn) => { try { await fn(); } catch (e) { meas.notes['fail-' + label] = String(e.message).slice(0, 120); } };

  // ---------- 1) ホーム（起動直後。ヒントも成長カロの祝いも、初回の状態のまま）----------
  await go('home');
  await shot('01-home-first');
  // 祝い画面（段階が上がった）が出ていれば撮る
  const celebrate = await page.evaluate(() => !!document.querySelector('[data-karo-celebrate], .vf-karo-celebrate, #karo-celebrate'));
  meas.notes.celebrate = celebrate;
  await tryDo('celebclose', async () => { const c = page.locator('[data-karo-modal-close]').first(); if (await c.count()) { await c.click(); await wait(600); } });
  await shot('01b-home-hint');
  // ヒントを閉じる（×）
  await tryDo('hintclose', async () => { const x = page.locator('.vf-karo-close').first(); if (await x.count()) { await x.click(); await wait(300); } });
  await scrollShots('02-home', 3);

  // ---------- 2) デッキ ----------
  await go('decks', { deck: 'words' });
  await scrollShots('03-decks', 2);

  // ---------- 3) 出題（選択式：誤答→手応え選択）----------
  await tryDo('session', async () => {
    await page.evaluate(() => window.__startSession('mix', 'due')); await wait(1300);
    await shot('04-session-q');
    await clickOpt(1); await wait(900);
    await shot('05-session-feedback');
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight)); await wait(400);
    await shot('06-session-grade');
  });
  // 記入式（type-je/cloze）が出るまで進める
  await tryDo('typed', async () => {
    for (let i = 0; i < 25; i++) {
      const hasKb = await page.evaluate(() => !!document.querySelector('#vf-kb, input.kb-display, #type-input, input[type=text]'));
      if (hasKb) break;
      const grade = page.locator('#app button', { hasText: /^できた/ }).first();
      if (await grade.count()) { await grade.click({ force: true, timeout: 1500 }).catch(() => {}); await wait(450); continue; }
      if (await page.locator('.opt').count()) { await clickOpt(0); await wait(450); continue; }
      await wait(250);
    }
    await shot('07-session-typed');
    // 数文字打ってから、わからない→採点
    const keys = page.locator('#vf-kb .kb-key');
    if (await keys.count()) { for (let i = 0; i < 3; i++) await keys.nth(i).click().catch(() => {}); await wait(300); await shot('08-session-typed-input'); }
  });
  await tryDo('exit', async () => { await page.evaluate(() => VF.go('home')); await wait(600); });

  // ---------- 4) 完了画面（弱点集中15枚を最後まで）----------
  await tryDo('finish', async () => {
    await page.evaluate(() => window.__startSession('weak')); await wait(1200);
    for (let i = 0; i < 60; i++) {
      const done = await page.evaluate(() => /セッション完了|完了！|お疲れ/.test(document.body.innerText));
      if (done) break;
      const grade = page.locator('#app button', { hasText: /^できた/ }).first();
      if (await grade.count() && await grade.isVisible()) { await grade.click({ force: true, timeout: 1500 }).catch(() => {}); await wait(350); continue; }
      if (await page.locator('.opt').count()) { await clickOpt(0); await wait(350); continue; }
      await wait(250);
    }
    await shot('09-session-finish');
    await scrollShots('09b-session-finish', 2);
  });
  await tryDo('exit2', async () => { await page.evaluate(() => VF.go('home')); await wait(600); });

  // ---------- 5) 統計・一覧・詳細・フラッシュカード・設定・お願い ----------
  await go('stats'); await tryDo('hint2', async () => { const x = page.locator('.vf-karo-close').first(); if (await x.count()) await x.click(); });
  await scrollShots('10-stats', 4);
  await go('browse', { deck: 'words' }); await tryDo('hint3', async () => { const x = page.locator('.vf-karo-close').first(); if (await x.count()) await x.click(); });
  await shot('11-browse');
  await tryDo('detail', async () => { await page.locator('[data-detail]').nth(2).click({ timeout: 4000 }); await wait(800); await shot('12-detail'); meas.notes.escClosesModal = await (async () => { await page.keyboard.press('Escape'); await wait(300); return !(await page.locator('#vf-modal').count()); })(); await page.locator('#vf-close').click({ force: true, timeout: 1500 }).catch(() => {}); await wait(300); });
  await tryDo('flash', async () => {
    await go('browse', { deck: 'words' });
    await page.locator('#flash-entry').click({ timeout: 4000 }); await wait(800); await shot('13-flash-sections');
    await page.locator('[data-fc-sec]').first().click({ timeout: 4000 }); await wait(900); await shot('14-flash-front');
    await page.mouse.click(VP[0] / 2, VP[1] / 2.4); await wait(700); await shot('15-flash-back');
  });
  await go('settings'); await tryDo('hint4', async () => { const x = page.locator('.vf-karo-close').first(); if (await x.count()) await x.click(); });
  await scrollShots('16-settings', 2);
  await tryDo('settings-open', async () => {
    await page.evaluate(() => document.querySelectorAll('details.set-sec').forEach(d => d.open = true)); await wait(400);
    await scrollShots('17-settings-open', 5);
  });
  await go('feedback'); await shot('18-feedback');

  meas.errors = errs;
  const measFile = `${OUTROOT}/meas/${tag}.json`;
  if (ONLY && fs.existsSync(measFile)) { // 撮り直した分だけ差し替える
    try { const old = JSON.parse(fs.readFileSync(measFile, 'utf8')); meas.shots = { ...old.shots, ...meas.shots }; meas.notes = { ...old.notes, ...meas.notes }; } catch (e) { /* 壊れていたら上書き */ }
  }
  fs.writeFileSync(measFile, JSON.stringify(meas));
  console.log(tag, 'shots:', Object.keys(meas.shots).length, 'fails:', JSON.stringify(Object.keys(meas.notes).filter(k => k.startsWith('fail-')).map(k => k + '=' + meas.notes[k])), 'errors:', JSON.stringify(errs.slice(0, 3)));
  await browser.close();
})().catch(e => { console.error('FAIL', e); process.exit(1); });
