# VocaForge UI 4.0.5
上流 https://github.com/bilalgursen/liquid-glass/tree/2107a389cc0afecacc98e94c3ebb935123eea4d9/src/components/liquid-glass の全ソースを kit/ に収録。ソースとライセンスは無変更。build.mjs は軽量設定時のみエンジン取得を停止し、Switch等の公式フォールバックを選ぶ。React 19.2.8、UI SDK beta.13、Tailwind CSS 4.3.3、Node 24。
共通部品を確認するときは ui/ で npm ci --no-audit --no-fund、node build.mjs --gate、python3 -m http.server 4174 --bind 127.0.0.1 --directory dist。別端末で node gate-test.mjs。ソフトウェアGPUのときは LITE=1 node gate-test.mjs および SCALE=.25 SKIP_PULL=1 node gate-test.mjs。高精細の低解像度試験と実機の速度評価は別。照合は (cd kit && sha256sum -c ../upstream.sha256)。

## 全画面テスターと再開

開発専用ブランチは `ui/phase-c-upstream-405`。Linux、Node.js 24 でリポジトリのルートから実行する。リンクを実体化する環境を使うこと。CI の旧パス `glass` と `ui/vendor` はそれぞれ `ui` と `kit` を指す。

```sh
npm ci --no-audit --no-fund
npm --prefix ui ci --no-audit --no-fund
(cd ui/kit && sha256sum -c ../upstream.sha256)
npm --prefix ui run build
npm run build:tester
node server/astra-gateway.mjs serve --dist dist --port 4180
```

別の端末で `npm --prefix ui test` を実行する。既定の URL は http://127.0.0.1:4180/ 。表示設定「ガラス効果」で「自動」「立体」「軽量」を選択できる。初期指定はクエリ `?quality=high` または `?quality=lite`。強制色・透明度低減・コントラスト優先環境では軽量設定が優先される。自動ではソフトウェアGPUを避ける。画質とテーマは各ブラウザに保存する。テスターは本番や通常ビルドと分離し、実データを入れない。公開ホスティングには使用しない。

## 実行境界

- `src/index.tsx` が `glass.js` を読み込む。画面の状態、問題、辞書の選択、学習記録は従来の各モジュールが所有する。`VFUI.render` は描画前のテンプレートを解釈し、`ui/main.tsx` が公式部品を React ツリーに配置する。ブラウザ上の旧UIに後から部品を載せる処理はない。
- `ui/fields.tsx` は値を非表示のモデル入力経由で従来の設定ハンドラーに一度伝える。`ui/dialogs.tsx` は Dialog と確認用コントローラーを所有する。致命的な保存エラーでは画面を停止し、復元結果を伝えるダイアログのホストは残す。
- `ui/surfaces.tsx` の大型カードは公式 GlassCard を使う。操作時だけ上流の drive、stepSpring、lightGlass と stretchGlass を通し、わずかに縦横を伸縮する。静止時や軽量時には動かさない。
- `ui/wallpaper.tsx` は Phase B の背景とパレットを継承し、件数表示は従来の today.js の計算結果を使う。Tailwind 4 とレイアウトは ui 内に置き、旧 CSS とチャンクを読み込まない。ビルドで ui/dist/inputs.json に実際のバンドル入力が残る。
- 公式ソース自体は改変せず、ビルド時に engine.ts と controls/glass/useGlassCanvas.ts で軽量時の公式フォールバックを選ぶ。上流を更新するときはその2か所と、照合表・ライセンス・依存バージョンを確認する。

## 回帰試験

`npm test`、`node scripts/test-schema.mjs`、`node scripts/test-parity.mjs` を実行する。ローカル Chromium と Python Playwright で、テスターに対して次のコマンドも使用できる。

```sh
node scripts/test-modal-browser.mjs http://127.0.0.1:4180/
python scripts/test-glass-paths.py --url http://127.0.0.1:4180/ --width 320 --theme light
python scripts/test-glass-browser.py --url http://127.0.0.1:4180/
python scripts/test-glass-motion.py --url http://127.0.0.1:4180/ --width 320 --theme light
python scripts/test-glass-surfaces.py --url http://127.0.0.1:4180/ --case home --dpr 1
python scripts/test-quiz-meanings.py --port 4180
```

SwiftShader での高精細試験には時間がかかる。低解像度の試験は挙動の確認に限る。実機の速度や精細さは別途確認する。クラウド試験は .github/workflows/quality.yml の手順で使い捨てのローカルDBと合成データを使い、実サービスには接続しない。
