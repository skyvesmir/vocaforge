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

  function importError(error) {
    if (error instanceof SyntaxError) return 'JSONを読み取れません。書き出した原本を選んでください。';
    if (!(error instanceof TypeError)) return error.message;
    const areas = {
      'backup owner': '所有者が一致しません。書き出したアカウントで確認してください。',
      'backup version': 'このバックアップのバージョンには対応していません。',
      settings: '設定に未対応の項目または値があります。',
      'question formats': '出題形式の設定を確認できません。',
      'review log': '学習履歴に未対応の項目または値があります。',
      'ambiguous legacy review logs': '同じ時刻の復習履歴を安全に統合できません。',
      card: 'カードの学習状態または復習予定を確認できません。',
      'daily record': '日次統計に未対応の項目または値があります。'
    };
    const label = error.message.replace(/^Invalid VocaForge /, '');
    return Object.hasOwn(areas, label) ? areas[label] : '形式・所有者・記録の矛盾を確認してください。';
  }

  function legacyNotice(metadata) {
    return metadata.retired ? '廃止済みの設定（' + metadata.retired.join('、') +
      '）は適用しません。原本に残ります。' : '';
  }

  async function restore(source, file, opener) {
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
        if (!await g.__VFApp.dialog(who + ' の学習進捗・統計・設定をすべてリセットします。同期中のアカウントにも反映されます。続けますか？',
          { title: '学習記録のリセット', action: '次へ', danger: true })) return;
        data = VFVault.empty();
        mode = 'replace';
      } else if (source === 'legacy' || source === 'logout') {
        if (!await g.__VFApp.dialog('旧版の記録には所有者情報がありません。別のタブで旧版を閉じ、未送信分を含め全てが「' + who + '」の自分の記録だと確認できた場合だけ統合してください。',
          { title: '旧版の記録を統合', action: '自分の記録です' })) return;
        raw = legacy(source === 'logout');
        const metadata = {};
        data = VFSchema.readLegacy(raw, before.owner, Store.mergeDailyRecord, metadata);
        if (metadata.retired && !await g.__VFApp.dialog(legacyNotice(metadata) + '統合を続けますか？',
          { title: '旧版の設定', action: '続ける' })) return;
        if (metadata.logsTruncated && !await g.__VFApp.dialog('この控えにはログの一部しか残っていません。手元の記録に統合しますか？',
          { title: '一部のログを統合', action: '統合する' })) return;
        extra = metadata.reviewExtra;
      } else {
        if (source === 'undo') obj = await VFVault.checkpoint();
        else {
          if (!file) return;
          if (file.size > 32 * 1024 * 1024 &&
              !await g.__VFApp.dialog('大きなファイルです。端末の空き容量を確認してください。一括復元には容量上限があります。続けますか？',
                { title: 'ファイルの容量', action: '続ける' })) return;
          obj = JSON.parse(await file.text());
        }
        const metadata = {};
        if (!obj || typeof obj !== 'object') throw new TypeError('backup');
        const original = obj.type === 'vocaforge-recovery' ? obj.data?.owner : obj.owner;
        if (VFAuth.shared && original && original !== before.owner) {
          const user = VFAuth.current();
          if (user?.uid !== before.owner || !/^google:[0-9]+$/.test(original) || user.legacyOwner !== original)
            throw new TypeError('Invalid VocaForge backup owner');
          if (!await g.__VFApp.dialog('同じGoogleアカウントに紐づく旧Astraの記録です。このアカウントに取り込みますか？',
            { title: '旧Astraの記録', action: '取り込む' })) return;
          authorized = original;
        }
        data = obj.type === 'vocaforge-recovery'
          ? await VFSchema.readRecovery(obj, authorized, Store.mergeDailyRecord, metadata)
          : VFSchema.readBackup(obj, authorized, metadata);
        extra = metadata.reviewExtra;
        if (obj.type === 'vocaforge-backup' && obj.version === 1) {
          const summary = '旧形式 v1　カード ' + Object.keys(data.cards).length + '枚、履歴 ' +
            data.logs.length + '件、日次統計 ' + Object.keys(data.daily).length + '日。';
          if (!await g.__VFApp.dialog(summary + '\n' + legacyNotice(metadata) +
              '旧形式には所有者情報がありません。「' + who + '」の自分の記録であることを確認しましたか？',
                { title: '旧形式の記録', action: '自分の記録です' })) return;
        }
        if (source === 'undo') mode = 'replace';
        else {
          const choice = await g.__VFApp.dialog('「' + who + '」の現在のデータと統合しますか？ 置き換える場合は次の画面で確認します。',
            { title: '取り込み方法', action: '統合する', alternative: '置換の確認へ' });
          if (!choice) return;
          if (choice === 'alternative') mode = 'replace';
        }
      }
      // Match aliases before comparing histories. Reimporting the same wf-N
      // log must not create a second w-N row after the merge.
      // Protocol 1's authenticated archive requires exact, append-only log
      // IDs. Cloud restores and local-only profiles can reconcile both sides.
      let local = before.data;
      const oldId = id => id.startsWith('wf-');
      const needsWords = d => Object.keys(d.cards).some(oldId) ||
        Object.keys(d.seen).some(oldId) || d.logs.some(log => oldId(log.card_id));
      if ((VFAuth.shared || !VFAuth.current()) &&
          (needsWords(data) || (mode === 'merge' && needsWords(local)))) {
        // A cancelled import must never run the startup migration on live rows.
        if (!await window.__VFApp.loadFullWords({ migrate: false }))
          throw new Error('旧単語IDの照合に失敗しました。');
        data = Store.canonicalCloudBackup(data);
        if (mode === 'merge') local = Store.canonicalCloudBackup(local);
      }
      const importedKeys = Object.keys(data.settings);
      if (mode === 'replace') {
        if (!await g.__VFApp.dialog('現在の記録を置き換えます。同期先も対象です。置換前の記録はこの端末に1世代残ります。実行しますか？',
          { title: '現在の記録を置換', action: '置き換える', danger: true })) return;
        if (VFAuth.current() && !(await VFSync.flush()).ok) throw new Error('未送信分を先に同期してください。');
      } else {
        data = VFSchema.merge(local, data, Store.mergeDailyRecord, true);
        if (before.extra && (!extra || before.extra.day > extra.day ||
            (before.extra.day === extra.day && before.extra.n > extra.n))) extra = before.extra;
      }
      if (VFAuth.shared && mode !== 'replace' && !await g.__VFApp.dialog('統合結果を新しい復元世代として同期します。他の端末で未送信の変更がある場合は、先にその端末で同期してください。続けますか？',
        { title: '統合結果を同期', action: '同期する' })) return;
      data.updatedAt = Date.now();
      if (mode === 'replace' || importedKeys.length) {
        data.settingsAt = data.updatedAt;
        data.settingTimes = { ...data.settingTimes };
        for (const name of importedKeys) data.settingTimes[name] = data.updatedAt;
      }
      if (VFAuth.current() && new Blob([JSON.stringify(data)]).size > (VFAuth.shared ? 8 : 32) * 1024 * 1024 - 2048)
        throw new Error('同期できるサイズを超えています。原本を保管し、同期なしのローカル環境で確認してください。');
      const current = await VFSync.verify();
      if (authorized !== before.owner && (current?.uid !== before.owner || current.legacyOwner !== authorized))
        throw new TypeError('Invalid VocaForge backup owner');
      const now = VFVault.snapshot();
      if (now.owner !== before.owner || now.op !== before.op || (raw && JSON.stringify(legacy(source === 'logout')) !== JSON.stringify(raw)))
        throw new Error('読み取り中に元の記録が変わりました。もう一度お試しください。');
      if (VFSync.conflict || (now.mode === 'replace' && now.dirty)) throw new Error('前の置換が同期されていません。');
      VFVault.reconcile(now.op, data, now.revision, true, mode, true, extra || null);
      await VFVault.settled();
      if (VFAuth.current() && !(await VFSync.flush()).ok) await g.__VFApp.dialog('端末への復元は完了しました。同期は保留中です。');
      location.reload();
    } catch (e) {
      await g.__VFApp.dialog('復元を中止しました。原本はそのままです。' +
        importError(e));
    } finally {
      app.inert = false;
      if (opener?.isConnected) opener.focus({ preventScroll: true });
    }
  }
  function bind() {
    const file = document.getElementById('import-file');
    if (!file) return;
    document.getElementById('import-btn').onclick = () => file.click();
    file.onchange = () => {
      const selected = file.files[0];
      file.value = '';
      if (selected) restore('file', selected, document.getElementById('import-btn'));
    };
    document.getElementById('reset-btn').onclick = e => restore('reset', null, e.currentTarget);
    for (const b of document.querySelectorAll('[data-recovery]')) b.onclick = () => restore(b.dataset.recovery, null, b);
    document.getElementById('export-btn').onclick = async () => {
      try {
        const localCopy = !navigator.onLine && VFAuth.offline && VFAuth.trustedDevice;
        if (!localCopy) await VFSync.verify();
        else if (!await g.__VFApp.dialog('個人端末で許可したアカウントの未送信分を含め、学習記録を端末に書き出しますか？',
          { title: 'オフラインの記録', action: '書き出す' })) return;
        await VFVault.settled();
        const backup = VFVault.backup();
        if (localCopy && (!VFAuth.trustedDevice || backup.owner !== VFAuth.current()?.uid)) throw new Error();
        const url = URL.createObjectURL(new Blob([JSON.stringify(backup)], {type: 'application/json'}));
        const link = document.createElement('a');
        link.href = url;
        link.download = 'vocaforge-' + backup.exportedAt.slice(0,10) + '.json';
        link.click();
        setTimeout(() => URL.revokeObjectURL(url), 5000);
      } catch { await g.__VFApp.dialog('所有者と保存状態を確認できないため、書き出しませんでした。'); }
    };
  }
  g.VFRecovery = { bind };
})(window);
