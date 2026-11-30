// ブラウザの起動。Arena には Chromium が入っていないことがあるので、順番に試して、最初に動いたものを使う。
//   1. playwright-core の既定のブラウザ（入っていれば）
//   2. @sparticuz/chromium（npm で入る。単体で動く Chromium）
//   3. `npx playwright install chromium`（ダウンロード。ネットワーク次第）
//   4. 見つからなければ null を返す（呼び出し側が「撮れなかった」と正直に報告する）
// 使い方: const { launch, which } = require('./browser.cjs'); const b = await launch();
const { execSync } = require('node:child_process');
const path = require('node:path');

let used = 'none';
let pw = null;
function loadPw() {
  if (pw) return pw;
  for (const name of ['playwright-core', 'playwright']) {
    try { pw = require(name); return pw; } catch (e) { /* 次へ */ }
  }
  try { pw = require(path.join(__dirname, 'node_modules', 'playwright-core')); } catch (e) { pw = null; }
  return pw;
}

async function launch(opts = {}) {
  const lib = loadPw();
  if (!lib) throw new Error('playwright-core が見つからない（npm install playwright-core）');
  const errs = [];
  // 1. 既定
  try { const b = await lib.chromium.launch({ headless: true, ...opts }); used = 'playwright-default'; return b; } catch (e) { errs.push('default: ' + String(e.message).split('\n')[0]); }
  // 2. sparticuz
  try {
    let sp; try { sp = require('@sparticuz/chromium'); } catch (e) { sp = (await import(path.join(__dirname, 'node_modules/@sparticuz/chromium/build/esm/index.js'))).default; }
    const chromium = sp.default || sp;
    const exe = await chromium.executablePath();
    const b = await lib.chromium.launch({ executablePath: exe, args: chromium.args, headless: true, ...opts });
    used = 'sparticuz'; return b;
  } catch (e) { errs.push('sparticuz: ' + String(e.message).split('\n')[0]); }
  // 3. playwright install
  try {
    execSync('npx --yes playwright-core install chromium', { stdio: 'ignore', timeout: 240000 });
    const b = await lib.chromium.launch({ headless: true, ...opts }); used = 'playwright-install'; return b;
  } catch (e) { errs.push('install: ' + String(e.message).split('\n')[0]); }
  const err = new Error('ブラウザを起動できなかった。\n' + errs.join('\n'));
  err.tried = errs; throw err;
}
module.exports = { launch, which: () => used };
if (require.main === module) {
  launch().then(async (b) => { console.log('OK', which(), await b.version()); await b.close(); }).catch((e) => { console.log('NG', e.message); process.exit(1); });
  function which() { return used; }
}
