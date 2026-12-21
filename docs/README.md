# 開発ガイド

[アプリの紹介](../README.md) · [利用者向けの手順](guide.md) · [貢献ガイド](../.github/CONTRIBUTING.md)

## 画面を手元で試す

Node.js 24 と npm を用意し、リポジトリのルートで実行します。

```sh
npm ci --no-audit --no-fund
npm run dev
```

ターミナルに表示されたローカルURLを開きます。開発サーバーはテスター用で、Googleログインやクラウド同期は使いません。専用のブラウザプロファイルで架空の記録を使ってください。テスター版の配布物を確認する場合は次を実行し、[ローカル画面](http://127.0.0.1:3191/)を開きます。

```sh
npm run build:tester
node server/astra-gateway.mjs serve --dist dist --port 3191
```

## 変更ごとの確認

| 変更箇所 | 確認方法 |
| --- | --- |
| 学習画面・採点 | `npm run build` と `TZ=Asia/Tokyo npm test`。狭い画面とキーボードの両方で操作する |
| 保存・旧形式の互換性 | `node scripts/test-schema.mjs` と `node scripts/test-parity.mjs` |
| 語源・リンク | `python3 -m unittest discover -s scripts/etym/tests` と [生成規則](../scripts/etym/RULES.md) |
| ガラス表現 | [UIの実装と検証](astra-glass.md)。生成済みファイルを直接編集せず、`npm --prefix glass ci` の後に `npm --prefix glass run build` |
| 認証・増分同期 | [共有学習基盤](shared-cloud.md) の手順で隔離した PostgreSQL を使用。クラウドビルド後に `npm run test:cloud` と `npm run test:postgres` |

ブラウザ試験を含む実行順と依存関係は [GitHub Actions](../.github/workflows/quality.yml) にあります。クラウド版の生成には空の作業コピーを使います。通常ビルドの `dist/`、テスター版、`cloud-build/pages/` は用途が異なります。

## 保存と同期の流れ

1. ブラウザは IndexedDB に学習状態と送信待ちの操作を保存します。
2. Cloudflare Pages の同一オリジンの窓口が Supabase Auth で本人を確認します。
3. Edge Functions が操作を検証し、PostgreSQL に利用者単位で確定します。端末は前回からの差分を取得します。
4. 復元は通常の回答とは別に扱います。[保存形式と復旧](astra-schema.md)と[現行の同期仕様](shared-cloud.md)を参照してください。

## 過去の設計を調べる

[初期の隔離版](astra.md)と[SQLiteゲートウェイ](astra-gateway.md)は互換性検証用です。[語源データの更新記録](etymology-v2-update.md)には当時の数値が含まれます。現行のリンクは [#67](https://github.com/skyvesmir/vocaforge/pull/67) と [#68](https://github.com/skyvesmir/vocaforge/pull/68) に基づきます。
