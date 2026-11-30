#!/usr/bin/env bash
# VocaForge（Vite の開発サーバー）を 127.0.0.1:5199 で起動する。すでに動いていれば何もしない。
#   bash d2/start-app.sh            → 起動して、応答（HTTP 200）を確かめる
# 止まったら、もう一度これを打つ。ログは d2/vite.log。
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
PORT="${VF_PORT:-5199}"
up() { [ "$(curl -s -o /dev/null -w '%{http_code}' "http://127.0.0.1:$PORT/")" = "200" ]; }
if up; then echo "すでに動いています（:$PORT）"; exit 0; fi
cd "$ROOT/repo" || exit 1
nohup npx vite --port "$PORT" --host 127.0.0.1 > "$ROOT/d2/vite.log" 2>&1 &
for i in $(seq 1 40); do up && { echo "起動しました（:$PORT）"; exit 0; }; sleep 1; done
echo "起動できませんでした。ログ:"; tail -n 20 "$ROOT/d2/vite.log"; exit 1
