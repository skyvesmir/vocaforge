/* Explicit, confirmed imports only. The old app had one unscoped namespace.
 * Keep its keys in place even after success, and never include raw input in exports. */
(function (g) {
  'use strict';
  const logoutKey = 'vocaforge:last_logout_backup';
  function legacy(logout) {
    const raw = {};
    for (const key of VFSchema.legacyKeys) {
      if ((key === logoutKey) !== logout) continue;
      const value = localStorage.getItem(key);
      if (value !== null) raw[key] = value;
    }
    if (!Object.keys(raw).length) throw new Error('このブラウザに対象の旧記録はありません。');
    return raw;
  }

  async function restore(source, file) {
    // Freeze this editor during reads. Compare the source, owner and local
    // operation again after all prompts, before queueing the only transaction.
    const app = document.getElementById('app');
    if (app.inert) return;
    app.inert = true;
    try {
      await VFVault.settled();
      await VFSync.verify();
      await VFSync.prepareRecovery();
      const before = VFVault.snapshot();
      const who = VFAuth.current()?.email || (VF_CONFIG.TESTER ? 'テスター版' : 'このブラウザ');
      let data, extra, raw, mode = 'merge', obj, authorized = before.owner;
      if (source === 'reset') {
        if (!confirm(who + ' の学習進捗・統計・設定をすべてリセットします。同期中のアカウントにも反映されます。続けますか？')) return;
        data = VFVault.empty();
        mode = 'replace';
      } else if (source === 'legacy' || source === 'logout') {
        if (!confirm('旧版の記録には所有者情報がありません。別のタブで旧版を閉じ、未送信分を含め全てが「' + who + '」の自分の記録だと確認できた場合だけ統合してください。')) return;
        raw = legacy(source === 'logout');
        const metadata = {};
        data = VFSchema.readLegacy(raw, before.owner, Store.mergeDailyRecord, metadata);
        if (metadata.logsTruncated && !confirm('この控えにはログの一部しか残っていません。手元の記録に統合しますか？')) return;
        extra = metadata.reviewExtra;
      } else {
        if (source === 'undo') obj = await VFVault.checkpoint();
        else {
          if (!file) return;
          if (file.size > 32 * 1024 * 1024 &&
              !confirm('大きなファイルです。端末の空き容量を確認してください。一括復元には容量上限があります。続けますか？')) return;
          obj = JSON.parse(await file.text());
        }
        const metadata = {};
        const original = obj.type === 'vocaforge-recovery' ? obj.data?.owner : obj.owner;
        if (VFAuth.shared && original && original !== before.owner) {
          const user = VFAuth.current();
          if (user?.uid !== before.owner || !/^google:[0-9]+$/.test(original) || user.legacyOwner !== original)
            throw new TypeError('所有者が一致しません。');
          if (!confirm('同じGoogleアカウントに紐づく旧Astraの記録です。このアカウントに取り込みますか？')) return;
          authorized = original;
        }
        data = obj.type === 'vocaforge-recovery'
          ? await VFSchema.readRecovery(obj, authorized, Store.mergeDailyRecord, metadata)
          : VFSchema.readBackup(obj, authorized);
        extra = metadata.reviewExtra || obj.reviewExtra;
        if (obj.type === 'vocaforge-backup' && obj.version === 1 && !confirm('旧形式には所有者情報がありません。「' + who + '」の自分の記録であることを確認しましたか？')) return;
        if (source === 'undo' || !confirm('「' + who + '」の現在のデータと統合しますか？ キャンセルで置換の確認へ進みます。')) mode = 'replace';
      }
      const importedKeys = Object.keys(data.settings);
      if (mode === 'replace') {
        if (!confirm('現在の記録を置き換えます。同期先も対象です。置換前の記録はこの端末に1世代残ります。実行しますか？')) return;
        if (VFAuth.current() && !(await VFSync.flush()).ok) throw new Error('未送信分を先に同期してください。');
      } else {
        data = VFSchema.merge(before.data, data, Store.mergeDailyRecord, true);
        if (before.extra && (!extra || before.extra.day > extra.day ||
            (before.extra.day === extra.day && before.extra.n > extra.n))) extra = before.extra;
      }
      if (VFAuth.shared && mode !== 'replace' && !confirm('統合結果を新しい復元世代として同期します。他の端末で未送信の変更がある場合は、先にその端末で同期してください。続けますか？')) return;
      data.updatedAt = Date.now();
      if (mode === 'replace' || importedKeys.length) {
        data.settingsAt = data.updatedAt;
        data.settingTimes = { ...data.settingTimes };
        for (const name of importedKeys) data.settingTimes[name] = data.updatedAt;
      }
      if (VFAuth.current() && new Blob([JSON.stringify(data)]).size > (VFAuth.shared ? 8 : 32) * 1024 * 1024 - 2048)
        throw new Error('同期できるサイズを超えています。原本を保管し、同期なしのローカル環境で確認してください。');
      if (VFAuth.shared && (Object.keys(data.cards).some(k=>k.startsWith('wf-')) ||
          Object.keys(data.seen).some(k=>k.startsWith('wf-')) || data.logs.some(l=>l.card_id.startsWith('wf-')))) {
        if (!await window.__VFApp.loadFullWords()) throw new Error('旧単語IDの照合に失敗しました。');
      }
      const current = await VFSync.verify();
      if (authorized !== before.owner && (current?.uid !== before.owner || current.legacyOwner !== authorized))
        throw new TypeError('所有者が一致しません。');
      const now = VFVault.snapshot();
      if (now.op !== before.op || (raw && JSON.stringify(legacy(source === 'logout')) !== JSON.stringify(raw)))
        throw new Error('読み取り中に元の記録が変わりました。もう一度お試しください。');
      if (VFSync.conflict || (now.mode === 'replace' && now.dirty)) throw new Error('前の置換が同期されていません。');
      VFVault.reconcile(now.op, data, now.revision, true, mode, true, extra || null);
      await VFVault.settled();
      if (VFAuth.current() && !(await VFSync.flush()).ok) alert('端末への復元は完了しました。同期は保留中です。');
      location.reload();
    } catch (e) {
      alert('復元を中止しました。原本はそのままです。' +
        (e instanceof TypeError || e instanceof SyntaxError ? '形式・所有者・記録の矛盾を確認してください。' : e.message));
    } finally { app.inert = false; }
  }
  function bind() {
    const file = document.getElementById('import-file');
    if (!file) return;
    document.getElementById('import-btn').onclick = () => file.click();
    file.onchange = () => {
      const selected = file.files[0];
      file.value = '';
      if (selected) restore('file', selected);
    };
    document.getElementById('reset-btn').onclick = () => restore('reset');
    for (const b of document.querySelectorAll('[data-recovery]')) b.onclick = () => restore(b.dataset.recovery);
    document.getElementById('export-btn').onclick = async () => {
      try {
        const localCopy = !navigator.onLine && VFAuth.offline && VFAuth.trustedDevice;
        if (!localCopy) await VFSync.verify();
        else if (!confirm('個人端末で許可したアカウントの未送信分を含め、学習記録を端末に書き出しますか？')) return;
        await VFVault.settled();
        const backup = VFVault.backup();
        if (localCopy && (!VFAuth.trustedDevice || backup.owner !== VFAuth.current()?.uid)) throw new Error();
        const url = URL.createObjectURL(new Blob([JSON.stringify(backup)], {type: 'application/json'}));
        const link = document.createElement('a');
        link.href = url;
        link.download = 'vocaforge-' + backup.exportedAt.slice(0,10) + '.json';
        link.click();
        setTimeout(() => URL.revokeObjectURL(url), 5000);
      } catch { alert('所有者と保存状態を確認できないため、書き出しませんでした。'); }
    };
  }
  g.VFRecovery = { bind };
})(window);
