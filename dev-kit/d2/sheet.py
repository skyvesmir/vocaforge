#!/usr/bin/env python3
"""撮影した画像を、1枚にまとめる（画像を見る手数を減らすため。Read で見るのは、まとめた1枚）。

使い方:
  # 1つのフォルダの画面を、横に並べる（最大 --cols 枚で折り返す）
  python3 d2/sheet.py out/review/after-m400-dark.jpg --dir out/shots/after/m400-dark 02-home-1 04-session-q 10-stats-1 16-settings-1

  # 変更前（上の段）と変更後（下の段）を、同じ画面で並べる
  python3 d2/sheet.py out/review/m400-dark.jpg --before out/shots/before/m400-dark --after out/shots/after/m400-dark 02-home-1 04-session-q 10-stats-1 16-settings-1

画面の名前は、ファイル名の拡張子を除いた部分（例: 02-home-1）。前方一致で選べる（`02-home` → 02-home-1, 02-home-2 …）。
  --width 400   1枚あたりの幅（px。既定400。mobile の撮影は2倍の解像度なので縮む）
  --height 860  1枚あたりの高さの上限（px。はみ出す分は切る。既定860）
  --cols 4      横に並べる数（--dir のときだけ）
  --quality 80  JPEG の品質（出力が .jpg のとき）
画像はラベル（画面の名前）つき。依頼者に渡す代表画像（out/review/）にも使える。
"""
import argparse, os, sys
from PIL import Image, ImageDraw

ap = argparse.ArgumentParser()
ap.add_argument('out')
ap.add_argument('names', nargs='*')
ap.add_argument('--dir')
ap.add_argument('--before')
ap.add_argument('--after')
ap.add_argument('--width', type=int, default=400)
ap.add_argument('--height', type=int, default=860)
ap.add_argument('--cols', type=int, default=4)
ap.add_argument('--quality', type=int, default=80)
a = ap.parse_args()


def pick(d, names):
    files = sorted(f for f in os.listdir(d) if f.lower().endswith('.png'))
    out = []
    for n in names:
        hit = [f for f in files if os.path.splitext(f)[0].startswith(n)]
        out.extend(hit if hit else [])
        if not hit:
            print('見つからない:', d, n, file=sys.stderr)
    return out


def tile(path):
    im = Image.open(path).convert('RGB')
    h = round(im.height * a.width / im.width)
    im = im.resize((a.width, h), Image.LANCZOS)
    return im.crop((0, 0, a.width, min(h, a.height)))


def row(d, files, label):
    ims = [tile(os.path.join(d, f)) for f in files]
    H = max(im.height for im in ims) + 18
    canvas = Image.new('RGB', (len(ims) * (a.width + 6), H), (24, 24, 28))
    dr = ImageDraw.Draw(canvas)
    for i, (f, im) in enumerate(zip(files, ims)):
        x = i * (a.width + 6)
        canvas.paste(im, (x, 18))
        dr.text((x + 4, 3), (label + ' ' if label else '') + os.path.splitext(f)[0], fill=(235, 235, 235))
    return canvas


rows = []
if a.before and a.after:
    names = a.names
    fb, fa = pick(a.before, names), pick(a.after, names)
    common = [f for f in fb if f in fa]
    if not common:
        sys.exit('before と after に、同じ名前の画像が無い')
    rows = [row(a.before, common, 'BEFORE'), row(a.after, common, 'AFTER')]
elif a.dir:
    files = pick(a.dir, a.names)
    if not files:
        sys.exit('画像が見つからない')
    for i in range(0, len(files), a.cols):
        rows.append(row(a.dir, files[i:i + a.cols], ''))
else:
    sys.exit('--dir か、--before と --after を指定する')

W = max(r.width for r in rows)
H = sum(r.height for r in rows)
sheet = Image.new('RGB', (W, H), (24, 24, 28))
y = 0
for r in rows:
    sheet.paste(r, (0, y))
    y += r.height
os.makedirs(os.path.dirname(os.path.abspath(a.out)), exist_ok=True)
if a.out.lower().endswith(('.jpg', '.jpeg')):
    sheet.save(a.out, quality=a.quality)
else:
    sheet.save(a.out)
print(f'{a.out}: {sheet.width}x{sheet.height}  {os.path.getsize(a.out) // 1024}KB')
