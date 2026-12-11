/* 今日の復習パネル（ホームの主役）。表示専用: 保存・出題・採点には介入しない。
   形は Bundle 無印の「学習台」（大きな数字＋ファセットのリング＋内訳）。色は tone.css の変数。 */
(function () {
  'use strict';
  const num = v => Number(v).toLocaleString('ja-JP');
  const date = () => new Intl.DateTimeFormat('ja-JP', { month: 'long', day: 'numeric', weekday: 'short' }).format(new Date());
  const fa = (name, cls) => '<i class="fas fa-' + name + (cls ? ' ' + cls : '') + '" aria-hidden="true"></i>';

  // ファセットのリング。面の境目は、本当の件数（復習の期限／何もなければ未学習）に従う。
  // 色相・彩度は CSS の変数 --vt-h1..3 / --vt-s1..3、明るさだけを面ごとに変える。
  let lastDial;
  function dial(values) {
    const sum = values.reduce((a, b) => a + b, 0), n = 52;
    const cuts = [values[0] / (sum || 1), (values[0] + values[1]) / (sum || 1)];
    // 同じ配分の再描画では、固定の頂点と色指定から SVG を組み立て直す必要がない。
    const key = [Boolean(sum), ...cuts].join(':');
    if (lastDial && lastDial.key === key) return lastDial.html;
    const at = (a, r, z = 0) => {
      const x = Math.cos(a) * r, y = Math.sin(a) * r * 0.59;
      return [119 + x * 0.95 + y * 0.31, 81 - x * 0.31 + y * 0.95 + z];
    };
    const pts = p => p.map(v => v.map(k => k.toFixed(2)).join(',')).join(' ');
    const units = [];
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2 - 1.6, b = ((i + 1) / n) * Math.PI * 2 - 1.613;
      const group = (i + 0.5) / n < cuts[0] ? 0 : (i + 0.5) / n < cuts[1] ? 1 : 2;
      const g = sum ? group + 1 : 1;
      const sat = sum ? 'var(--vt-s' + g + ')' : '12%';
      const lit = 56 + Math.cos(a + 2) * 13;
      const face = (vs, l) => '<polygon points="' + pts(vs) + '" style="fill:hsl(var(--vt-h' + g + ') ' + sat + ' ' + l.toFixed(1) + '%)"/>';
      const [o, p, q, r] = [at(a, 100), at(b, 100), at(b, 56), at(a, 56)];
      const low = v => [v[0], v[1] + 13];
      units.push({
        y: (o[1] + q[1]) / 2,
        html: face([q, r, low(r), low(q)], lit - 25) + face([o, p, low(p), low(o)], lit - 22) +
              face([r, o, low(o), low(r)], lit - 12) + face([o, p, q, r], lit + 8) +
              face([o, p, at(b, 97), at(a, 97)], lit + 22)
      });
    }
    const html = '<svg class="vt-dial" viewBox="0 0 240 178" aria-hidden="true" focusable="false">' +
      units.sort((a, b) => a.y - b.y).map(u => u.html).join('') + '</svg>';
    lastDial = { key, html };
    return html;
  }

  // o = { todayDue, totalDue, carryDue, reviewCap, wd, pd, ed }
  function panel(o) {
    const fresh = o.totalDue === 0, cap = !fresh && !o.todayDue;
    const ds = [o.wd, o.pd, o.ed];
    const counts = ds.map(d => fresh ? d.fresh : d.due);
    const anyNew = ds.some(d => d.fresh > 0);
    const legend = ['英単語', '英熟語', '語源'].map((t, i) => '<li><i aria-hidden="true"></i>' + t + ' <b>' + num(counts[i]) + '</b></li>').join('');
    const legendTitle = fresh ? '未学習の内訳' : o.carryDue ? '期限の内訳（上限適用前）' : '期限の内訳';
    const button = (attr, icon, label) => '<button type="button" class="vf-cta" ' + attr + '>' + fa(icon, 'text-sm') + '<span>' + label + '</span></button>';
    const action = fresh
      ? button('data-go="decks"', 'plus', anyNew ? '新規学習を始める' : 'デッキを確認する')
      : cap
        ? button('data-extra-review', 'forward', 'あと' + Math.min(20, o.carryDue) + '件続ける')
        : button('data-go="session" data-deck="mix" data-group="due"', 'play', '復習を始める');
    const lower = fresh
      ? '<p>' + fa('book') + 'デッキを選んで学習を始めます</p>'
      : '<button type="button" class="vt-dock" data-go="decks"><span>' + fa('lock', 'mr-2') + '新規学習（復習後に解禁）</span>' + fa('chevron-right', 'text-xs') + '</button>';
    return '<section class="vt-today bg-slate-900" aria-label="今日の学習">' +
      '<div class="vt-today-heading"><h1>' + (fresh ? '今日の学習' : '今日の復習') + '</h1><span>' + fa('calendar-days') + date() + '</span></div>' +
      '<div class="vt-instrument"><div class="vt-reading">' +
        (fresh
          ? '<strong class="vt-clear-title">' + (anyNew ? '新しい語へ' : '復習完了') + '</strong><span>今日の復習は完了です</span>'
          : '<div class="vt-big-number' + (o.todayDue >= 1000 ? ' vt-many' : '') + '">' + num(o.todayDue) + '<small>件</small></div><span>' + (cap ? '今日の復習はここまで' : '今日取り組むカード') + '</span>') +
      '</div>' + dial(counts) + '</div>' +
      '<div class="vt-breakdown"><span class="' + (o.carryDue ? 'vt-cap-legend' : 'vt-sr') + '">' + legendTitle + '</span><ul>' + legend + '</ul></div>' +
      (o.carryDue
        ? '<p class="vt-cap-note">' + (cap ? '設定の上限は' + num(o.reviewCap) + '件です。' : '') +
          '復習枠を追加しない場合、残り' + num(o.carryDue) + '件は明日以降に繰り越します。</p>'
        : '') +
      '<div class="vt-today-action">' + action + (fresh ? lower : '') + '</div>' +
      (fresh ? '' : lower) +
    '</section>';
  }
  window.VFToday = { panel };
})();
