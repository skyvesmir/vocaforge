# dev-kit — VocaForge 開発タスク（D1・D2）の道具

AI 調査キット（`ai-research-kit`、T1〜T7）とは、完全に別。Arena（Code Arena）で、**開発**を任せるための、準備の1行と道具をまとめたもの。

| タスク | 中身 | 成果物 |
| :-- | :-- | :-- |
| **D1** | 語源リンク（単語カード ↔ 語源カード）を作るスクリプトを、新しく、完全に作る | `out/etym/` に、スクリプト・テスト・提案のリンク・要確認の一覧 |
| **D2** | UI の刷新（ホーム、出題・採点、統計・設定。Liquid Glass は残す）を、動く形で実装する | `out/ui.patch`（`repo/` への差分）、変更前後の画像、報告 |

## 使い方（Arena のプロンプトの最初の `bash`）

```
git clone --depth 1 -b assets/dev-kit https://github.com/skyvesmir/vocaforge.git _k && bash _k/dev-kit/setup.sh d1
bash _k/dev-kit/setup.sh d1      # 150秒で終わらなければ「実行中」と出る。同じ行を何度か打つと、続きを待つ
```
（D2 は `d1` を `d2` に。）終わると `SETUP_REPORT.txt` の内容（OK / NG の行）が出る。

## 置かれるもの

- `repo/` … VocaForge を固定のコミット（`e832040`）で取得したもの。作業の対象。
- `d1/` または `d2/` … その作業の道具（それぞれの `README.md`）。
- `scripts/` … 冒頭の確認の判定（`check-answers.mjs`）、`out/bundle.zip` を作る `make-bundle.py`。
- `check/` … 確認用の画像（中身は読まない）。
- `src/app`・`src/components`・`src/lib` … **成果物のビューア**。`out/` に置かれたファイルを、見る・コピーする・ダウンロードするだけ。10秒ごとに取り直すので、再起動は要らない。
- `out/` … 成果物の置き場。`NOTES.md`（制作メモ）は、プロジェクト直下。

## ビューアの約束事（`out/` に置くもの。すべて、無くてよい）

| ファイル | 役割 |
| :-- | :-- |
| `report.md` | 最終報告。「報告」タブに出る（コピーできる） |
| `versions.json` | `{"draft":{"elapsed_min":27},"final":{"elapsed_min":52}}`。ヘッダーに「通し版 経過27分」のように出る |
| `meta.json` | `{"title":"D1 語源リンク"}`。ヘッダーの題名 |
| `bundle.zip` | `python3 scripts/make-bundle.py` で作る。「まとめてダウンロード」 |
| 画像（png・jpg・webp） | 「画像」タブ。`<フォルダ>/before/x.png` と `<フォルダ>/after/x.png` が揃うと、横に並べて見せる |
| テキスト（md・json・csv・py・patch・diff ほか） | 「ファイル」タブで、開く・コピー・保存 |

- 返せる拡張子は、`.md .txt .json .csv .patch .diff .py .mjs .js .ts .tsx .css .html .sh .png .jpg .jpeg .webp .gif .zip .gz .tgz` だけ（HTML・JS・SVG は、画面の中で動かないよう、文字として返す）。
- 1ファイルは約25KB以内で作る（Arena の `create_file`）。それより大きいものは、スクリプトで書き出す。
