# d2 — UI 刷新の道具（撮影・測定）

| ファイル | 中身 |
| :-- | :-- |
| `start-app.sh` | アプリ（`repo/`）を `127.0.0.1:5199` で起動する。止まったら再実行 |
| `shoot.cjs` | 全画面の撮影＋実測。`node d2/shoot.cjs <dark\|light> <m400\|m360\|pc> [reduce] --out <フォルダ>` |
| `analyze.py` | 実測の集計（文字コントラスト・文字サイズ・タップ領域・backdrop-filter・横はみ出し）。`SHOT_DIR=<フォルダ> python3 d2/analyze.py m400-dark ...`（Pillow が要る。準備が入れる） |
| `floor.py` | 「床」の機械チェック。Hallmark の `sloplint`（MIT。`sloplint.mjs`・`sloplint.LICENSE`）を呼び、**変えた・足したファイルだけ**の、色の直書き（48）・`transition: all`（10a）・`overflow-x`（34）・紫→青のグラデーション（2a）・純白（7a）を数える。`python3 d2/floor.py --repo repo`。4pxの目盛り（24b）などは、雑音なので数えない。変更前の数は、準備が `d2/.floor-base.json` に保存済み |
| `pick_direction.py` / `directions.json` | 「今回の方向」を、実行ごとに1つ（12通りから乱数）選び、`d2/direction.md` に書く。準備が自動で呼ぶ。`VF_DIRECTION=<番号か id>` で固定できる |
| `sheet.py` | 撮影した画像を、**1枚にまとめる**（画像を見る手数を減らす）。`python3 d2/sheet.py out/review/x.jpg --before out/shots/before/m400-dark --after out/shots/after/m400-dark 02-home-1 04-session-q`（上段が変更前、下段が変更後）。`--dir <フォルダ> 名前…` なら、横に並べる。画面の名前は前方一致 |
| `build-tw.cjs` | Tailwind の CSS を手元で作る（`shoot.cjs` が毎回走らせる）。設定は `repo/src/index.tsx` の中の `tailwind.config` を読む |
| `browser.cjs` | ブラウザの起動（既定 → `@sparticuz/chromium` → `playwright install`）。`node d2/browser.cjs` で単体確認 |

- 撮影は、1回（1つの画面幅×1つのテーマ）で、約2〜3分。**`nohup … &` でバックグラウンドに回し、`tail` で見る**（bash の既定タイムアウトは180秒）。
- 4通り（m400・pc × dark・light）を全部撮るのは `nohup bash d2/shoot-all.sh out/shots/before > d2/shoot-all.log 2>&1 &`。2つずつ並列で、**約7〜8分**。終わると出力フォルダに `.done` ができる（`ls -a`）。
- 一部の画面だけ撮り直すときは、環境変数 `ONLY`（画面名の正規表現）を付ける。例: `ONLY='^(01|04)-' node d2/shoot.cjs dark m400 --out out/shots/after`。実測（`meas/*.json`）は、撮り直した分だけ差し替わる。
- 撮影では、Tailwind・FontAwesome・Google Fonts だけを手元のファイルに差し替え、それ以外の外部通信は遮断する。日本語フォントは、Arena の VM に無いので、`@fontsource/noto-sans-jp` で代用している。
- **書体を変えたら**（`src/index.tsx` の Google Fonts）、撮影用にも足す: `cd d2 && npm i @fontsource/<名前>` のあと、`d2/fonts.json`（`[["inter",[400,600,800]],["noto-sans-jp",[400,500,700]]]` の形。名前と太さ）に加える。足さないと、撮影では代わりの書体で描かれて、見た目の確認が実際とずれる。
- 撮影が前提にしているアプリの内部を変えたときは、`shoot.cjs` の該当箇所も直す。前提にしているもの: `VF.go`・`VF.deckCards`・`VF.DATA`・`Store`・`window.__startSession`、DOM の `.opt`（選択肢）・`[data-detail]`・`[data-fc-sec]`・`#flash-entry`・`#vf-modal`・`#vf-close`・`#vf-kb .kb-key`・`.vf-karo-close`・`details.set-sec`。名前を変えるなら `shoot.cjs` も合わせる。撮影の結果に `fail-…` が出たら、画面を壊したか、名前が変わったかのどちらか。
- 変更前の撮影は `--out out/shots/before`、変更後は `--out out/shots/after`（ビューアが「変更前と変更後」を並べて見せる。`before/` と `after/` で同じファイル名）。
