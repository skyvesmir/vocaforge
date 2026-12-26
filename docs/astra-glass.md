# VocaForge の Liquid Glass UI

Phase C は専用ブランチで評価する。起動・検証・復元は [UI 手順書](../ui/README.md) を参照。旧版の手順は Phase B 復元コミット `5cf3f88174529214fc56412d4610a139980aa953` に残してある。

## 出典と組み込み方

[公式ドキュメント](https://liquidglass.onemorethink.dev/docs) と [上流 v4.0.5 の固定ソース](https://github.com/bilalgursen/liquid-glass/tree/2107a389cc0afecacc98e94c3ebb935123eea4d9/src/components/liquid-glass) を使用。ビルドの基準は固定コミット。原本と MIT ライセンスを `ui/kit` に配置し、45ファイルを `ui/upstream.sha256` で照合する。`ui/package-lock.json` が React、UI SDK、Tailwind CSS、TypeScript 等を固定する。配布ライセンスは `public/static/glass-LICENSE.txt` にまとめる。

サーバーの `src/index.tsx` → `public/static/glass.js`（`ui/build.mjs` が `ui/main.tsx` から生成）→ `VFUI.render` → 公式 React 部品。画面ごとの出題・記録・ルーティングの責務は従来のモジュールに残す。テキストや属性をエスケープしたテンプレートを表示前に変換する。コントロールの枠とばねは上流、文字や並び方はアプリが扱う。

| 画面と操作 | 接続箇所 | 上流の実装 |
| --- | --- | --- |
| 学習開始、選択肢、採点、閉じる、カード内の操作 | main、dialogs | GlassButton、GlassSwap、GlassLayer |
| テスターのフィードバック入口 | main | GlassActionButton の sweep.change で画面を切り替える |
| 画面キーボードの配置 | main | GlassButtonGroup と GlassButtonGroupItem |
| 復習、セッション、集計、フラッシュカード | surfaces | GlassCard、hybrid、engine.drive、stepSpring、lightGlass、stretchGlass |
| 設定の二値切替、オフライン端末の許可、数値 | fields | Switch、Checkbox、RangeSlider と controls/glass 配下の描画・物理演算 |
| 画質と文字の種類 | fields | GlassSelect、GlassPopupAnchor、GlassPopupSurface |
| 下部の画面移動、デッキ切替 | main | GlassTabBar、GlassTabs、GlassLens |
| 検索、記入、試し打ち | main | GlassInput |
| 設定項目の開閉 | main | GlassAccordion の tiles と Trigger、Content |
| 単語・語源の詳細、確認、再開 | dialogs | GlassDialog、GlassDialogContent、GlassDialogClose、createConfirm、GlassBadge |

ボタンの融合は `glass-layer.tsx` の `button: swell` → `engine.ts` の `COHESION.on` と近傍判定 → シェーダーの `uNearCount`。カードや内包関係は上流の対象外。ドロップダウンの接続と分離には GlassPopup が管理する首の形状を使う。Switch は設計座標のまま公式部品に委ね、画面の標準サイズは約63.92 × 28 CSS px。元の137 × 60とは座標系が異なる。

## 差分と境界

- 原本は変更しない。ビルド時の2か所の分岐は `data-quality=lite` でのみ発動し、上流の WebGL 非対応時の表示に入る。高精細の描画や物理演算を置換しない。
- 固有のUIはホームの件数に連動するリング、統計グラフ、ロゴ、カロ、背景や学習キーボードの配置。通常の色分けした文字や凡例もアプリの書式。大型カードは公式のままでは静止するため、押下に連動する微小な変形を公式拡張フックで指定した。
- `ui/dist/inputs.json` はビルド時に含まれたモジュールの確認用。動作確認には、別途ゲートの描画計測、テスターの実画面試験、上流デモの記録を使う。端末ごとの画質・触感は実機で確認する。
