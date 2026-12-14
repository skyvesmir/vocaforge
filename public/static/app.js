/* VocaForge メインアプリ
 * 学習科学ガイド準拠の語彙トレーナー
 * - データ: words.json / phrases.json / etymology.json / meta.json
 * - 出題: mc-ej / mc-je / type-je（能動的想起の強制）
 * - スケジューリング: FSRS-7（分散学習・望ましい困難）
 */
(function () {
  'use strict';
  const app = document.getElementById('app');

  // 切り出し済みモジュール（このファイルより前に読み込まれる）
  //   app-data.js     … DATA / 正規化 / データセット切替
  //   app-router.js   … STATE / go / render / nav / 詳細モーダル / window.VF 公開
  //   app-settings.js … bindSettings
  const ns = (window.__VFApp = window.__VFApp || {});
  const DATA = ns.DATA;
  const STATE = ns.STATE;
  const render = ns.render;
  const loadFullWords = ns.loadFullWords;
  const loadLeapWords = ns.loadLeapWords;
  const loadFullPhrases = ns.loadFullPhrases;

  // ====== 起動 ======
  async function boot() {
    app.innerHTML = loadingHTML();
    // Do not render or update the previous owner's data while auth is unresolved.
    const blocked = () => {
      ns.showSyncHold();
      return app.hidden;
    };
    try {
      if (!window.VF_CONFIG?.TESTER && !window.VF_CONFIG?.PREVIEW) {
        if (!window.VFAuth) throw Error('認証の準備ができていません。再読み込みしてください。');
        if (!window.VFAuth.ready) await new Promise(resolve => window.VFAuth.onChange(resolve));
        if (blocked()) {
          window.VFAuth.onChange(() => { if (!blocked()) location.reload(); });
          return;
        }
      }
      const [w, p, e, m] = await Promise.all([
        fetch('/static/data/words_target.json').then(r => r.json()),
        fetch('/static/data/phrases_target.json').then(r => r.json()),
        fetch('/static/data/etymology.json').then(r => r.json()),
        fetch('/static/data/meta.json').then(r => r.json())
      ]);
      if (blocked()) return;
      try { Store.checkSources(); } catch {
        // Keep recovery available without touching unreadable originals.
        app.textContent = '保存が途中で止まったか、読み取れない記録があります。保存領域を消去せず、復旧用ファイルを保管してください。';
        const uid = window.VFAuth?.current()?.uid;
        const localOnly = !window.VFAuth && (window.VF_CONFIG?.TESTER || window.VF_CONFIG?.PREVIEW);
        const button = document.createElement('button');
        button.className = 'vf-btn-secondary text-sm';
        button.textContent = '復旧用ファイルを保存';
        button.onclick = () => {
          if (blocked()) return;
          const data = localOnly ? Object.fromEntries(Object.values(Store.K).concat(
            Store.importBackupKey, Store.pendingAnswerKey).map(k => [k, localStorage.getItem(k)]))
            : uid && uid === window.VFAuth?.current()?.uid && window.VFSync.ownsLocalData(uid)
              ? window.VFSync.recoveryExport() : null;
          if (!data) return alert('所有者を確認できません。元のアカウントで開いてください。');
          const link = document.createElement('a');
          link.download = 'vocaforge-recovery.json';
          link.href = URL.createObjectURL(new Blob([JSON.stringify({data})], {type:'application/json'}));
          link.click();
          setTimeout(() => URL.revokeObjectURL(link.href), 30000);
        };
        app.append(button);
        return;
      }
      DATA.words = w; DATA.phrases = p; DATA.etym = e; DATA.meta = m;
      // 語根テーマの対応表（{カードID: テーマ名}）をここで1回だけ構築する。
      // 事前生成した別JSONは持たない（元データ修正時のズレを避けるため実行時に作る）。
      if (ns.buildThemeIndex) ns.buildThemeIndex();
      // 単語↔語源カードのリンク表（失敗しても続行：リンク非表示になるだけ）
      fetch('/static/data/etym_links.json').then(r => r.json())
        .then(l => { DATA.etymLinks = l; }).catch(() => {});
      // 全部バージョン選択中なら先にロード（失敗しても1900で続行）
      // 旧 'wf-' IDの進捗が残っている場合もロードしてIDマイグレーションを実行
      if (Store.getSettings().wordDataset === 'full' || Store.hasCardIdPrefix('wf-')) await loadFullWords();
      if (Store.getSettings().wordDataset === 'leap') await loadLeapWords();
      // 熟語全部バージョン選択中、または既に pf- の進捗がある場合はロード
      if (Store.getSettings().phraseDataset === 'full' || Store.hasCardIdPrefix('pf-')) await loadFullPhrases();
      if (blocked()) return;
      render();
      // 日次記録の dueTotal / weakTotal を「その日の最初に見た時点」で確定させる。
      // 2回目以降の呼び出しは Store 側で無視されるので後から増えることはない。
      if (window.__VFSession && window.__VFSession.captureDailyTotals) {
        window.__VFSession.captureDailyTotals(Date.now());
      }
      // 認証状態が変化したら設定画面を更新
      if (window.VFAuth) window.VFAuth.onChange(() => {
        if (!blocked() && STATE.route === 'settings') render();
      });
      // クラウド同期ステータスが変化したら設定画面を更新
      if (window.VFSync) window.VFSync.onChange(() => {
        if (!blocked() && STATE.route === 'settings') render();
      });
    } catch (err) {
      const notice = document.createElement('div');
      notice.className = 'p-8 text-center text-red-400';
      notice.textContent = 'データ読み込み失敗: ' + err.message;
      app.replaceChildren(notice);
    }
  }

  function loadingHTML() {
    return '<div class="min-h-screen flex flex-col items-center justify-center gap-4">' +
      '<div class="text-3xl font-extrabold tracking-tight vf-brand-mark" aria-label="VocaForge">' +
        '<img class="vf-brand-logo vf-brand-logo-load" src="/static/vocaforge-logo.webp" alt="" width="960" height="320" hidden onload="this.hidden=false;this.nextElementSibling.hidden=true">' +
        '<span><span class="text-brand">Voca</span>Forge</span>' +
      '</div>' +
      '<i class="fas fa-circle-notch fa-spin text-2xl text-brand"></i>' +
      '<p class="text-slate-400 text-sm">語彙データを読み込み中…</p></div>';
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
