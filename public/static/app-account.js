(function () {
  'use strict';
  const { dialog } = window.__VFApp;
  window.__VFApp.bindAccount = function () {
    const offline = document.getElementById('offline-device');
    if (offline) offline.onchange = async () => {
      offline.disabled = true;
      try { await VFAuth.trustDevice(offline.checked); }
      catch { await dialog('端末の登録にはオンラインでの本人確認が必要です。'); }
      finally { offline.checked = VFAuth.trustedDevice; offline.disabled = false; }
    };
    const resolve = document.getElementById('resolve-btn');
    if (resolve) resolve.onclick = async () => {
      if (!await dialog('未送信の記録を含む現状を端末に1世代退避して同期先に切り替えます。以前の控えは上書きされます。続けますか？',
        { title: '同期先の記録を使う', action: '切り替える', danger: true }) || !resolve.isConnected) return;
      resolve.disabled = true;
      try { await VFSync.useServer(); }
      catch { await dialog('同期先を確認できませんでした。再読み込みしてください。'); }
      finally { resolve.disabled = false; }
    };
    document.querySelectorAll('#login-btn,[data-fixture],#logout-btn,#sync-btn').forEach(button => {
      button.onclick = async () => {
        if (button.id === 'logout-btn' && (!await dialog('未送信分を同期してログアウトします。端末の記録は本人用の領域に残ります。続けますか？',
          { title: 'ログアウト', action: 'ログアウト' }) || !button.isConnected)) return;
        button.disabled = true;
        try {
          if (button.id === 'logout-btn') await VFAuth.logout();
          else if (button.id === 'sync-btn') {
            if ((await VFSync.flush()).ok) location.reload();
            else await dialog('端末に保留中です。別の端末からの更新がある場合は再読み込みしてください。');
          } else await VFAuth.login(button.dataset.fixture);
        } catch {
          await dialog('通信を完了できませんでした。端末の学習記録は削除していません。');
        } finally { button.disabled = false; }
      };
    });
  };
})();
