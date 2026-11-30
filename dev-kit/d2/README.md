# d2 — UI 刷新の道具（撮影・測定）

| ファイル | 中身 |
| :-- | :-- |
| `start-app.sh` | アプリ（`repo/`）を `127.0.0.1:5199` で起動する。止まったら再実行 |
| `shoot.cjs` | 全画面の撮影＋実測。`node d2/shoot.cjs <dark\|light> <m400\|m360\|pc> [reduce] --out <フォルダ>` |
| `analyze.py` | 実測の集計（文字コントラスト・文字サイズ・タップ領域・backdrop-filter・横はみ出し）。`SHOT_DIR=<フォルダ> python3 d2/analyze.py m400-dark ...` |
| `build-tw.cjs` | Tailwind の CSS を手元で作る（`shoot.cjs` が毎回走らせる）。設定は `repo/src/index.tsx` の中の `tailwind.config` を読む |
| `browser.cjs` | ブラウザの起動（既定 → `@sparticuz/chromium` → `playwright install`）。`node d2/browser.cjs` で単体確認 |

- 撮影は、1回（1つの画面幅×1つのテーマ）で、約2分。**`nohup … &` でバックグラウンドに回し、`tail` で見る**（bash の既定タイムアウトは180秒）。
- 撮影では、Tailwind・FontAwesome・Google Fonts だけを手元のファイルに差し替え、それ以外の外部通信は遮断する。日本語フォントは、Arena の VM に無いので、`@fontsource/noto-sans-jp` で代用している。
- 撮影が前提にしているアプリの内部（`VF.go`・`Store`・`window.__startSession` など）を変えたときは、`shoot.cjs` の該当箇所も直す。
- 変更前の撮影は `--out out/shots/before`、変更後は `--out out/shots/after`（ビューアが「変更前と変更後」を並べて見せる。`before/` と `after/` で同じファイル名）。
