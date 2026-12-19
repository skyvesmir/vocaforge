# VocaForge の Liquid Glass

公式の [Liquid Glass Docs](https://liquidglass.onemorethink.dev/docs) は調査時 v3.4 Beta 表記。採用ソースを [upstream eb79ea775ff7f099145a2731c4468dc756337fbf](https://github.com/bilalgursen/liquid-glass/tree/eb79ea775ff7f099145a2731c4468dc756337fbf) と公式レジストリに照合した。`glass/vendor` では前回の Switch・エンジン8ファイルに GlassCard、GlassLayer、DOM snapshot を追加した。原本11件の照合値は `glass/upstream.sha256` にある。調査した全コンポーネントのうち実際に同梱したものだけを対象にしている。

公式コードは MIT、指定依存の @ui-sdk/core と @ui-sdk/react 0.1.0-beta.13 は Apache-2.0、React と React DOM 19.2.8、Scheduler 0.27.0 は MIT。本文は `public/static/glass-LICENSE.txt` に同梱する。配布後に外部ライブラリのCDN、APIキー、課金契約は不要。

## 画面への適用

| 対象 | 描画と操作 |
|---|---|
| ホーム・統計 | 今日の学習、集計、グラフ枠などに GlassCard。従来の件数、配置、読み上げ順を維持 |
| ナビゲーション・デッキ・一覧 | バーと現在地、選択タブ、主ボタン、デッキ選択に GlassLayer。ネイティブの押下対象を維持 |
| 出題・結果・フラッシュカード | 問題、フィードバック、カード面に GlassCard。選択肢と移動ボタンに GlassLayer。採点後は正誤色を優先 |
| モーダル | 内容枠に GlassCard を使用。フォーカスの閉じ込め、背後の操作禁止、Esc、復帰先は既存スタックが管理 |
| 設定 | 開いたセクションと見出し、テーマ選択に共通ガラス面を適用。対象11項目で公式 Switch を遅延描画 |
| その他 | 入力、補助ボタン、案内役、長い一覧、確認後の評価色などは同じ色、境界線、反射、影のCSSを使う。OSの標準確認ダイアログはOSの表示仕様に従う |

ガラスは本文の背後に置き、ポインター、フォーカス、読み上げの対象から除外する。問題文・解答・モーダルを光学背景の取得対象から除き二重表示を防ぐ。Switch は描画済みの画素を確認するまで元の入力を残し、フォーム側の最終形式の保護を尊重する。拒否時は元の値とフォーカスを復元する。キーボードはSpaceで切り替える。Enterは採用SDKで切替入力に該当しない。

## 設定の「外観・案内役」からガラス効果を選ぶ

- **自動** は WebGL2 の利用可否とソフトウェア描画を調べる。端末名は保存・送信しない。ソフトウェア描画では全画面シェーダーを抑え、利用可能な範囲で Switch を描く。
- **立体** は明示的に実レンダラーを要求する。大きさ・表示状態・ブラウザー能力による制限は残る。画面内を優先し、Switch 以外は同時8面、合計160万 CSS ピクセル、1面幅1300・高さ810まで。端末の物理ピクセル数やフレーム時間の保証値ではない。
- **軽量** は共通CSSと既存の入力を使う。強制色と透明度低減はユーザー設定を優先し、動きの低減に対応する。WebGL2、描画、モジュール読込みが利用できない場合にも元の操作を保つ。設定はこの端末の一般版とテスター版で別々に保持する。

最終ビルドで glass.js と glass.css は計14,094 B、背景SVG込みで16,127 B、分割JS全9件は計417,124 B。常時読み込むスクリプト量はモードごとに変わる。公式描画確認には Chromium 156 の SwiftShader を使った。390 px の立体指定では先行試験でホーム描画待ち約14秒、最終設定画面では約23秒かかった。ソフトウェア環境での強制描画は重い。自動・軽量を推奨する。実機GPU、電池消費、Safari、Firefox、読み上げ機の実測は公開前に残る。

## 再現

```sh
(cd glass/vendor && sha256sum -c ../upstream.sha256)
npm --prefix glass ci --no-audit --no-fund
npm --prefix glass run build
```

[隔離手順](shared-cloud.md) で一般版の合成サーバーを起動し、別のターミナルから実行する。

```sh
python scripts/test-glass-surfaces.py --url http://127.0.0.1:8790/ --theme dark --width 390
python scripts/test-glass-paths.py --url http://127.0.0.1:8790/ --width 320 --theme light
```

先行の全画面描画証拠と、設定画面修正後の追試証拠は検証記録に分けて収録した。画面表示の資料は合成記録であり、実ユーザーの画面を含まない。
