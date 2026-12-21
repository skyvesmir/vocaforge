> 隔離版の互換性検証用です。公開版は [共有学習基盤](shared-cloud.md) を使用します。

# Astra ゲートウェイの起動と復旧

Node.js 24 の HTTP サーバーと組み込み SQLite を使う。ゲートウェイの待受先は `127.0.0.1`。DB は所有者ごとの完全スナップショットと、同期操作の結果を保持する。試験用 DB、Google 認証用 DB、認証無効のローカル DB はそれぞれ別のファイルを使う。

## 隔離した端末試験

空の作業用ディレクトリに端末試験専用 DB を作る。利用者は合成の `alice` と `bob`。下の例では `npm run build` が生成した通常版を使う。

```sh
npm run build
astra_trial="$(mktemp -d)"
node server/astra-gateway.mjs serve --fixture --db "$astra_trial/fixture.sqlite" --port 8788
```

ブラウザで `http://127.0.0.1:8788` を開く。tester ビルドのゲートウェイ起動には `--db` と `--fixture` を省く。ゲートウェイは `/api/health` の `{protocol: 1, tester: boolean}` を起動時に確認し、tester の全 `/astra/*` ルートを 404 にする。通常版で `--fixture` と Google の設定を省くとローカル学習モードになる。

Google 認証モードは `ASTRA_PUBLIC_ORIGIN` にパスを含まない HTTPS オリジンを、`ASTRA_GOOGLE_CLIENT_ID` と `ASTRA_GOOGLE_CLIENT_SECRET` に分離した試験用設定を与える。TLS 終端を行うプロキシは意図した公開オリジンの Host を渡し、コールバックを同オリジンの `/astra/callback` に戻す。秘密は環境から渡す。セッションはプロセス内にあり、再起動時は再ログインが必要になる。認証は Authorization Code、PKCE、state、nonce、Google の署名鍵で検証した ID トークンを使う。利用者の識別子には認証済みの Google subject を使う。メールは表示用。

## 同期プロトコル

- `GET /astra/session` はセッション情報を返す。スナップショットの取得・更新とログアウトは、要求内の所有者と Cookie が示すセッションの所有者の一致を要求する。更新・ログアウト・fixture ログインは JSON と `X-VF: 1` を要求する。
- `GET /astra/snapshot?owner=…` は `owner`、`revision`、`data`、最後に適用した操作 `lastOp`、直近の明示的な置換の世代 `lastReplace` と操作 `lastReplaceOp`、サーバー時刻 `serverTime` を返す。項目は一度の SQL 読み取りに基づく。履歴が空なら世代は 0、データと操作 ID は null。
- `PUT /astra/snapshot` は `owner, base, op, data, mode` を受け取る。更新の開始世代が現在の世代と異なる場合は 409。同じ利用者・操作 ID・要求バイト列を再送すると確定済みの結果を返す。同じ操作 ID を別の要求に再利用すると 422。許容する要求本文の上限は 32 MiB。
- 通常の更新は以前の学習ログを保全する。確認済みの履歴置換は `mode: "replace"` を使う。置換結果が後続の通常更新で変わっても、直近の置換を示す世代と操作 ID は残り、古い端末データを自動再送する前の照合に使える。
- `POST /astra/logout` は `{owner: user.uid}` を受け取る。要求に含まれる所有者がセッションと異なる場合、別アカウントのセッションは維持される。

## バックアップと復元試験

同じ OS 利用者だけが書き込める専用ディレクトリを使う。DB ファイルの権限は 0600、ディレクトリは 0700。保存先はデータベースとその SQLite 補助ファイルがどちらも存在しない新規パスを指定する。

```sh
node server/astra-gateway.mjs backup "$astra_trial/fixture.sqlite" "$astra_trial/backup.sqlite"
node server/astra-gateway.mjs restore "$astra_trial/backup.sqlite" "$astra_trial/restored.sqlite"
node server/astra-gateway.mjs serve --fixture --db "$astra_trial/restored.sqlite" --port 8789
```

稼働中の DB の取得には SQLite のオンラインバックアップ API を使う。バックアップと復元はコピー先を新規作成し、一時コピーの SQLite 整合性と同期操作履歴の整合性を確認してから公開する。復元先で両利用者の世代、学習履歴、直近の置換、別利用者の読取拒否を確認する。古い世代の DB に切り替えるときは端末に残る未送信記録とサーバー世代を照合する。保存済みの SQLite スキーマは v2。試作 v1 は起動時に明示的に拒否する。

## 検証コマンド

```sh
node scripts/test-gateway.mjs
node scripts/test-gateway-google.mjs
```

合成データ 1,000、1,001、2,017、20,001 件を実際にローカル HTTP と SQLite で往復させる。応答消失後の再送、別アカウントへの切替、CAS 競合、一貫した読取、稼働中のバックアップ、復元後の要求再送、置換境界を検証する。Google 試験は、合成鍵で署名したトークンとモックの通信先を使い、ゲートウェイの検証経路を通す。実サービスのログイン、公開 HTTPS、既存データからの本番移行は未検証。
