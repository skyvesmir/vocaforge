/* アカウント操作と同期の復旧
 * - ログイン
 * - ログアウト（未送信分のクラウド保存に失敗したら中止する）
 */
(function () {
  'use strict';
  const ns = (window.__VFApp = window.__VFApp || {});

  function bindAccount() {
    const sync = window.VFSync;
    const account = { ...window.VFAuth?.current?.() };
    const conflict = sync?.snapshot?.().settingsConflict;
    const recovery = sync?.recoveryStatus?.();
    const bind = (id, run) => {
      const btn = document.getElementById(id);
      if (!btn) return;
      btn.onclick = async () => {
        if (!account?.uid || window.VFAuth.current()?.uid !== account.uid || !btn.isConnected) return;
        btn.disabled = true;
        try {
          const result = await run();
          if (result?.ok === false) alert('同期が完了していません。設定画面で状態を確認してください。');
        } catch {
          alert('処理できませんでした。通信状態と端末の空き容量を確認してください。');
        } finally { btn.disabled = false; }
      };
    };
    bind('sync-backup', () => {
      if (!confirm('所有者が未確認の記録を含む場合があります。ご自身の端末の安全な場所に保存してください。')) return;
      const data = sync.recoveryExport();
      if (!data) throw new Error('missing backup');
      const url = URL.createObjectURL(new Blob([JSON.stringify({ data, conflict }, null, 2)], { type: 'application/json' }));
      const link = document.createElement('a');
      link.href = url;
      link.download = 'vocaforge-recovery.json';
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 30000);
    });
    bind('sync-confirm', () => {
      const n = recovery;
      if (!n.requiresConfirmation || n.quarantineUnreadable) return;
      if (confirm('送信先 ' + (account.email || account.uid) + '\n隔離中の ' + n.quarantined +
        ' 件と端末の記録はすべてこのアカウントのものですか？\nバックアップを保存し、所有者を確認した場合のみ送信してください。')) {
        return sync.confirmRecovery(account.uid, n.token);
      }
    });
    bind('sync-retry', () => window.location.reload());
    for (const choice of ['local', 'cloud']) {
      bind('sync-' + choice, () => {
        if (conflict && confirm(choice === 'local' ? 'クラウドの設定をこの端末の設定に変更しますか？' :
          'この端末の設定をクラウドの設定に置き換えますか？')) {
          return sync.resolveSettingsConflict(choice, conflict.token);
        }
      });
    }
    // ---- ログイン / ログアウト ----
    const loginBtn = document.getElementById('login-btn');
    if (loginBtn && window.VFAuth) loginBtn.onclick = async () => {
      loginBtn.disabled = true;
      const res = await window.VFAuth.login();
      loginBtn.disabled = false;
      if (!res.ok && res.error !== 'auth/popup-closed-by-user' && res.error !== 'auth/cancelled-popup-request') {
        alert('ログインに失敗しました: ' + res.error);
      }
    };
    const logoutBtn = document.getElementById('logout-btn');
    if (logoutBtn && window.VFAuth) logoutBtn.onclick = async () => {
      // 何が起きるかを明示してから確認する
      const okToLogout = confirm(
        'ログアウトすると、この端末に保存されている学習データは削除されます。\n' +
        '送信が完了しているか確認してからログアウトします。\n\n' +
        'ログアウトしますか？');
      if (!okToLogout) return;

      logoutBtn.disabled = true;
      // ログアウト後は Store.reset() でローカルデータが消えるため、
      // 先に未同期分をクラウドへ確実に保存する。
      // 保存に失敗した場合はログアウトを中止する（押し切る選択肢は用意しない）。
      if (window.VFSync && window.VFSync.flushBeforeLogout) {
        const r = await window.VFSync.flushBeforeLogout();
        if (!r.ok || window.VFAuth.current()?.uid !== account?.uid) {
          alert(
            '未送信の学習データがあるためログアウトできません。\n' +
            '同期状態と設定の競合を確認してもう一度お試しください。');
          logoutBtn.disabled = false;
          return;
        }
      }
      await window.VFAuth.logout();
      logoutBtn.disabled = false;
    };
  }

  // 未確認の前アカウントを保持中は学習・設定から隔離し、再認証のみ受け付ける。
  ns.showSyncHold = function () {
    const app = document.getElementById('app');
    const existing = document.getElementById('sync-hold');
    const storageFailure = window.VFSync?.lastError === 'local-owner-storage-failed';
    const held = storageFailure || window.VFSync?.lastError === 'local-data-belongs-to-another-account';
    if (!held) {
      if (existing) {
        existing.remove();
        app.hidden = false;
        app.inert = false;
      }
      return;
    }
    app.hidden = true;
    app.inert = true;
    const panel = existing || document.createElement('section');
    panel.id = 'sync-hold';
    panel.className = 'p-8 max-w-xl mx-auto';
    const notice = document.createElement('p');
    notice.className = 'text-sm mb-3';
    notice.textContent = storageFailure ? '端末の保存領域にアクセスできません。記録を削除せず、空き容量と保存の許可を確認してください。' : 'この端末には別のアカウントの未確認の学習記録があります。記録を保護するため学習を一時停止しました。元のアカウントでログインして同期してください。';
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'vf-btn-secondary text-sm';
    button.textContent = storageFailure ? '再読み込み' : '元のアカウントでログイン';
    button.onclick = async () => {
      if (storageFailure) return window.location.reload();
      button.disabled = true;
      try {
        const res = await window.VFAuth.login();
        if (!res.ok) alert('ログインできませんでした。通信状態を確認してください。');
      } finally { button.disabled = false; }
    };
    panel.replaceChildren(notice, button);
    if (!existing) { app.before(panel); button.focus(); }
  };
  ns.bindAccount = bindAccount;
})();
