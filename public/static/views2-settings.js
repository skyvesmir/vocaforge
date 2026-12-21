/* 設定ビュー — Forge UI 刷新版（3カテゴリ階層化・現在値要約・44px保証） */
(function () {
  'use strict';
  const VF = window.VF;
  const esc = window.__esc;

  function syncStatusHtml() {
    const sync = window.VFSync;
    if (!sync) return '';
    let icon, text, cls;
    switch (sync.status) {
      case 'offline':
        icon = 'fa-cloud'; text = 'オフライン学習中です。接続後に同じアカウントで同期します。'; cls = 'text-slate-300'; break;
      case 'syncing':
        icon = 'fa-cloud-arrow-up fa-fade'; text = 'クラウドと同期中…'; cls = 'text-sky-300'; break;
      case 'saved':
        icon = 'fa-cloud-check'; cls = 'text-emerald-300';
        text = 'クラウドに保存済み' + (sync.lastSavedAt ? '（' + new Date(sync.lastSavedAt).toLocaleTimeString('ja-JP', { hour: '2-digit', minute: '2-digit' }) + '）' : '');
        break;
      case 'error':
        icon = 'fa-cloud-exclamation'; text = '同期エラー: ' + (sync.lastError || '不明'); cls = 'text-rose-300'; break;
      default:
        icon = 'fa-cloud'; text = 'クラウド同期は自動で行われます'; cls = 'text-slate-400';
    }
    return '<div class="flex items-center gap-2 text-xs ' + cls + ' bg-slate-800/60 rounded-xl px-3 py-2.5 mb-3">' +
      '<i class="fas ' + icon + '" aria-hidden="true"></i><span>' + esc(text) + '</span></div>';
  }

  window.vfSyncStatus = syncStatusHtml;
  const SEC_KEY = 'vocaforge:settingsOpen';
  function secState() {
    try { return JSON.parse(window.__vfPrefs.getItem(SEC_KEY)) || {}; } catch (e) { return {}; }
  }
  window.__setSettingsOpen = function (id, open) {
    const st = secState(); st[id] = !!open;
    try { window.__vfPrefs.setItem(SEC_KEY, JSON.stringify(st)); } catch (e) {}
  };

  window.renderSettings = function () {
    const s = Store.getSettings();
    const volumeWarning = VFVault.nearLimit()
      ? '<p role="status" class="text-sm mb-3">学習記録が24 MiBを超えました。一括復元には容量上限があります。定期的にバックアップを保存してください。</p>' : '';
    const openMap = secState();

    const sec = (id, title, meta, body, defOpen) => !body ? '' :
      '<details class="set-sec bg-slate-900 border border-slate-800" data-sec="' + id + '"' + ((id in openMap ? openMap[id] : defOpen) ? ' open' : '') + '>' +
        '<summary class="set-sec-sum">' +
          '<span class="font-bold text-sm">' + title + '</span>' +
          '<span class="flex items-center gap-2">' +
            (meta ? '<span class="text-xs font-medium text-slate-400 vf-num">' + esc(meta) + '</span>' : '') +
            '<i class="fas fa-chevron-down set-sec-chev" aria-hidden="true"></i>' +
          '</span>' +
        '</summary>' +
        '<div class="px-4 pb-4 pt-1 border-t border-slate-800">' + body + '</div>' +
      '</details>';

    const toggle = (id, label, checked, desc) =>
      '<label class="flex items-center justify-between gap-3 py-3 cursor-pointer min-h-[48px]">' +
        '<span class="min-w-0 flex-1"><span class="text-sm font-medium block">' + label + '</span>' +
        (desc ? '<span class="block text-xs text-slate-400 mt-0.5 leading-relaxed">' + desc + '</span>' : '') + '</span>' +
        '<input type="checkbox" data-set="' + id + '" ' + (checked ? 'checked' : '') + ' class="w-11 h-6 appearance-none rounded-full bg-slate-700 relative transition cursor-pointer toggle">' +
      '</label>';

    // ---- アカウント ----
    const auth = window.VFAuth;
    const user = auth && auth.current ? auth.current() : null;
    let accountHtml;
    if (user) {
      const avatar = user.photo
        ? '<img src="' + esc(user.photo) + '" alt="" class="w-11 h-11 rounded-full" referrerpolicy="no-referrer">'
        : '<div class="w-11 h-11 rounded-full vf-badge-ember flex items-center justify-center"><i class="fas fa-user" aria-hidden="true"></i></div>';
      accountHtml =
        '<div class="pt-2">' +
          '<div class="flex items-center gap-3 mb-3">' + avatar +
            '<div class="min-w-0"><div class="text-sm font-bold truncate">' + esc(user.name || 'ユーザー') + '</div>' +
            '<div class="text-xs text-slate-400 truncate">' + esc(user.email || '') + '</div></div>' +
            '<i class="fas fa-circle-check text-emerald-400 ml-auto" aria-hidden="true"></i>' +
          '</div>' +
          '<div id="sync-status">' + syncStatusHtml() + '</div>' +
          (auth.shared ? '<label class="flex items-center gap-3 py-3 text-sm"><input id="offline-device" type="checkbox" ' +
            (auth.trustedDevice ? 'checked' : '') + '>この個人端末でオフライン起動を許可</label>' +
            '<p class="text-xs text-slate-400 mb-3">端末を使える人が学習記録を開けます。共有端末では許可しないでください。ログアウトすると解除されます。</p>' : '') +
          (VFSync.conflict ? '<p class="text-sm mb-2">別の端末と競合しています。未送信分のバックアップを保存してください。</p>' +
            '<button id="resolve-btn" type="button" class="vf-btn-secondary w-full text-sm mb-2">端末の控えを残して同期先の記録を使う</button>' : '') +
          '<button id="sync-btn"  type="button" class="vf-btn-secondary w-full text-sm mb-2">同期して再読み込み</button>' +
          '<button type="button" id="logout-btn" class="vf-btn-secondary w-full text-sm">' +
            '<i class="fas fa-right-from-bracket" aria-hidden="true"></i><span>ログアウト</span></button>' +
        '</div>';
    } else if ((window.VF_CONFIG && window.VF_CONFIG.TESTER) || (auth && auth.cloudAvailable === false)) {
      accountHtml =
        '<div class="pt-2">' +
          '<div class="text-sm font-bold mb-1"><i class="fas fa-flask mr-2 vf-ember" aria-hidden="true"></i>' +
          ((window.VF_CONFIG && window.VF_CONFIG.TESTER) ? 'テスター版' : 'ローカル保存モード') + '</div>' +
          '<p class="text-xs text-slate-400 leading-relaxed">ログインとクラウド同期はありません。学習データはこの端末のブラウザに保存されます。</p>' +
        '</div>';
    } else if (auth?.fixture) {
      accountHtml = '<div class="pt-2"><p class="text-sm mb-2">ローカル試験専用アカウント</p>' +
        ['alice', 'bob'].map(uid => '<button data-fixture="' + uid + '" class="vf-btn-secondary w-full mb-2">' + uid + '</button>').join('') + '</div>';
    } else {
      accountHtml =
        '<div class="pt-2">' +
          '<p class="text-xs text-slate-400 mb-3 leading-relaxed">Googleアカウントでログインすると、複数端末で進捗を同期できます。</p>' +
          '<button type="button" id="login-btn" class="vf-btn-secondary w-full text-sm">' +
            '<i class="fab fa-google text-sky-300" aria-hidden="true"></i><span>Googleでログイン</span></button>' +
        '</div>';
    }

    // ---- 外観テーマ ----
    const themeMode = (window.__themeMode && window.__themeMode()) || 'auto';
    const themeLabels = { light: 'ライト', auto: '自動', dark: 'ダーク' };
    const themeBtn = (mode, icon, label) =>
      '<button type="button" data-theme="' + mode + '" aria-pressed="' + (themeMode === mode ? 'true' : 'false') + '" class="flex-1 min-h-[52px] flex flex-col items-center justify-center gap-1 py-2.5 rounded-xl border transition ' +
      (themeMode === mode
        ? 'vf-badge-ember font-bold'
        : 'bg-slate-800 border-transparent text-slate-300') + '">' +
      '<i class="fas ' + icon + ' text-base" aria-hidden="true"></i><span class="text-xs">' + label + '</span></button>';
    const themeHtml =
      '<div class="pt-2 pb-3 border-b border-slate-800">' +
        '<div class="text-xs text-slate-400 mb-2">カラーテーマ</div>' +
        '<div class="flex gap-2">' +
          themeBtn('light', 'fa-sun', 'ライト') +
          themeBtn('auto', 'fa-circle-half-stroke', '自動') +
          themeBtn('dark', 'fa-moon', 'ダーク') +
        '</div>' +
      '</div>';

    // ---- 魔女文字 ----
    const runes = (window.__runesState && window.__runesState()) || { on: false, variant: 'archaic' };
    const RUNE_OPTIONS = [
      ['archaic', '古代文字（大文字で表示）'],
      ['modern', '現代文字（小文字で表示）'],
      ['musical', '音楽文字（J・Q・W・Xはラテン文字）'],
      ['latin', 'ラテン文字']
    ];
    // Keep value/change as the display preference boundary. The popup is owned
    // by the combobox, outside the clipping and stacking context of the panel.
    const choice = (id, options, value, attrs) =>
      '<button type="button" role="combobox" aria-haspopup="listbox" aria-expanded="false" ' +
      'aria-controls="' + id + '-options" id="' + id + '" class="vf-choice" value="' + value + '" ' + attrs + '>' +
      '<span>' + (options.find(([key]) => key === value) || options[0])[1] + '</span></button>' +
      '<div hidden class="vf-options" role="listbox" id="' + id + '-options" aria-labelledby="' + id + '-label">' +
      options.map(([key, text]) => '<div role="option" id="' + id + '-' + key + '" data-value="' + key + '"' +
        ' aria-selected="' + (value === key) + '">' + text + '</div>').join('') + '</div>';
    const glassQualityHtml =
      '<div class="vf-quality border-b border-slate-800">' +
        '<label id="vf-glass-quality-label" for="vf-glass-quality" class="text-sm font-medium">ガラス効果</label>' +
        choice('vf-glass-quality', [['auto', '自動'], ['full', '立体'], ['light', '軽量']], 'auto',
          'aria-describedby="vf-glass-help"') +
        '<p id="vf-glass-help" class="text-xs text-slate-400 leading-relaxed">自動では端末に合わせて描画します。動作が重いときは軽量を選んでください。</p>' +
      '</div>';
    const runesHtml =
      '<div class="border-b border-slate-800">' +
        '<label class="flex items-center justify-between gap-3 py-3 cursor-pointer min-h-[48px]">' +
          '<span class="min-w-0 flex-1"><span class="text-sm font-medium block">魔女文字</span>' +
          '<span class="block text-xs text-slate-400 mt-0.5 leading-relaxed">英字を魔女文字で表示します（見た目のみ・出題や採点は不変）</span></span>' +
          '<input type="checkbox" data-runes-toggle ' + (runes.on ? 'checked' : '') + ' class="w-11 h-6 appearance-none rounded-full bg-slate-700 relative transition cursor-pointer toggle"></label>' +
        '<div data-runes-options class="pb-3"' + (runes.on ? '' : ' hidden') + '><label class="block text-xs text-slate-400 mb-1.5" id="runes-variant-label" for="runes-variant">魔女文字の種類</label>' +
          choice('runes-variant', RUNE_OPTIONS, runes.variant, 'data-runes-variant') + '</div>' +
      '</div>';

    // ---- ヒント ----
    const karoOn = window.VFKaro ? window.VFKaro.enabled() : true;
    const karoHtml = window.VFKaro
      ? '<div>' +
          '<label class="flex items-center justify-between gap-3 py-3 cursor-pointer min-h-[48px]">' +
            '<span class="min-w-0 flex-1"><span class="text-sm font-medium block">案内役のヒント</span>' +
            '<span class="block text-xs text-slate-400 mt-0.5 leading-relaxed">画面右下のアイコンから使い方を確認できます（初回のみ自動表示）</span></span>' +
            '<input type="checkbox" data-karo-toggle ' + (karoOn ? 'checked' : '') + ' class="w-11 h-6 appearance-none rounded-full bg-slate-700 relative transition cursor-pointer toggle"></label>' +
        '</div>'
      : '';

    // ---- 画面キーボード寸法 ----
    let kbHtml = '';
    if (s.onScreenKeyboard !== false && window.__kbPrefs) {
      const kp = window.__kbPrefs();
      const kbRange = (key, label, min, max, step, unit) =>
        '<div class="py-3"><div class="flex justify-between text-sm font-medium mb-2"><span>' + label + '</span><span class="vf-ember font-bold vf-num" id="kb-val-' + key + '">' + kp[key] + unit + '</span></div>' +
        '<input type="range" aria-label="' + label + '" min="' + min + '" max="' + max + '" step="' + step + '" value="' + kp[key] + '" data-kb="' + key + '" class="w-full"></div>';
      const kbToggle = (key, label, desc) =>
        '<label class="flex items-center justify-between gap-3 py-3 cursor-pointer min-h-[48px]"><span class="min-w-0 flex-1"><span class="text-sm font-medium block">' + label + '</span>' +
        '<span class="block text-xs text-slate-400 mt-0.5 leading-relaxed">' + desc + '</span></span>' +
        '<input type="checkbox" data-kb-toggle="' + key + '" ' + (kp[key] ? 'checked' : '') + ' class="w-11 h-6 appearance-none rounded-full bg-slate-700 relative transition cursor-pointer toggle"></label>';
      const alignBtn = (v, label) =>
        '<button type="button" data-kb-align="' + v + '" aria-pressed="' + (kp.align === v) + '" class="vf-seg-btn py-2 rounded-xl border text-xs font-bold transition ' +
        (kp.align === v ? 'vf-badge-ember' : 'bg-slate-800 border-transparent text-slate-300') + '">' + label + '</button>';
      kbHtml =
        '<div class="divide-y divide-slate-800">' +
          '<div class="py-2.5"><p class="text-xs text-slate-400 leading-relaxed">親指で試し打ちしながら寸法を合わせられます（この端末のみ保存）。</p></div>' +
          '<div class="kb-sticky py-3"><div class="text-xs text-slate-400 mb-2">試し打ちプレビュー</div>' +
            '<div id="kb-preview" class="kb-preview">' + (window.__kbPreviewHtml ? window.__kbPreviewHtml() : '') + '</div></div>' +
          kbRange('h', 'キーの高さ', 36, 64, 2, 'px') +
          kbRange('gap', 'キーの間隔', 2, 10, 1, 'px') +
          kbToggle('edge', '左右の端のキーを大きくする', 'Q・A・P・Lなど端のキーを約2割広げます') +
          kbToggle('hit', 'キーの間もタップ判定に含める', '隙間を押しても近いキーとして入力します') +
          kbRange('lift', '下端からの高さ', 0, 120, 4, 'px') +
          kbRange('width', 'キーボードの幅', 70, 100, 5, '%') +
          '<div class="py-3"><div class="text-sm font-medium mb-2">幅を狭くしたときの寄せ方</div>' +
            '<div class="flex gap-2">' + alignBtn('left', '左') + alignBtn('center', '中央') + alignBtn('right', '右') + '</div></div>' +
          '<div class="pt-3"><button type="button" data-kb-reset class="vf-btn-secondary w-full text-xs">初期値に戻す</button></div>' +
        '</div>';
    }

    const dsWord = s.wordDataset || 'target1900';
    const dsWordLabel = dsWord === 'full' ? '6560語' : dsWord === 'leap' ? 'Leap' : '1900語';
    const dsPhrase = s.phraseDataset || 'target1000';
    const dsPhraseLabel = dsPhrase === 'full' ? '2606熟語' : '1000熟語';

    return '<div class="vf-page vf-page-wide">' +
      '<header class="mb-4">' +
        '<h1 class="text-2xl font-bold">設定</h1>' +
        '<p class="text-xs text-slate-400 mt-0.5">学習ペース・表示・データの管理</p>' +
      '</header>' +

      '<main class="vf-workbench">' +
        '<div>' +
          '<h2 class="vf-set-group-title mt-1">学習ペースと出題設計</h2>' +

          sec('load', '学習量・1日の上限', Math.round(s.requestRetention * 100) + '% ・ 新規' + s.newPerDay,
            '<div class="divide-y divide-slate-800">' +
              '<div class="py-3"><div class="flex justify-between text-sm font-medium mb-2"><span>目標保持率</span><span class="vf-ember font-bold vf-num" id="rr-val">' + Math.round(s.requestRetention * 100) + '%</span></div>' +
                '<input type="range" aria-label="目標保持率" min="80" max="97" value="' + Math.round(s.requestRetention * 100) + '" data-set="requestRetention" class="w-full">' +
                '<div class="text-xs text-slate-400 mt-1">高いほど復習頻度が上がり記憶が確実になります（推奨90%）。</div></div>' +
              '<div class="py-3"><div class="flex justify-between text-sm font-medium mb-2"><span>1日の新規カード上限</span><span class="vf-ember font-bold vf-num" id="np-val">' + esc(s.newPerDay) + '</span></div>' +
                '<input type="range" aria-label="1日の新規カード上限" min="5" max="80" step="5" value="' + esc(s.newPerDay) + '" data-set="newPerDay" class="w-full">' +
                '<div class="text-xs text-slate-400 mt-1">燃え尽きを防ぎ、毎日続けられるペースに保ちます。</div></div>' +
              toggle('reviewCapEnabled', '1日の復習上限を使う', s.reviewCapEnabled !== false,
                'OFFにすると期限カードをすべて出題します（長期休止後は大量に出ます）') +
              '<div data-review-limit class="py-3"' + (s.reviewCapEnabled !== false ? '' : ' hidden') + '><div class="flex justify-between text-sm font-medium mb-2"><span>1日の復習上限</span><span class="vf-ember font-bold vf-num" id="rp-val">' + esc(s.reviewPerDay || 200) + '</span></div>' +
                  '<input type="range" aria-label="1日の復習上限" min="50" max="500" step="10" value="' + esc(s.reviewPerDay || 200) + '" data-set="reviewPerDay" class="w-full">' +
                  '<div class="text-xs text-slate-400 mt-1">上限を超えた期限カードは明日以降に繰り越されます。</div></div>' +
              '<div class="py-3"><div class="flex justify-between text-sm font-medium mb-2"><span>セクション学習の新規カード数</span><span class="vf-ember font-bold vf-num" id="snl-val">' + esc(s.sectionNewLimit || 50) + '</span></div>' +
                '<input type="range" aria-label="セクション学習の新規カード数" min="10" max="100" step="5" value="' + esc(s.sectionNewLimit || 50) + '" data-set="sectionNewLimit" class="w-full">' +
                '<div class="text-xs text-slate-400 mt-1">セクション指定時の1回あたりの新規上限です。</div></div>' +
            '</div>', false) +

          sec('formats', '出題形式', '',
            '<div class="divide-y divide-slate-800">' +
              toggle('fmt-mc-ej', '選択：英 → 日', s.formats['mc-ej'], '英語を見て意味を選ぶ（新規カード用）') +
              toggle('fmt-mc-je', '選択：日 → 英', s.formats['mc-je'], '日本語を見て英語を選ぶ（新規カード用）') +
              toggle('fmt-cloze', '記入：例文穴埋め', s.formats['cloze'] !== false, '例文の空欄に入る語をタイプ（復習カードの一部）') +
              '<div class="py-3"><p class="text-xs text-slate-400 leading-relaxed">未学習カードは選択式、復習カードは記入式で出題され能動的想起を促します。</p></div>' +
            '</div>', false) +

          sec('behavior', '学習動作', '',
            '<div class="divide-y divide-slate-800">' +
              toggle('interleave', 'インターリービング', s.interleave, 'カテゴリを混ぜて出題し識別力を高めます') +
              toggle('onScreenKeyboard', '画面キーボードで入力', s.onScreenKeyboard !== false,
                'タッチ端末でアプリ内キーボードを使い、画面の上下揺れを防ぎます') +
              toggle('studyTimeAskOnReturn', '離れて戻ったとき「再開」を確認する', s.studyTimeAskOnReturn === true,
                '20秒以上離れて戻った際に勉強時間の扱いを選べます') +
            '</div>', false) +

          sec('words-db', '単語データベース', dsWordLabel, (function () {
            const opt = (mode, title, desc, count) =>
              '<button type="button" data-dataset="' + mode + '" aria-pressed="' + (dsWord === mode) + '" class="w-full min-h-[56px] flex items-center gap-3 p-3 rounded-xl border text-left transition ' +
              (dsWord === mode ? 'vf-badge-ember' : 'bg-slate-800 border-transparent') + '">' +
                '<i class="fas ' + (dsWord === mode ? 'fa-circle-check vf-ember' : 'fa-circle text-slate-500') + '" aria-hidden="true"></i>' +
                '<span class="flex-1 min-w-0"><span class="text-sm font-bold block text-slate-100">' + title + '</span>' +
                '<span class="text-xs text-slate-400 block">' + desc + '</span></span>' +
                '<span class="text-xs font-bold text-slate-300 vf-num shrink-0">' + count + '</span>' +
              '</button>';
            return '<div class="pt-2 space-y-2">' +
              opt('target1900', 'ターゲット1900', '書籍順・全19セクション（発音・品詞・例文つき）', '1900語') +
              opt('full', '全部バージョン', '意味カテゴリ別・全53セクション', '6560語') +
              opt('leap', 'Leap', 'Leap収録順・全23セクション', '2297語') +
              '<p class="text-xs text-slate-400 leading-relaxed pt-1">同じ単語の学習進捗はすべてのバージョンで共有されます。</p>' +
            '</div>';
          })(), false) +

          sec('phrases-db', '熟語データベース', dsPhraseLabel, (function () {
            const opt = (mode, title, desc, count) =>
              '<button type="button" data-phrase-dataset="' + mode + '" aria-pressed="' + (dsPhrase === mode) + '" class="w-full min-h-[56px] flex items-center gap-3 p-3 rounded-xl border text-left transition ' +
              (dsPhrase === mode ? 'vf-badge-ember' : 'bg-slate-800 border-transparent') + '">' +
                '<i class="fas ' + (dsPhrase === mode ? 'fa-circle-check vf-ember' : 'fa-circle text-slate-500') + '" aria-hidden="true"></i>' +
                '<span class="flex-1 min-w-0"><span class="text-sm font-bold block text-slate-100">' + title + '</span>' +
                '<span class="text-xs text-slate-400 block">' + desc + '</span></span>' +
                '<span class="text-xs font-bold text-slate-300 vf-num shrink-0">' + count + '</span>' +
              '</button>';
            return '<div class="pt-2 space-y-2">' +
              opt('target1000', 'ターゲット1000', 'Part 1〜5構成（補足・例文つき）', '1000熟語') +
              opt('full', '全部バージョン', '意味カテゴリ別・全47セクション', '2606熟語') +
              '<p class="text-xs text-slate-400 leading-relaxed pt-1">同じ熟語の学習進捗は両バージョンで共有されます。</p>' +
            '</div>';
          })(), false) +
        '</div>' +

        '<div>' +
          '<h2 class="vf-set-group-title mt-1">表示と入力インターフェース</h2>' +
          sec('appearance', '外観・案内役', themeLabels[themeMode] || '自動', themeHtml + glassQualityHtml + runesHtml + karoHtml, true) +
          sec('keyboard', '画面キーボードの寸法', '', kbHtml, false) +

          '<h2 class="vf-set-group-title">アカウント・最適化・データ管理</h2>' +
          sec('account', 'アカウントと同期', user ? 'ログイン中' : '未ログイン', accountHtml, true) +

          sec('fsrs-opt', 'アルゴリズムの個人最適化', '', (function () {
            var st = window.FSRSOpt ? FSRSOpt.status() : null;
            if (!st) return '';
            var body;
            if (st.active) {
              var d = st.optimizedAt ? new Date(st.optimizedAt) : null;
              var dateStr = d ? (d.getFullYear() + '/' + (d.getMonth() + 1) + '/' + d.getDate()) : '';
              body = '<div class="flex items-center gap-2 mb-2"><i class="fas fa-circle-check text-emerald-400" aria-hidden="true"></i>' +
                '<span class="text-sm font-bold text-emerald-300">個人パラメータ適用中</span></div>' +
                '<p class="text-xs text-slate-400 mb-3">' + dateStr + ' に ' + esc(st.optimizedReviews) + ' 件の履歴で最適化済み。' +
                (st.suggestReoptimize ? ' <span class="text-amber-300 font-bold">履歴が増えたため再最適化を推奨します。</span>' : '') + '</p>';
            } else if (st.ready) {
              body = '<p class="text-xs text-slate-400 mb-3 leading-relaxed">復習履歴 ' + st.reviews + ' 件から、あなたの記憶傾向に合わせてFSRS-7パラメータを端末内で最適化します。</p>';
            } else {
              body = '<p class="text-xs text-slate-400 mb-3 leading-relaxed">復習履歴 ' + st.reviews + ' / ' + (window.FSRSOpt ? FSRSOpt.MIN_REVIEWS : 300) + ' 件。履歴が貯まると専用パラメータに最適化できます。</p>';
            }
            return '<div class="pt-2">' + body +
              '<button type="button" id="fsrs-opt-btn" aria-disabled="' + (st.ready ? 'false' : 'true') + '" class="vf-btn-secondary w-full text-sm' + (st.ready ? '' : ' pointer-events-none text-slate-400') + '">' +
                '<i class="fas fa-wand-magic-sparkles vf-ember" aria-hidden="true"></i><span>' + (st.active ? '再最適化する' : 'いますぐ最適化する') + '</span></button>' +
              (st.active ? '<button type="button" id="fsrs-opt-reset" class="vf-btn-secondary w-full mt-2 text-xs">デフォルトパラメータに戻す</button>' : '') +
            '</div>';
          })(), false) +

          volumeWarning + sec('data', 'データのバックアップ', '',
            '<div class="pt-2">' +
              '<p class="text-xs text-slate-400 mb-3 leading-relaxed">旧版と新版のJSONを自動判別します。所有者の記載がない旧版は、ご自身の記録と確認できる場合のみ取り込んでください。</p>' +
              '<button type="button" id="export-btn" class="vf-btn-secondary w-full text-sm mb-2">' +
                '<i class="fas fa-file-export text-sky-300" aria-hidden="true"></i><span>学習データをエクスポート</span></button>' +
              '<button type="button" id="import-btn" class="vf-btn-secondary w-full text-sm">' +
                '<i class="fas fa-file-import text-emerald-300" aria-hidden="true"></i><span>学習データをインポート</span></button>' +
              '<button data-recovery="undo" class="vf-btn-secondary w-full text-sm mt-2">復元・リセット前の状態に戻す</button>' +
              '<details class="mt-4 text-sm"><summary>この端末の旧版から移行</summary>' +
              '<p class="mt-2">自分専用のブラウザでのみ実行してください。旧版の原本は変更されません。</p>' +
              '<button data-recovery="legacy" class="vf-btn-secondary w-full text-sm mt-2">未送信分を含む旧記録を統合</button>' +
              '<button data-recovery="logout" class="vf-btn-secondary w-full text-sm mt-2">旧ログアウト時の控えを統合</button></details>' +
              '<input type="file"  id="import-file" accept="application/json,.json" class="hidden">' +
            '</div>', false) +

          '<div class="mt-4 pt-4 border-t border-slate-800">' +
            '<button type="button" id="reset-btn" class="w-full min-h-[48px] vf-badge-danger rounded-2xl py-3 px-4 text-sm font-bold flex items-center justify-center gap-2 transition active:scale-[0.99]">' +
              '<i class="fas fa-trash" aria-hidden="true"></i><span>学習データをすべてリセット</span></button>' +
          '</div>' +

          '<div class="text-xs text-slate-400 text-center leading-relaxed mt-5">VocaForge ・ 英単語1900 / 英熟語1000 / 語源692<br>FSRS-7 × 能動的想起 × 分散学習</div>' +
        '</div>' +
      '</main>' +

      '<div data-settings-guide>' + (window.VFKaro ? window.VFKaro.html('settings') : '') + '</div>' +
      VF.nav('settings') +
    '</div>';
  };
})();
