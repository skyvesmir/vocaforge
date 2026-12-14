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
    // 見出しの開閉を覚える（この端末だけ）
    document.querySelectorAll('details[data-sec]').forEach(d => {
      d.addEventListener('toggle', () => {
        if (window.__setSettingsOpen) window.__setSettingsOpen(d.getAttribute('data-sec'), d.open);
      });
    });
    // 外観テーマ切替
    document.querySelectorAll('[data-theme]').forEach(b => {
      b.onclick = () => {
        if (window.__applyTheme) window.__applyTheme(b.getAttribute('data-theme'));
        render(); // ボタンの選択状態を更新
      };
    });
    // 魔女文字（見た目だけ）: ON/OFF と種類。学習データ・設定の同期には触れない
    document.querySelectorAll('[data-runes-toggle]').forEach(el => {
      el.onchange = () => {
        if (!window.__applyRunes) return;
        window.__applyRunes(el.checked, window.__runesState().variant);
        render(); // 種類の選択欄を出し入れする
      };
    });
    document.querySelectorAll('[data-runes-variant]').forEach(el => {
      el.onchange = () => {
        if (window.__applyRunes) window.__applyRunes(true, el.value);
        render();
      };
    });
    // カロのヒント（端末ごと。同期しない）
    document.querySelectorAll('[data-karo-toggle]').forEach(el => {
      el.onchange = () => {
        if (window.VFKaro) window.VFKaro.setEnabled(el.checked);
        render(); // 設定画面のカロを出し入れする
      };
    });
    // 画面キーボードの寸法（端末ごと。同期しない）。変えたら試し打ちだけ作り直す
    const kbRefresh = () => {
      const pv = document.getElementById('kb-preview');
      if (!pv || !window.__kbPreviewHtml) return;
      const typed = pv.querySelector('.kb-display');
      const keep = typed ? typed.value : '';
      pv.innerHTML = window.__kbPreviewHtml();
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
      b.onclick = () => { window.__setKbPrefs({ align: b.getAttribute('data-kb-align') }); render(); };
    });
    document.querySelectorAll('[data-kb-reset]').forEach(b => {
      b.onclick = () => { window.__setKbPrefs(window.__kbDefaults()); render(); };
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
          b.innerHTML = '<i class="fas fa-circle-notch fa-spin text-lg"></i><span class="text-xs">読込中…</span>';
          const ok = mode === 'leap' ? await loadLeapWords() : await loadFullWords();
          if (!ok) { alert('データの読み込みに失敗しました'); render(); return; }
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
          b.innerHTML = '<i class="fas fa-circle-notch fa-spin text-lg"></i><span class="text-xs">読込中…</span>';
          const ok = await loadFullPhrases();
          if (!ok) { alert('データの読み込みに失敗しました'); render(); return; }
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
            if (!Object.values(s.formats).some(Boolean)) { s.formats[f] = true; el.checked = true; alert('最低1つの出題形式が必要です'); }
            Store.setSettings({ formats: s.formats });
          } else {
            Store.setSettings({ [key]: el.checked });
            // 復習上限のON/OFFは、スライダーの出し入れのため再描画する
            if (key === 'reviewCapEnabled') render();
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
      const label = optBtn.innerHTML;
      optBtn.innerHTML = '<i class="fas fa-circle-notch fa-spin mr-2"></i>最適化中… 0%';
      try {
        const res = await FSRSOpt.optimize(pct => {
          optBtn.innerHTML = '<i class="fas fa-circle-notch fa-spin mr-2"></i>最適化中… ' + pct + '%';
        });
        if (!res.ok && res.reason === 'holdout_short') {
          alert('検証に使える新しい復習履歴が、まだ足りません（' + res.testN + ' / ' + res.needTest + ' 件）。\n学習した履歴で採点すると「良くなった」と間違えてしまうため、もう少し学習を続けてから、再度お試しください。');
        } else if (!res.ok) {
          alert('復習履歴が足りません（' + res.reviews + ' / ' + res.needed + ' 件）。学習を続けてから再度お試しください。');
        } else if (res.applied) {
          const imp = res.before > 0 ? Math.round((1 - res.after / res.before) * 100) : 0;
          alert('最適化が完了しました！\n\n予測誤差（log loss）: ' + res.before.toFixed(4) + ' → ' + res.after.toFixed(4) +
            (imp > 0 ? '（' + imp + '%改善）' : '') +
            '\n対象レビュー: ' + res.reviews + ' 件' +
            (res.holdout ? '\n※学習に使っていない新しい履歴で検証済み' : ''));
        } else {
          alert('新しいパラメータが「はっきり良い」とは言えなかったので、変更していません。\n履歴が増えたら、再度お試しください。');
        }
      } catch (e) {
        alert('最適化に失敗しました: ' + e.message);
      }
      optBtn.disabled = false;
      optBtn.innerHTML = label;
      render();
    };
    const optReset = document.getElementById('fsrs-opt-reset');
    if (optReset && window.FSRSOpt) optReset.onclick = () => {
      if (confirm('個人パラメータを破棄してデフォルトに戻しますか？')) {
        FSRSOpt.resetToDefault();
        render();
      }
    };

    bindAccount(); // ---- ログイン / ログアウト ---- は app-account.js へ切り出し


    const rb = document.getElementById('reset-btn');
    if (rb) rb.onclick = () => {
      if (confirm('すべての学習進捗・統計を削除します。元に戻せません。よろしいですか？')) {
        Store.reset(); go('home');
      }
    };

    // ---- エクスポート ----
    const eb = document.getElementById('export-btn');
    if (eb) eb.onclick = () => {
      const payload = JSON.stringify(Store.exportData(), null, 2);
      const blob = new Blob([payload], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      const d = new Date();
      const stamp = d.getFullYear() + ('0'+(d.getMonth()+1)).slice(-2) + ('0'+d.getDate()).slice(-2) +
        '-' + ('0'+d.getHours()).slice(-2) + ('0'+d.getMinutes()).slice(-2);
      a.href = url;
      a.download = 'vocaforge-backup-' + stamp + '.json';
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    };

    // ---- インポート ----
    const ib = document.getElementById('import-btn');
    const ifile = document.getElementById('import-file');
    if (ib && ifile) {
      // The native picker and confirmation dialogs can outlive an auth session.
      let picker, serial = 0;
      const localOnly = () => (window.VF_CONFIG?.TESTER === true || window.VF_CONFIG?.PREVIEW === true) && !window.VFAuth;
      const capture = () => localOnly() ? 'tester' : window.VFSync?.captureImportScope?.();
      const valid = token => token === 'tester' ? localOnly()
        : !!token && window.VFSync?.isImportScopeCurrent?.(token);
      const cancel = () => {
        ifile.value = '';
        alert('保存先を確認できないため中止しました。アカウントを確認してファイルを選び直してください。');
      };
      ib.onclick = () => {
        serial++;
        picker = capture();
        if (!valid(picker)) return cancel();
        ifile.click();
      };
      ifile.onchange = () => {
        const file = ifile.files && ifile.files[0];
        if (!file) return;
        const token = picker === undefined ? capture() : picker;
        picker = undefined;
        const request = ++serial;
        const current = () => request === serial && valid(token);
        if (!current()) return cancel();
        const reader = new FileReader();
        reader.onload = () => {
          if (!current()) return cancel();
          let obj;
          try { obj = JSON.parse(reader.result); }
          catch (e) { alert('JSONとして読み込めませんでした'); ifile.value = ''; return; }
          const merge = confirm(
            'インポート方法を選んでください。\n\n' +
            '［OK］ 統合：現在のデータに取り込み分を足し合わせる\n' +
            '［キャンセル］ 置換：現在のデータを消して取り込み分で置き換える'
          );
          // 「置換」は取り返しがつかないので、実行前に2段階で確認する
          if (!current()) return cancel();
          if (!merge) {
            const ok1 = confirm(
              '【確認 1/2】「置換」を選びました。\n\n' +
              '今のデータは全て消えます。\n' +
              '　・カードの記憶状態（学習の進み具合）\n' +
              '　・復習ログ\n' +
              '　・日次記録（ミッション・ゲームの記録を含む）\n' +
              '　・設定\n' +
              'これらがファイルの内容に置き換わり、元に戻せません。\n\n' +
              '続けますか？（合体させたい場合はキャンセルして「統合」を選び直してください）'
            );
            if (!current()) return cancel();
            if (!ok1) { alert('インポートを中止しました'); ifile.value = ''; return; }
            const ok2 = confirm(
              '【確認 2/2】本当に今のデータを全て消して置き換えますか？\n\n' +
              '・元に戻すには、事前にエクスポートしたファイルが必要です\n' +
              '・サーバーに新しい記録が残っているカードは、次のログイン時に\n' +
              '　サーバー側の新しい内容が戻ってくることがあります\n' +
              '　（新しい方を残す仕組みのため）\n\n' +
              'この操作を実行する場合は［OK］を押してください。'
            );
            if (!ok2) { alert('インポートを中止しました'); ifile.value = ''; return; }
          }
          if (!current()) return cancel();
          let res;
          try { res = Store.importData(obj, merge ? 'merge' : 'replace'); }
          catch (_) { return cancel(); }
          if (!current()) return cancel();
          if (res.ok) {
            // 取り込んだ内容をサーバーへ反映する（行単位同期の送信待ちの箱に入れる）。
            // 旧方式の丸ごと送信は止めているので、この投入が無いとサーバーに届かない。
            let q = null;
            if (window.VFOutbox && window.VFOutbox.enqueueAllLocal) {
              try {
                q = window.VFOutbox.enqueueAllLocal();
                if (current() && window.VFOutbox.flush) window.VFOutbox.flush();
              } catch (e) { /* 反映の準備に失敗してもインポート自体は成功扱い */ }
            }
            alert('この端末にインポートしました。' +
              (q?.deferred ? '\nクラウドと照合して不足分を送信します。設定画面で同期状態を確認してください。'
                : '\nクラウドへの保存は確認されていません。'));
            go('home');
          }
          else { alert('インポート失敗: ' + res.error); }
          ifile.value = '';
        };
        reader.onerror = () => { alert('ファイルの読み込みに失敗しました'); ifile.value = ''; };
        reader.readAsText(file);
      };
    }
  }

  ns.bindSettings = bindSettings;
})();
