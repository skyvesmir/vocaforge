#!/usr/bin/env bash
# 4通り（スマホ m400 / PC pc × ダーク / ライト）の撮影を、2つずつ並列で走らせる。時間がかかる（合計 約7〜8分。VM の性能で前後する）ので、バックグラウンドで。
#   nohup bash d2/shoot-all.sh out/shots/after > d2/shoot-all.log 2>&1 &
#   終わると、出力フォルダに .done ができる（ls -a で見る）。画像は <出力フォルダ>/<m400|pc>-<dark|light>/*.png、実測は <出力フォルダ>/meas/*.json
# 変更前は out/shots/before、変更後は out/shots/after に撮る（ビューアが並べて見せる）。
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
OUT="$(mkdir -p "${1:-$ROOT/out/shots/after}" && cd "${1:-$ROOT/out/shots/after}" && pwd)"
rm -f "$OUT/.done"
export VF_REPO="${VF_REPO:-$ROOT/repo}"
bash "$ROOT/d2/start-app.sh" > /dev/null 2>&1
node "$ROOT/d2/build-tw.cjs" > /dev/null 2>&1   # 先に CSS を作る（並列の撮影が同じファイルを作り直さないよう、下は NO_TW=1）
export NO_TW=1
( node "$ROOT/d2/shoot.cjs" dark m400 --out "$OUT" > "$OUT/.log-m400-dark.txt" 2>&1 &
  node "$ROOT/d2/shoot.cjs" light m400 --out "$OUT" > "$OUT/.log-m400-light.txt" 2>&1 & wait )
( node "$ROOT/d2/shoot.cjs" dark pc --out "$OUT" > "$OUT/.log-pc-dark.txt" 2>&1 &
  node "$ROOT/d2/shoot.cjs" light pc --out "$OUT" > "$OUT/.log-pc-light.txt" 2>&1 & wait )
date > "$OUT/.done"
echo "完了: $OUT"
