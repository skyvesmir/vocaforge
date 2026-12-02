#!/usr/bin/env bash
# VocaForge 開発タスク（D1 語源リンク / D2 UI 刷新）: 最初の準備を、1本でまとめて行う。
#   git clone --depth 1 -b assets/dev-kit https://github.com/skyvesmir/vocaforge.git _k && bash _k/dev-kit/setup.sh d1
#   （D2 は、最後を `setup.sh d2` に）
# 長くかかるので、中身はバックグラウンドで走る。bash の180秒制限に引っかからない。
#   - 150秒以内に終われば、そのまま報告が出る
#   - 終わらなければ「実行中」と出る。同じ `bash _k/dev-kit/setup.sh d1` をもう一度打つと、続きを待つ（何度でも）
# 作らないもの: 語源リンクのスクリプト（D1）、新しい UI（D2）。そこが仕事。
MODE="${1:-$VF_MODE}"
case "$MODE" in d1|d2) ;; *) echo "使い方: bash _k/dev-kit/setup.sh d1   または   bash _k/dev-kit/setup.sh d2"; exit 2;; esac
REPO="${VF_REPO:-https://github.com/skyvesmir/vocaforge.git}"
PIN="${VF_PIN:-e83204017006dd7b5c4767365aedc80eab92b9ae}"
ROOT="$(pwd)"
HERE="$(cd "$(dirname "$0")" && pwd)"

# ---- 前景: バックグラウンドで起動して、待つだけ ----
if [ -z "$VF_BG" ]; then
  [ -f "$ROOT/.start_ts" ] || date +%s > "$ROOT/.start_ts"
  if [ ! -f "$ROOT/.setup.pid" ] && [ ! -f "$ROOT/.setup.done" ]; then
    VF_BG=1 VF_HERE="$HERE" VF_MODE="$MODE" nohup bash "$0" "$MODE" > "$ROOT/setup.log" 2>&1 &
    echo $! > "$ROOT/.setup.pid"
    echo "準備を開始しました（バックグラウンド。$MODE）。"
  fi
  for i in $(seq 1 30); do
    [ -f "$ROOT/.setup.done" ] && break
    sleep 5
  done
  if [ -f "$ROOT/.setup.done" ]; then
    cat "$ROOT/SETUP_REPORT.txt" 2>/dev/null
    echo "経過$(( ($(date +%s) - $(cat "$ROOT/.start_ts")) / 60 ))分"
  else
    echo "まだ実行中です。進み具合:"; tail -n 8 "$ROOT/setup.log"
    echo "→ もう一度 \`bash _k/dev-kit/setup.sh $MODE\` を打つと、続きを待てます。"
    echo "経過$(( ($(date +%s) - $(cat "$ROOT/.start_ts")) / 60 ))分"
  fi
  exit 0
fi

# ---- 背景: 本体 ----
set +e
cd "$ROOT" || exit 1
HERE="$VF_HERE"
REPORT="$ROOT/SETUP_REPORT.txt"
: > "$REPORT"
el() { echo "$(( ($(date +%s) - $(cat .start_ts)) / 60 ))分$(( ($(date +%s) - $(cat .start_ts)) % 60 ))秒"; }
say() { echo "$*" | tee -a "$REPORT"; }
step() { echo "[$(el)] $*"; }
export PATH="$HOME/.local/bin:$PATH"

say "== VocaForge 開発タスク（$MODE）準備の報告 =="

# 1. VocaForge のリポジトリを、固定のコミットで取得（mainが動いても、同じ内容で作業するため）
step "リポジトリを取得（固定コミット）"
rm -rf repo
git clone -q "$REPO" repo 2>&1 | tail -2
git -C repo checkout -q "$PIN" 2>&1 | tail -2
HEADSHA=$(git -C repo rev-parse --short HEAD 2>/dev/null)
if [ -f repo/public/static/data/words_full.json ] && [ -f repo/public/static/data/etymology.json ]; then
  CNT=$(node -e '
    const d="repo/public/static/data/";const r=f=>JSON.parse(require("fs").readFileSync(d+f,"utf8"));
    const w=r("words_full.json"),e=r("etymology.json"),l=r("etym_links.json");
    console.log("単語"+w.length+"・語源カード"+e.length+"・リンク"+Object.keys(l).length+"語/"+Object.values(l).reduce((a,v)=>a+v.length,0)+"件")' 2>/dev/null)
  say "$([ "$HEADSHA" = "e832040" ] && echo OK || echo NG) リポジトリ: repo/（コミット ${HEADSHA}。想定は e832040）。データ: ${CNT}（想定: 単語6560・語源カード692・リンク2355語/3714件）"
else
  say "NG リポジトリ: repo/ にデータが無い（取得に失敗）。git clone を自分でやり直す"
fi

# 2. この作業用の道具を置く
step "道具を配置（$MODE）"
mkdir -p "$MODE" scripts out
cp -r "$HERE/$MODE/." "$MODE/"
cp "$HERE"/common/scripts/* scripts/
touch out/.gitkeep
[ -f NOTES.md ] || : > NOTES.md
if [ "$MODE" = d1 ]; then
  ST=$(python3 d1/eval_links.py --data repo/public/static/data --links repo/public/static/data/etym_links.json --cases d1/known_cases.json --quiet 2>&1 | grep -E "既知の判定例|代表語の再現率|代表語の組" | tr '\n' ' ')
  python3 d1/baseline/build_etym_links_baseline.py --words repo/public/static/data/words_full.json --etym repo/public/static/data/etymology.json --out d1/baseline/baseline_links.json --write > d1/baseline/run.log 2>&1
  BL=$(grep -E "リンク生成" d1/baseline/run.log)
  say "$(echo "$ST" | grep -q '通過' && [ -f d1/baseline/baseline_links.json ] && echo OK || echo NG) D1 の道具: d1/eval_links.py（${ST}）、旧スクリプトの再現 d1/baseline/baseline_links.json（${BL}）"
else
  FL=$(python3 d2/floor.py --repo repo 2>&1 | grep "変更前の全体" | head -1)
  DIR=$(python3 d2/pick_direction.py 2>&1 | tail -1)
  say "$(echo "$FL" | grep -q 48 && echo OK || echo NG) D2 の道具: d2/（shoot.cjs・analyze.py・floor.py・build-tw.cjs・browser.cjs・start-app.sh）を配置。床の変更前の数: ${FL}"
  say "$([ -f d2/direction.md ] && echo OK || echo NG) 今回の方向: ${DIR}（d2/direction.md）"
fi

# 3. ビューアを、テンプレートのプロジェクトに配置
step "ビューアを配置"
if [ -d src/app ] && [ -f package.json ]; then
  mkdir -p src/components src/lib
  cp -r "$HERE/viewer/src/app/." src/app/
  cp -r "$HERE/viewer/src/components/." src/components/
  cp -r "$HERE/viewer/src/lib/." src/lib/
  node -e '
    const fs=require("fs");const a=JSON.parse(fs.readFileSync("package.json","utf8"));
    const b=JSON.parse(fs.readFileSync(process.argv[1]+"/viewer/package.json","utf8"));
    for(const k of ["dependencies","devDependencies"]){a[k]=a[k]||{};for(const [n,v] of Object.entries(b[k]||{})) if(!(n in a[k])) a[k][n]=v;}
    fs.writeFileSync("package.json",JSON.stringify(a,null,2)+"\n");' "$HERE"
  # repo/（VocaForge 本体）や道具のフォルダを、Next の型検査・lint の対象から外す（外さないと next build が repo/ の型エラーで落ちる）
  node -e '
    const fs=require("fs");
    try{const t=JSON.parse(fs.readFileSync("tsconfig.json","utf8"));t.exclude=[...new Set([...(t.exclude||["node_modules"]),"repo","d1","d2","fonts","check","scripts","out"])];fs.writeFileSync("tsconfig.json",JSON.stringify(t,null,2)+"\n");}catch(e){console.log("tsconfig 未変更: "+e.message)}
    try{let s=fs.readFileSync("eslint.config.mjs","utf8");if(!s.includes("\"repo/**\"")){s=s.replace("globalIgnores([","globalIgnores([\"repo/**\", \"d1/**\", \"d2/**\", \"scripts/**\", \"fonts/**\", \"check/**\", ");fs.writeFileSync("eslint.config.mjs",s);}}catch(e){console.log("eslint 未変更: "+e.message)}'
  say "OK ビューア: src/app・src/components・src/lib を配置、package.json に marked を追加、tsconfig・eslint から repo/ などを除外（成果物は out/ に置く。報告は out/report.md、制作メモは NOTES.md）"
else
  say "NG ビューア: src/app か package.json が無い（テンプレートの形が想定と違う）。ls の結果: $(ls | tr '\n' ' ')"
fi

# 4. npm
step "npm install（1〜2分かかる）"
npm install --no-audit --no-fund @napi-rs/canvas 2>&1 | tail -3
NC=$(node -e 'require("@napi-rs/canvas");console.log("ok")' 2>/dev/null)
say "$([ "$NC" = ok ] && echo OK || echo NG) npm: marked・@napi-rs/canvas"

# 5. D2 だけ: アプリ本体の依存・撮影の道具・アプリの起動
if [ "$MODE" = d2 ]; then
  step "アプリ本体（repo/）の npm install"
  (cd repo && npm install --no-audit --no-fund 2>&1 | tail -3)
  git -C repo checkout -q -- package-lock.json 2>/dev/null || true   # npm install が書き換えるので戻す（ui.patch に混ぜない）
  step "撮影の道具の npm install"
  (cd d2 && npm install --no-audit --no-fund 2>&1 | tail -3)
  step "Python: Pillow（撮影の集計 d2/analyze.py が使う）"
  python3 -c "import PIL" 2>/dev/null || python3 -m pip install --user --break-system-packages -q pillow 2>&1 | tail -1
  PL=$(python3 -c "import PIL;print(PIL.__version__)" 2>/dev/null)
  say "$([ -n "$PL" ] && echo OK || echo NG) Pillow: ${PL:-入っていない。python3 -m pip install --user --break-system-packages pillow を打つ}"
  step "Tailwind の CSS を作る"
  TW=$(VF_REPO="$ROOT/repo" node d2/build-tw.cjs 2>&1 | tail -1)
  say "$(echo "$TW" | grep -q 'tw.css' && echo OK || echo NG) 撮影の道具: d2/（${TW}）"
  step "アプリを起動"
  AP=$(bash d2/start-app.sh 2>&1 | tail -1)
  say "$(echo "$AP" | grep -q -E '起動しました|すでに' && echo OK || echo NG) アプリ: http://127.0.0.1:5199/（${AP}）。止まったら bash d2/start-app.sh"
  step "ブラウザの確認"
  BR=$(cd d2 && timeout 200 node browser.cjs 2>&1 | tail -2 | tr '\n' ' ')
  say "$(echo "$BR" | grep -q '^OK' && echo OK || echo NG) ブラウザ: ${BR}"
fi

# 6. ビルドの確認
step "ビルドの確認"
BUILD_OK=1
for try in 1 2; do
  DATABASE_URL="${DATABASE_URL:-postgres://u:p@127.0.0.1:5432/x}" npx next build > build.log 2>&1 && { BUILD_OK=0; break; }
done
if [ $BUILD_OK -eq 0 ]; then say "OK ビルド: next build が通った（ログ: build.log）"; else say "NG ビルド: 2回とも失敗。末尾: $(tail -n 5 build.log | tr '\n' ' ')"; fi

# 7. 日本語フォント（確認用の画像を描くのに使う）
step "日本語フォントと確認用の画像"
mkdir -p fonts _fnt _fnt2
(cd _fnt && npm pack @expo-google-fonts/zen-maru-gothic > /dev/null 2>&1 && tar xzf expo-google-fonts-zen-maru-gothic-*.tgz 2>/dev/null)
(cd _fnt2 && npm pack @expo-google-fonts/noto-sans-jp > /dev/null 2>&1 && tar xzf expo-google-fonts-noto-sans-jp-*.tgz 2>/dev/null)
for w in 400Regular 500Medium 700Bold 900Black; do
  cp "_fnt/package/$w/ZenMaruGothic_$w.ttf" fonts/ 2>/dev/null
  cp "_fnt2/package/$w/NotoSansJP_$w.ttf" fonts/ 2>/dev/null
done
rm -rf _fnt _fnt2
cat > fonts/register.mjs <<'EOT'
import { GlobalFonts } from '@napi-rs/canvas';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
const dir = path.dirname(fileURLToPath(import.meta.url));
for (const w of ['400Regular', '500Medium', '700Bold', '900Black']) {
  GlobalFonts.registerFromPath(path.join(dir, `ZenMaruGothic_${w}.ttf`), 'Zen Maru Gothic');
  GlobalFonts.registerFromPath(path.join(dir, `NotoSansJP_${w}.ttf`), 'Noto Sans JP');
}
EOT
node scripts/make-check-image.mjs 2>&1 | tail -2
say "$([ -f check/vision.png ] && [ -f check/vision.json ] && [ -f scripts/check-answers.mjs ] && echo OK || echo NG) 確認用の画像: check/vision.png（4桁の数字と丸の色）。判定は scripts/check-answers.mjs。check/ の中身は読まない"

# 8. 締め
rm -rf _k 2>/dev/null
say ""
say "置いたもの: repo/（VocaForge、コミット ${HEADSHA}）  $MODE/（この作業の道具）  scripts/（確認の判定・bundle.zip の作成）  check/（確認用の画像。中身は読まない）  fonts/  out/（成果物。ビューアが読む）  NOTES.md（制作メモ。ビューアに出る）  .start_ts（時間の起点）"
say "※ビューアの画面表示は、ここでは確認していない。"
say "完了（経過 $(el)）"
touch .setup.done
rm -f .setup.pid
