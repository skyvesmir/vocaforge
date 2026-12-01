# d1 — 語源リンクのスクリプトを作る（道具）

| ファイル | 中身 |
| :-- | :-- |
| `baseline/build_etym_links_baseline.py` | 2026-07 の旧スクリプトの復元版（参考。**直すのではなく、作り直す**）。`--words ... --etym ... --out ... --write` |
| `known_cases.json` | 既知の判定例（開発用、115語）。`must` / `must_any` / `must_not` |
| `eval_links.py` | 採点と点検。判定例・カード代表語の再現率・機械的な点検・比較・無作為抽出。`--split design\|validate` で判定例を設計用（62語）／検証用（53語）に分ける |
| `audit_by_rule.py` | **規則ごとの正解率**を測る自己監査の道具。`sample`（規則別に無作為抽出。消した組・リンクの無い語も）→ 自分で判定の JSON を書く → `score`（規則別の正解率・90%未満に印） |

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

規則別の自己監査（1周）:
```bash
# 規則別の自己監査（1周）
python3 d1/audit_by_rule.py sample --data $D --links out/etym/etym_links.proposed.json --detail out/etym/etym_links.detail.json --per-rule 8 --removed 15 --unlinked 15 --seed 11 --out out/etym/audit_samples.json
#   → 画面の一覧を見て、{"a001":"正","a002":"誤",…} を out/etym/audit_judgments.json に書く（消した組: 正=消して正しい／誤=消したのが誤り。リンク無しの語: 妥当／取りこぼし）
python3 d1/audit_by_rule.py score --samples out/etym/audit_samples.json --judgments out/etym/audit_judgments.json --md out/etym/precision_by_rule.md
# 判定例の分割（設計の間は design だけ。最後に validate を1回）
python3 d1/eval_links.py --data $D --links out/etym/etym_links.proposed.json --cases d1/known_cases.json --split design --quiet
```
