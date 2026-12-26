# VocaForge UI 4.0.5
上流 https://github.com/bilalgursen/liquid-glass/tree/2107a389cc0afecacc98e94c3ebb935123eea4d9/src/components/liquid-glass の全ソースを kit/ に収録。ソースとライセンスは無変更。build.mjs は軽量設定時のみエンジン取得を停止し、Switch等の公式フォールバックを選ぶ。React 19.2.8、UI SDK beta.13、Tailwind CSS 4.3.3、Node 24。
共通部品を確認するときは ui/ で npm ci --no-audit --no-fund、node build.mjs --gate、python3 -m http.server 4174 --bind 127.0.0.1 --directory dist。別端末で node gate-test.mjs。ソフトウェアGPUのときは LITE=1 node gate-test.mjs および SCALE=.25 SKIP_PULL=1 node gate-test.mjs。高精細の低解像度試験と実機の速度評価は別。照合は (cd kit && sha256sum -c ../upstream.sha256)。
