# VocaForge　Liquid Glass 先行試作

ホームを借りた操作確認用ページ。40件の内訳、進捗、3枚のカードは合成値。実際の辞書、ログイン、FSRS、保存領域、オフラインシェルを参照しない。リロードで操作をリセットできる。

## 起動

このディレクトリで Node.js 24 を使う。ルートのアプリをビルドする必要はない。

```sh
npm ci --no-audit --no-fund
npm run build
python3 -m http.server 3000 --bind 127.0.0.1 --directory dist
```

[ホーム](http://127.0.0.1:3000/) を開く。検証には [高精細](http://127.0.0.1:3000/?quality=high) と [軽量](http://127.0.0.1:3000/?quality=lite) の指定も使える。強制色、透明度軽減、高コントラストの設定があれば個別指定に優先する。端末内で単一 HTML を使う場合はビルド後に `node tests/standalone.mjs` で dist/VocaForge.html を生成できる。

- 「復習を始める」の左右を押し、外へ引いて離す。押し始めた位置で輪郭が変わり、範囲外ならキャンセル。通常のタップでは試用カードを開く。
- リングで内訳、炎で継続記録、月と太陽でテーマを切り替える。デッキの行で体験用のカードを開ける。
- 「設定」で学習設定に移動。「学習デッキ」を開き、閉じかけでもう一度開く。矢印、Home、End、Enter、Esc、Tab が使える。出題サンプルは選択したカテゴリに連動する。混合を切ると全デッキ選択でも先頭のカテゴリだけを試せる。上限は数値の反映まで。
- 「描画品質」の選択面と下部ナビを横に引き、端を越えてから切り返す。ナビの一覧だけはダイアログで、他はページ内の対応箇所へ移動する。右クリックまたはキーボードのコンテキストメニュー要求でクイック操作が開く。

## 実装の境界

- index.html と src/main.ts が意味構造・試作データ・ダイアログ・フォーカスの起点。src/tokens.css と src/palette.ts が配色、src/glass.css と src/home.css が部品および画面レイアウト。
- src/scene.ts は背景と静的な縁、src/optics.ts は WebGL2 の登録・解除、品質切替、光学的な背面を担当する。飾りの背景とトラックだけを描き、語彙本文や入力を複製しない。
- src/motion.ts は運動の共有時計と押下、src/controls.ts は選択面・トラック、src/picker.ts は一体化してから分離するリストを担当する。軽量でも同じ状態・ばねを使う。ドロップダウンの連結部は高精細で距離場、軽量で Canvas 2D のベジェ曲線を使う。
- src/kit は [Liquid Glass UI](https://liquidglass.onemorethink.dev/docs) の [2107a38](https://github.com/bilalgursen/liquid-glass/tree/2107a389cc0afecacc98e94c3ebb935123eea4d9/src/components/liquid-glass) から直接取得。engine.ts、glass-tab-bar-motion.ts、controls/glass/physics.ts、controls/glass/refractionMap.ts の原文を維持し、後二者の配置のみ同じ階層にした。照合は `sha256sum -c upstream.sha256`。公式 React の動作例を参照し、自前の DOM 部品から同ライブラリの TypeScript API を利用する。
- public/notices.txt は Liquid Glass UI と Lucide の表示、public/art/space-OFL.txt は Space Grotesk の表示。既存のブランドロゴを許可された VocaForge の試作内で使用。review.webp は40分割の専用レンダー。実際の件数を可変表示する処理は承認後の課題。

## 試験

別のシェルから同じディレクトリで以下を実行する。Chromium は既定で /usr/bin/chromium。各コマンドは CHROME と PREVIEW_URL でパスと末尾スラッシュ付き URL を変更できる。

```sh
npm test
node tests/performance.mjs
EVIDENCE=./dist/verification node tests/frames.mjs
```

ブラウザ試験は10寸法、フォーカス、キーボード、タップ、強制色・動き軽減、WebGLなし、axe-core の限定検査を含む。性能試験では実際の時計を使い、メニュー開閉のフレーム間隔とリソース数を記録する。フレーム試験は再現用の仮想時計で途中形状と反転時の連続性を検査する。両者を混同しない。実機の触感は利用者による確認を要する。
