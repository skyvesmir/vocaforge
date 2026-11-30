#!/usr/bin/env python3
"""持ち帰り用: out/ の中身を out/bundle.zip にまとめる（bundle.zip 自身・隠しファイルは除く）。
使い方: python3 scripts/make-bundle.py
        BUNDLE_SKIP=shots python3 scripts/make-bundle.py   # 名前が合うフォルダ（カンマ区切り）を入れない。D2 の撮影画像（全部で約45MB×2）を外すとき
最後にもう一度走らせると、最新の out/ が入る。ビューアの「まとめてダウンロード」はこれを指す。
"""
import os, sys, tempfile, zipfile
out = os.environ.get("OUT_DIR", "out")
skip = {x.strip() for x in os.environ.get("BUNDLE_SKIP", "").split(",") if x.strip()}
fd, tmp = tempfile.mkstemp(suffix=".zip", dir=out)
os.close(fd)
n = 0
with zipfile.ZipFile(tmp, "w", zipfile.ZIP_DEFLATED) as z:
    for root, dirs, files in os.walk(out):
        dirs[:] = sorted(d for d in dirs if not d.startswith(".") and d != "node_modules" and d not in skip)
        for f in sorted(files):
            if f.startswith(".") or f == "bundle.zip":
                continue
            p = os.path.join(root, f)
            if os.path.abspath(p) == os.path.abspath(tmp):
                continue
            z.write(p, os.path.relpath(p, out))
            n += 1
os.replace(tmp, os.path.join(out, "bundle.zip"))
print(f"out/bundle.zip: {n} ファイル / {os.path.getsize(os.path.join(out, 'bundle.zip'))} バイト")
