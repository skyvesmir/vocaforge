import { Hono } from 'hono'


const app = new Hono()

app.use('*', async (c, next) => { await next(); c.header('Cache-Control', 'no-store') })

// ヘルスチェック / メタ情報
app.get('/api/health', (c) => c.json({ ok: true, name: 'VocaForge', tester: import.meta.env.MODE === 'tester', protocol: 1 }))

// メインページ（SPA）
app.get('/', (c) => {
  return c.html(`<!DOCTYPE html>
<html lang="ja" class="overflow-x-clip">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <meta name="theme-color" content="#0b1020" id="meta-theme">
  <link rel="icon" type="image/png" sizes="32x32" href="/static/favicon-32.png">
  <link rel="icon" href="/static/favicon.ico" sizes="any">
  <link rel="apple-touch-icon" href="/static/apple-touch-icon.png">
  <script>
    // テーマ初期化（FOUC防止のためheadで即時実行）
    (function () {
      // Read existing display preferences, but never mutate the legacy keys.
      var ns = 'vf-astra:' + (${import.meta.env.MODE === 'tester'} ? 'tester:' : 'study:');
      window.__vfPrefs = {
        getItem: function (key) {
          var value = localStorage.getItem(ns + key);
          return value === null ? localStorage.getItem(key) : (value === '' ? null : value);
        },
        setItem: function (key, value) { localStorage.setItem(ns + key, value); },
        removeItem: function (key) { localStorage.setItem(ns + key, ''); }
      };
      var pref = null;
      try { pref = window.__vfPrefs.getItem('vf-theme'); } catch (e) {}
      var dark = pref ? pref === 'dark' : window.matchMedia('(prefers-color-scheme: dark)').matches;
      document.documentElement.classList.add(dark ? 'dark' : 'light');
      window.__applyTheme = function (mode) { // 'dark' | 'light' | 'auto'
        try { mode === 'auto' ? window.__vfPrefs.removeItem('vf-theme') : window.__vfPrefs.setItem('vf-theme', mode); } catch (e) {}
        var d = mode === 'auto' ? window.matchMedia('(prefers-color-scheme: dark)').matches : mode === 'dark';
        document.documentElement.classList.toggle('dark', d);
        document.documentElement.classList.toggle('light', !d);
        var m = document.getElementById('meta-theme');
        if (m) m.setAttribute('content', d ? '#0b1020' : '#eef1f8');
      };
      window.__themeMode = function () {
        try { return window.__vfPrefs.getItem('vf-theme') || 'auto'; } catch (e) { return 'auto'; }
      };
      // OS設定の変化に追従（auto時のみ）
      window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', function () {
        if (window.__themeMode() === 'auto') window.__applyTheme('auto');
      });
      // 魔女文字（見た目だけの切り替え）。テーマと同じく端末ごとに保存し、学習データには入れない
      var RUNE_VARIANTS = ['archaic', 'modern', 'musical', 'latin'];
      var runeMem = { on: false, variant: 'archaic' };
      window.__runesState = function () {
        var st = { on: runeMem.on, variant: runeMem.variant };
        try {
          var on = window.__vfPrefs.getItem('vf-runes');
          var v = window.__vfPrefs.getItem('vf-runes-variant');
          if (on !== null) st.on = on === '1';
          if (RUNE_VARIANTS.indexOf(v) >= 0) st.variant = v;
        } catch (e) {}
        return st;
      };
      window.__applyRunes = function (on, variant) {
        if (RUNE_VARIANTS.indexOf(variant) < 0) variant = 'archaic';
        runeMem = { on: !!on, variant: variant };
        try { window.__vfPrefs.setItem('vf-runes', on ? '1' : '0'); window.__vfPrefs.setItem('vf-runes-variant', variant); } catch (e) {}
        if (on) document.documentElement.setAttribute('data-runes', variant);
        else document.documentElement.removeAttribute('data-runes');
      };
      (function () {
        var st = window.__runesState();
        if (st.on) { runeMem = st; document.documentElement.setAttribute('data-runes', st.variant); }
      })();
    })();
  </script>
  <title>VocaForge — 英語語彙 超強化トレーナー</title>
  <link href="/static/vendor/fontawesome/css/all.min.css" rel="stylesheet">
  <link href="/static/vendor/fonts/fonts.css" rel="stylesheet">
  <link href="/static/style.css" rel="stylesheet">
  <link href="/static/tokens.css" rel="stylesheet">
  <link href="/static/forge.css" rel="stylesheet">
  <link href="/static/tone.css" rel="stylesheet">
  <link href="/static/tone-parts.css" rel="stylesheet">
  <link href="/static/today.css" rel="stylesheet">
  <link href="/static/stats.css" rel="stylesheet">
  <link href="/static/browse.css" rel="stylesheet">
  <link href="/static/vendor/tailwind.css" rel="stylesheet">
  <link href="/static/glass.css" rel="stylesheet">
</head>
<body class="text-slate-100 font-sans antialiased overflow-x-clip">
  <svg aria-hidden="true" style="position:absolute;width:0;height:0;overflow:hidden" focusable="false">
    <filter id="lg-refract" x="0%" y="0%" width="100%" height="100%" color-interpolation-filters="sRGB">
      <feImage x="0" y="0" width="100%" height="100%" preserveAspectRatio="none" result="map"
        href="data:image/svg+xml;utf8,%3Csvg xmlns='http://www.w3.org/2000/svg' width='560' height='56'%3E%3Cdefs%3E%3ClinearGradient id='gx' x1='0' y1='0' x2='1' y2='0'%3E%3Cstop offset='0' stop-color='%23000000'/%3E%3Cstop offset='1' stop-color='%23ff0000'/%3E%3C/linearGradient%3E%3ClinearGradient id='gy' x1='0' y1='0' x2='0' y2='1'%3E%3Cstop offset='0' stop-color='%23000000'/%3E%3Cstop offset='1' stop-color='%230000ff'/%3E%3C/linearGradient%3E%3C/defs%3E%3Crect width='560' height='56' fill='url(%23gx)'/%3E%3Crect width='560' height='56' fill='url(%23gy)' style='mix-blend-mode:screen'/%3E%3Crect x='7' y='7' width='546' height='42' rx='21' fill='%237f007f' style='filter:blur(7px)'/%3E%3C/svg%3E"/>
      <feDisplacementMap in="SourceGraphic" in2="map" scale="44" xChannelSelector="R" yChannelSelector="B"/>
    </filter>
  </svg>
  <div id="app"></div>
  <script>window.VF_CONFIG = Object.freeze({TESTER: ${import.meta.env.MODE === 'tester'}, FEEDBACK_URL: 'https://docs.google.com/forms/d/e/1FAIpQLSenyf30NGhMKTrhvE9MJDuHDpJdRY-b_8DpiRSOtf7yVb-PTg/viewform?usp=header'})</script>
  <script type="module" src="/static/glass.js"></script>
  <script src="/static/fsrs.js"></script>
  ${import.meta.env.MODE === 'tester' ? '' : '<script src="/static/fsrs-cloud.js"></script>'}
  <script src="/static/astra-schema.js"></script>
  <script src="/static/astra-vault.js"></script>
  <script src="/static/store.js"></script>
  <script src="/static/astra-cloud.js"></script>
  <script src="/static/astra-sync.js"></script>
  <script src="/static/optimizer.js"></script>
  <script src="/static/quiz.js"></script>
  <script src="/static/app-data.js"></script>
  <script src="/static/app-router.js"></script>
  <script src="/static/astra-recovery.js"></script>
  <script src="/static/app-settings.js"></script>
  <script src="/static/karo.js"></script>
  <script src="/static/app-account.js"></script>
  <script src="/static/today.js"></script>
  <script src="/static/views.js"></script>
  <script src="/static/views2-stats.js"></script>
  <script src="/static/views2-browse.js"></script>
  <script src="/static/views2-settings.js"></script>
  <script src="/static/views2.js"></script>
  <script src="/static/session-queue.js"></script>
  <script src="/static/session-format.js"></script>
  <script src="/static/session-answer.js"></script>
  <script src="/static/session.js"></script>
  <script src="/static/flashcard.js"></script>
  <script src="/static/study-timer.js"></script>
  <script src="/static/astra-offline.js"></script>
  <script src="/static/app.js"></script>
</body>
</html>`)
})

export default app
