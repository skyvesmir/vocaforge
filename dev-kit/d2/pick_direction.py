#!/usr/bin/env python3
"""「今回の方向」を、実行ごとに1つ選んで d2/direction.md に書く（準備が呼ぶ）。標準ライブラリだけ。
VF_DIRECTION=<番号 1〜 か id> で固定できる（環境変数。通常は使わない）。"""
import json, os, random, sys
from pathlib import Path
here = Path(__file__).resolve().parent
D = json.load(open(here / "directions.json", encoding="utf-8"))
want = os.environ.get("VF_DIRECTION", "").strip()
pick = None
if want:
    pick = next((d for i, d in enumerate(D, 1) if want == d["id"] or want == str(i)), None)
if pick is None:
    pick = random.SystemRandom().choice(D)
(here / "direction.md").write_text(
    f"# 今回の方向: {pick['name']}（{pick['id']}。準備が決めた）\n\n{pick['brief']}\n\n"
    "- この方向は、色・書体・密度・個性の軸の指定です。**方向の中で、最善を尽くす**（ありがちな型にすり替えない）。\n"
    "- **5章（守ること）は、方向より上。** ぶつかるとき（例: ガラスを消す方向）は、5章を守り、どう折り合いをつけたかを1行、`tokens.md` に書く。\n"
    "- 方向の名前を、`tokens.md` と `report.md` の最初に書く。\n", encoding="utf-8")
print(pick["id"], pick["name"])
