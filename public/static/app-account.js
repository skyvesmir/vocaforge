(function () {
  'use strict';
  window.__VFApp.bindAccount = function () {
    const offline = document.getElementById('offline-device');
    if (offline) offline.onchange = async () => {
      offline.disabled = true;
      try { await VFAuth.trustDevice(offline.checked); }
      catch { await window.VFDialogs.alert('端末の登録にはオンラインでの本人確認が必要です。'); }
      finally { offline.checked = VFAuth.trustedDevice; offline.disabled = false; offline.dispatchEvent(new Event('vf-settled')); }
    };
    const resolve = document.getElementById('resolve-btn');
    if (resolve) resolve.onclick = async () => {
      const owner = VFAuth.current()?.uid;
      if (!await window.VFDialogs.confirm('未送信の記録を含む現状を端末に1世代退避して同期先に切り替えます。以前の控えは上書きされます。続けますか？', '切り替える', '同期先の確認')) return;
      if (!resolve.isConnected || VFAuth.current()?.uid !== owner) return;
      try { await VFSync.useServer(); }
      catch { await window.VFDialogs.alert('同期先を確認できませんでした。再読み込みしてください。'); }
    };
    document.querySelectorAll('#login-btn,[data-fixture],#logout-btn,#sync-btn').forEach(button => {
      button.onclick = async () => {
        if (button.id === 'logout-btn') {
          const owner = VFAuth.current()?.uid;
          if (!await window.VFDialogs.confirm('未送信分を同期してログアウトします。端末の記録は本人用の領域に残ります。続けますか？', 'ログアウト', 'ログアウトの確認')) return;
          if (!button.isConnected || VFAuth.current()?.uid !== owner) return;
        }
        button.disabled = true;
        try {
          if (button.id === 'logout-btn') await VFAuth.logout();
          else if (button.id === 'sync-btn') {
            if ((await VFSync.flush()).ok) location.reload();
            else await window.VFDialogs.alert('端末に保留中です。別の端末からの更新がある場合は再読み込みしてください。');
          } else await VFAuth.login(button.dataset.fixture);
        } catch {
          await window.VFDialogs.alert('通信を完了できませんでした。端末の学習記録は削除していません。');
        } finally { button.disabled = false; }
      };
    });
  };
})();
