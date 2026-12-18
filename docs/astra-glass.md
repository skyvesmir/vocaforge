# 設定画面の Liquid Glass Switch

設定の「魔女文字」「案内役のヒント」と、画面キーボードの「左右の端のキーを大きくする」「キーの間もタップ判定に含める」に公式 Liquid Glass Switch を使用する。WebGL2 の最初の描画を確認してから切り替え、表示上の変更は既存チェックボックスのクリックとして処理する。設定値の保存と再描画には従来のイベント処理を使う。

## 採用元とライセンス

- 公式ドキュメントのサイト表示は v3.4 Beta。Switch のページに WebGL2 化の更新番号 v3.0.19 が記載されている。採用コードの正確な識別子は、レジストリの8ソースが一致した upstream commit `eb79ea775ff7f099145a2731c4468dc756337fbf`。ソースは `glass/vendor/` にそのまま収録した。[公式 Docs](https://liquidglass.onemorethink.dev/docs) · [Switch の仕様](https://liquidglass.onemorethink.dev/docs/switch) · [公式レジストリ](https://liquidglass.onemorethink.dev/r/switch.json) · [upstream commit](https://github.com/bilalgursen/liquid-glass/tree/eb79ea775ff7f099145a2731c4468dc756337fbf)
- Switch ソースは MIT、指定依存の `@ui-sdk/core` と `@ui-sdk/react` は各 `0.1.0-beta.13` で Apache-2.0。React と React DOM は `19.2.8`、Scheduler は `0.27.0` で MIT。各ライセンス本文を `public/static/glass-LICENSE.txt` に同梱した。取得済みソースからローカルで組み立て、配布後の実行は同一オリジンの静的ファイルだけで完結する。採用コードに利用料、API キー、外部サービスの契約は不要。[Switch の MIT ライセンス](https://github.com/bilalgursen/liquid-glass/blob/eb79ea775ff7f099145a2731c4468dc756337fbf/LICENSE)

## 操作と読み込み

- 設定画面への遷移時に React と Switch を遅延取得する。開いた設定項目のうち表示範囲に入ったコントロールだけ描画を始める。項目を閉じるか画面を離れるとコントロールを破棄する。
- Switch のアクセシブル名と説明には既存のラベルを参照する。元のラベルからも操作でき、魔女文字と案内役を変更したときは影響する部分のみ更新し、スイッチ自体とキーボードフォーカスを維持する。初回描画前はスイッチを支援技術から隠し、元のチェックボックスを使う。
- 強制色では標準チェックボックスを使う。WebGL2 が利用できない場合、モジュール取得に失敗した場合、初回描画が確認できない場合は既存のチェックボックスで操作できる。動きの低減設定では公式描画がトグルの状態を即時反映し、チェックボックスの CSS トランジションも無効にする。
- 初期画面の追加取得は `glass.js` と `glass.css` の計 2,095 バイト（gzip 試算 944 バイト）。設定に入って Switch を表示したときに取得する4分割 JS は計 259,434 バイト（gzip 試算 85,829 バイト）。この測定はバンドルのファイルサイズを示す。端末上の描画時間は対象外。

## 再現

```sh
npm --prefix glass ci --no-audit --no-fund
npm --prefix glass run build
```

依存のバージョンは `glass/package-lock.json` で固定する。依存取得済みの npm キャッシュがあれば `npm ci --offline --cache /path/to/npm-cache --no-audit --no-fund` が使用できる。通常ビルドと tester ビルドは同梱の `public/static/glass*` を配布する。Switch または依存を更新する際はソース、lockfile、生成物、ライセンスをそろえて更新する。

隔離した tester をローカルで起動した上で、Python Playwright と Chromium で以下を実行する。ブラウザー試験は指定ローカルオリジンに通信を限定する。

```sh
python scripts/test-glass-browser.py --url http://127.0.0.1:3191/ --screenshots /path/to/evidence
```

対象は Chromium の明暗テーマ、動きの低減、強制色、WebGL2 無効時のフォールバック、設定値の反映、低減時の連続した Space 操作とフォーカス維持、初期画面での遅延読込。GPU は SwiftShader を利用する。Safari・Firefox、実機の GPU・タッチ、支援技術との併用、性能の実機測定は未実施。
