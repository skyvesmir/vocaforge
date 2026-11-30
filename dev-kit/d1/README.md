# d1 — 語源リンクのスクリプトを作る（道具）

| ファイル | 中身 |
| :-- | :-- |
| `baseline/build_etym_links_baseline.py` | 2026-07 の旧スクリプトの復元版（参考。**直すのではなく、作り直す**）。`--words ... --etym ... --out ... --write` |
| `known_cases.json` | 既知の判定例（開発用、115語）。`must` / `must_any` / `must_not` |
| `eval_links.py` | 採点と点検。判定例・カード代表語の再現率・機械的な点検・比較・無作為抽出 |

データは `repo/public/static/data/`（`words_full.json`・`etymology.json`・`etym_links.json`・`words.json` ほか）。

```bash
D=repo/public/static/data
# 今のリンクの採点（基準）
python3 d1/eval_links.py --data $D --links $D/etym_links.json --cases d1/known_cases.json --quiet
# 旧スクリプトの再現
python3 d1/baseline/build_etym_links_baseline.py --words $D/words_full.json --etym $D/etymology.json --out /tmp/base.json --write
# 新しいリンクの採点・比較・抽出
python3 d1/eval_links.py --data $D --links out/etym/etym_links.proposed.json --cases d1/known_cases.json --compare $D/etym_links.json --sample 40 --seed 1
```
