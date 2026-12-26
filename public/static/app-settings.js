/* 設定画面のイベント束ね（app.js から切り出し／内容は無変更）
 * テーマ / データセット切替 / スライダー / FSRS最適化 /
 * ログイン・ログアウト / リセット / エクスポート / インポート
 */
(function () {
  'use strict';
  const ns = (window.__VFApp = window.__VFApp || {});
  const DATA = ns.DATA;
  const go = ns.go;
  const render = ns.render;
  const loadFullWords = ns.loadFullWords;
  const loadLeapWords = ns.loadLeapWords;
  const loadFullPhrases = ns.loadFullPhrases;
  // 遅延解決ブリッジ: bindAccount は app-account.js（後読み込み）で定義される
  function bindAccount() { return ns.bindAccount.apply(null, arguments); }

  function bindSettings() {
    function redrawSettings(button) {
      const preview = document.querySelector('#kb-preview .kb-display')?.value;
      const selector = ['data-kb-align', 'data-kb-reset', 'data-theme'].find(attr => button.hasAttribute(attr));
      render(true);
      const next = document.querySelector('#kb-preview .kb-display');
      if (next && preview != null) next.value = preview;
      if (selector) document.querySelector('button[' + selector + '="' + button.getAttribute(selector) + '"]')?.focus({ preventScroll: true });
    }
    // 外観テーマ切替
    document.querySelectorAll('button[data-theme]').forEach(b => {
      if (!['light', 'auto', 'dark'].includes(b.dataset.theme)) return;
      b.onclick = () => {
        if (window.__applyTheme) window.__applyTheme(b.getAttribute('data-theme'));
        redrawSettings(b);
      };
    });
    // 魔女文字（見た目だけ）: ON/OFF と種類。学習データ・設定の同期には触れない
    document.querySelectorAll('[data-runes-toggle]').forEach(el => {
      el.onchange = () => {
        if (!window.__applyRunes) return;
        window.__applyRunes(el.checked, window.__runesState().variant);
        // Do not replace an active switch (or its WebGL context) while it has focus.
        const options = document.querySelector('[data-runes-options]');
        if (options) options.hidden = !el.checked;
      };
    });
    document.querySelectorAll('[data-runes-variant]').forEach(el => {
      el.onchange = () => {
        if (window.__applyRunes) window.__applyRunes(true, el.value);
      };
    });
    // カロのヒント（端末ごと。同期しない）
    document.querySelectorAll('[data-karo-toggle]').forEach(el => {
      el.onchange = () => {
        if (!window.VFKaro) return;
        window.VFKaro.setEnabled(el.checked);
        const guide = document.querySelector('[data-settings-guide]');
        if (guide) {
          window.VFUI.render(guide, window.VFKaro.html('settings'));
          window.VFKaro.bind(guide);
        }
      };
    });
    // 画面キーボードの寸法（端末ごと。同期しない）。変えたら試し打ちだけ作り直す
    const kbRefresh = () => {
      const pv = document.getElementById('kb-preview');
      if (!pv || !window.__kbPreviewHtml) return;
      const typed = pv.querySelector('.kb-display');
      const keep = typed ? typed.value : '';
      window.VFUI.render(pv, window.__kbPreviewHtml());
      const t = pv.querySelector('.kb-display'); if (t) t.value = keep;
    };
    document.querySelectorAll('[data-kb]').forEach(el => {
      el.oninput = () => {
        const k = el.getAttribute('data-kb');
        const p = window.__setKbPrefs({ [k]: parseInt(el.value, 10) });
        const lab = document.getElementById('kb-val-' + k);
        if (lab) lab.textContent = p[k] + (k === 'width' ? '%' : 'px');
        kbRefresh();
      };
    });
    document.querySelectorAll('[data-kb-toggle]').forEach(el => {
      el.onchange = () => { window.__setKbPrefs({ [el.getAttribute('data-kb-toggle')]: el.checked }); kbRefresh(); };
    });
    document.querySelectorAll('[data-kb-align]').forEach(b => {
      b.onclick = () => { window.__setKbPrefs({ align: b.getAttribute('data-kb-align') }); redrawSettings(b); };
    });
    document.querySelectorAll('[data-kb-reset]').forEach(b => {
      b.onclick = () => { window.__setKbPrefs(window.__kbDefaults()); redrawSettings(b); };
    });
    const kbPv = document.getElementById('kb-preview');
    if (kbPv) kbPv.addEventListener('pointerdown', e => {
      const b = e.target.closest('.kb-key[data-k]');
      const inp = kbPv.querySelector('.kb-display');
      if (!b || !inp) return;
      e.preventDefault();
      const k = b.getAttribute('data-k');
      if (k === 'Backspace') inp.value = inp.value.slice(0, -1);
      else if (inp.value.length < 40) inp.value += (k === 'Space' ? ' ' : k);
    });
    // 単語DB切替（ターゲット1900 / 全部バージョン / Leap）
    document.querySelectorAll('[data-dataset]').forEach(b => {
      b.onclick = async () => {
        const mode = b.getAttribute('data-dataset');
        if (mode === Store.getSettings().wordDataset) return;
        if ((mode === 'full' && !DATA.wordsFull) || (mode === 'leap' && !DATA.wordsLeap)) {
          b.querySelector('[data-vf-label]').innerHTML = '<i class="fas fa-circle-notch fa-spin text-lg"></i><span class="text-xs">読込中…</span>';
          const ok = mode === 'leap' ? await loadLeapWords() : await loadFullWords();
          if (!ok) { await window.VFDialogs.alert('データの読み込みに失敗しました'); render(); return; }
        }
        Store.setSettings({ wordDataset: mode });
        render();
      };
    });
    // 熟語DB切替（ターゲット1000 / 全部バージョン）
    document.querySelectorAll('[data-phrase-dataset]').forEach(b => {
      b.onclick = async () => {
        const mode = b.getAttribute('data-phrase-dataset');
        if (mode === Store.getSettings().phraseDataset) return;
        if (mode === 'full' && !DATA.phrasesFull) {
          b.querySelector('[data-vf-label]').innerHTML = '<i class="fas fa-circle-notch fa-spin text-lg"></i><span class="text-xs">読込中…</span>';
          const ok = await loadFullPhrases();
          if (!ok) { await window.VFDialogs.alert('データの読み込みに失敗しました'); render(); return; }
        }
        Store.setSettings({ phraseDataset: mode });
        render();
      };
    });
    document.querySelectorAll('[data-set]').forEach(el => {
      const key = el.getAttribute('data-set');
      if (el.type === 'checkbox') {
        el.onchange = () => {
          if (key.startsWith('fmt-')) {
            const f = key.slice(4);
            const s = Store.getSettings();
            s.formats[f] = el.checked;
            // 全部OFFは禁止
            if (!Object.values(s.formats).some(Boolean)) { s.formats[f] = true; el.checked = true; void window.VFDialogs.alert('最低1つの出題形式が必要です'); }
            Store.setSettings({ formats: s.formats });
          } else {
            Store.setSettings({ [key]: el.checked });
            // Keep the original control and keyboard focus when revealing the slider.
            if (key === 'reviewCapEnabled') {
              const limit = document.querySelector('[data-review-limit]');
              if (limit) limit.hidden = !el.checked;
            }
          }
        };
      } else if (el.type === 'range') {
        el.oninput = () => {
          if (key === 'requestRetention') {
            document.getElementById('rr-val').textContent = el.value + '%';
            Store.setSettings({ requestRetention: parseInt(el.value, 10) / 100 });
          } else if (key === 'newPerDay') {
            document.getElementById('np-val').textContent = el.value;
            Store.setSettings({ newPerDay: parseInt(el.value, 10) });
          } else if (key === 'reviewPerDay') {
            document.getElementById('rp-val').textContent = el.value;
            Store.setSettings({ reviewPerDay: parseInt(el.value, 10) });
          } else if (key === 'sectionNewLimit') {
            document.getElementById('snl-val').textContent = el.value;
            Store.setSettings({ sectionNewLimit: Math.max(10, parseInt(el.value, 10)) });
          }
        };
      }
    });
    // ---- FSRSパラメータ最適化 ----
    const optBtn = document.getElementById('fsrs-opt-btn');
    if (optBtn && window.FSRSOpt) optBtn.onclick = async () => {
      optBtn.disabled = true;
      const content = optBtn.querySelector('[data-vf-label]');
      const label = content.innerHTML;
      content.innerHTML = '<i class="fas fa-circle-notch fa-spin mr-2"></i>最適化中… 0%';
      try {
        const res = await FSRSOpt.optimize(pct => {
          content.innerHTML = '<i class="fas fa-circle-notch fa-spin mr-2"></i>最適化中… ' + pct + '%';
        });
        if (!res.ok && res.reason === 'holdout_short') {
          await window.VFDialogs.alert('検証に使える新しい復習履歴が、まだ足りません（' + res.testN + ' / ' + res.needTest + ' 件）。\n学習した履歴で採点すると「良くなった」と間違えてしまうため、もう少し学習を続けてから、再度お試しください。');
        } else if (!res.ok) {
          await window.VFDialogs.alert('復習履歴が足りません（' + res.reviews + ' / ' + res.needed + ' 件）。学習を続けてから再度お試しください。');
        } else if (res.applied) {
          const imp = res.before > 0 ? Math.round((1 - res.after / res.before) * 100) : 0;
          await window.VFDialogs.alert('最適化が完了しました！\n\n予測誤差（log loss）: ' + res.before.toFixed(4) + ' → ' + res.after.toFixed(4) +
            (imp > 0 ? '（' + imp + '%改善）' : '') +
            '\n対象レビュー: ' + res.reviews + ' 件' +
            (res.holdout ? '\n※学習に使っていない新しい履歴で検証済み' : ''));
        } else {
          await window.VFDialogs.alert('新しいパラメータが「はっきり良い」とは言えなかったので、変更していません。\n履歴が増えたら、再度お試しください。');
        }
      } catch (e) {
        await window.VFDialogs.alert('最適化に失敗しました: ' + e.message);
      }
      optBtn.disabled = false;
      content.innerHTML = label;
      render();
    };
    const optReset = document.getElementById('fsrs-opt-reset');
    if (optReset && window.FSRSOpt) optReset.onclick = async () => {
      if (await window.VFDialogs.confirm('個人パラメータを破棄してデフォルトに戻しますか？', '元に戻す', '最適化のリセット') && optReset.isConnected) {
        FSRSOpt.resetToDefault();
        render();
      }
    };

    bindAccount(); // ---- ログイン / ログアウト ---- は app-account.js へ切り出し


    VFRecovery.bind();
  }
  ns.bindSettings = bindSettings;
})();
