#!/usr/bin/env python3
"""「床」の機械チェック（標準ライブラリと node だけ）。Hallmark の sloplint（MIT。d2/sloplint.LICENSE）を呼び、
自分が変えた・足したファイルだけについて、数えるべき規則の件数を出す。
使い方: python3 d2/floor.py [--repo repo] [--all]
 - 変えたファイル = `git status` に出るもの。--all で repo/public/static と repo/src 全体。
 - 数える（FAIL・直す）: 48 色の直書き（トークン以外）／10a `transition: all`・レイアウトの動き／34 overflow-x／
   2a 紫→青のグラデーション／7a 純白 #fff／26a フォーカス／27 reduced-motion／46a 作り物の数字・声
 - 数えない（雑音）: 24b（4px の目盛り）／12（イージング）。この仕事では、見るだけにする。
 - 変更前の全体の数は d2/.floor-base.json に、最初の実行で保存する（**変更を始める前に、一度だけ回す**）。参考として出すだけ。
"""
import argparse, json, subprocess, sys, collections
from pathlib import Path

COUNT = {"48", "10a", "34", "2a", "7a", "26a", "27", "46a"}
ap = argparse.ArgumentParser()
ap.add_argument("--repo", default="repo")
ap.add_argument("--all", action="store_true")
a = ap.parse_args()
repo = Path(a.repo).resolve()
here = Path(__file__).resolve().parent
r = subprocess.run(["node", str(here / "sloplint.mjs"), "public/static", "src", "--scope", "app", "--json"],
                   cwd=repo, capture_output=True, text=True)
try:
    F = json.loads(r.stdout)["findings"]
except Exception:
    print("sloplint の出力を読めません:", r.stderr[:300]); sys.exit(1)
st = subprocess.run(["git", "status", "--porcelain", "--", "public/static", "src"], cwd=repo, capture_output=True, text=True).stdout
changed = {l[3:].strip() for l in st.splitlines()}
base = here / ".floor-base.json"
if not base.exists():
    # 最初の実行が「変更前」でないと、この数は意味を持たない（変更前に一度、回すこと）
    print("（変更前の数を保存しました。変更を始める前の実行です）")
    base.write_text(json.dumps(collections.Counter(f["gate"] for f in F if f["grade"] == "FAIL")))
B = json.loads(base.read_text())
mine = [f for f in F if f["grade"] == "FAIL" and f["gate"] in COUNT and (a.all or f["file"] in changed)]
c = collections.Counter(f["gate"] for f in mine)
print("変えた・足したファイルの FAIL（数える規則のみ）:", dict(c) or "なし")
print("変更前の全体（参考）:", B)
by = collections.defaultdict(list)
for f in mine:
    by[f["file"]].append(f)
for fn, fs in by.items():
    print(f"\n{fn}: {len(fs)}件")
    for f in fs[:12]:
        print(f"  [{f['gate']}] :{f['line']} {f['evidence'][:90]}  → {f.get('fix','')[:50]}")
    if len(fs) > 12: print(f"  …ほか {len(fs)-12}件")
