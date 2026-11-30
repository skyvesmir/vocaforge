#!/usr/bin/env python3
# 実測集計: 文字コントラスト(画素ベースの背景推定 + CSS文字色)、文字サイズ分布、タップ領域、backdrop-filter
import json, re, sys, os, collections
from PIL import Image

# 使い方: SHOT_DIR=out/shots/after python3 d2/analyze.py m400-dark m400-light pc-dark ...
# SHOT_DIR は shoot.cjs の --out と同じフォルダ。
BASE = os.path.abspath(os.environ.get('SHOT_DIR') or os.path.join(os.path.dirname(os.path.abspath(__file__)), 'shots'))

def lin(c):
    c = c / 255.0
    return c / 12.92 if c <= 0.03928 else ((c + 0.055) / 1.055) ** 2.4

def lum(rgb):
    r, g, b = rgb[:3]
    return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b)

def ratio(a, b):
    la, lb = lum(a), lum(b)
    if la < lb:
        la, lb = lb, la
    return (la + 0.05) / (lb + 0.05)

def parse_color(s):
    m = re.match(r'rgba?\(([^)]*)\)', s or '')
    if not m:
        return None
    p = [float(x) for x in re.split(r'[ ,/]+', m.group(1).strip()) if x]
    if len(p) == 3:
        p.append(1.0)
    return p

def bg_of(im, box):
    x0, y0, x1, y1 = box
    crop = im.crop((x0, y0, x1, y1)).convert('RGB')
    px = list(crop.get_flattened_data()) if hasattr(crop,'get_flattened_data') else list(crop.getdata())
    if not px:
        return None
    cnt = collections.Counter((r >> 3, g >> 3, b >> 3) for r, g, b in px)
    key, _ = cnt.most_common(1)[0]
    sel = [p for p in px if (p[0] >> 3, p[1] >> 3, p[2] >> 3) == key]
    n = len(sel)
    return (sum(p[0] for p in sel) / n, sum(p[1] for p in sel) / n, sum(p[2] for p in sel) / n), px

def analyze(tag, nav_zone=100):
    meas = json.load(open(f'{BASE}/meas/{tag}.json'))
    dpr = meas.get('dpr', 2)
    rows = []
    for shot, v in meas['shots'].items():
        if shot.startswith('01-home-first') or shot.startswith('16-settings'):
            continue  # 祝福モーダルが背面を覆う/閉じた<details>の中身を拾う shot は文字色評価から除外
        path = f'{BASE}/{tag}/{shot}.png'
        if not os.path.exists(path):
            continue
        im = Image.open(path).convert('RGB')
        vh = v['vh']
        for t in v['texts']:
            if t['h'] < 6 or not t['t'].strip():
                continue
            if t['y'] < 0 or t['y'] + t['h'] > vh - nav_zone:
                continue
            # 画面右下の案内役ボタン(約52px)付近は除外
            if t['x'] + t['w'] > v['vw'] - 70 and t['y'] > vh - 190:
                continue
            x0 = int(max(0, t['x'] * dpr)); y0 = int(max(0, t['y'] * dpr))
            x1 = int(min(im.width, (t['x'] + min(t['w'], v['vw'])) * dpr)); y1 = int(min(im.height, (t['y'] + t['h']) * dpr))
            if x1 - x0 < 4 or y1 - y0 < 4:
                continue
            res = bg_of(im, (x0, y0, x1, y1))
            if not res:
                continue
            bg, px = res
            col = parse_color(t['color'])
            if not col:
                continue
            a = col[3] * (t.get('op', 1) if t.get('op') is not None else 1)
            fg = tuple(col[i] * a + bg[i] * (1 - a) for i in range(3))
            r_css = ratio(fg, bg)
            # 画素ベース(アンチエイリアスで過小評価になりやすい。参考値)
            far = sorted(px, key=lambda p: -abs(lum(p) - lum(bg)))[:max(3, len(px) // 60)]
            fgp = tuple(sum(p[i] for p in far) / len(far) for i in range(3))
            r_px = ratio(fgp, bg)
            rows.append(dict(shot=shot, t=t['t'][:24], fs=t['fs'], fw=t['fw'], css=t['color'], op=t.get('op', 1), r=r_css, rpx=r_px,
                             bg=tuple(int(x) for x in bg), fg=tuple(int(x) for x in fg)))
    return meas, rows

def is_large(fs, fw):
    return fs >= 24 or (fs >= 18.66 and fw >= 700)

def report(tag):
    meas, rows = analyze(tag)
    print(f'===== {tag}: texts evaluated = {len(rows)}')
    fails = []
    for r in rows:
        need = 3.0 if is_large(r['fs'], r['fw']) else 4.5
        if r['r'] < need:
            fails.append((r, need))
    # 同一(文字,サイズ,色)の重複をまとめる
    grp = collections.OrderedDict()
    for r, need in sorted(fails, key=lambda x: x[0]['r']):
        k = (r['t'], r['fs'], r['css'])
        if k not in grp:
            grp[k] = (r, need, [r['shot']])
        else:
            grp[k][2].append(r['shot'])
    print(f'  contrast fails (CSS色×推定背景): {len(grp)} distinct / {len(fails)} total  [AA: 通常4.5 / 大3.0]')
    for (k, (r, need, shots)) in list(grp.items())[:28]:
        print(f"   {r['r']:.2f} (<{need})  fs={r['fs']:>4} fw={r['fw']}  {r['css']:<22} op={r['op']}  bg={r['bg']}  '{r['t']}'  @{shots[0]}{'+' + str(len(shots)-1) if len(shots)>1 else ''}")
    # 色別の集計
    byc = collections.Counter()
    for r, need in fails:
        byc[(r['css'], r['op'])] += 1
    print('  fail colors:', byc.most_common(8))
    # 色ごとの比率分布
    bycr = collections.defaultdict(list)
    for r, need in fails:
        bycr[r['css']].append(r['r'])
    for c, rs in sorted(bycr.items(), key=lambda kv: -len(kv[1]))[:6]:
        rs.sort()
        print(f'   {c:<22} n={len(rs):>3} ratio min/med/max = {rs[0]:.2f}/{rs[len(rs)//2]:.2f}/{rs[-1]:.2f}')
    # 文字サイズ分布(全体: 重複はshot単位で数える)
    fs = collections.Counter()
    for r in rows:
        fs[int(r['fs'])] += 1
    small = sum(c for k, c in fs.items() if k <= 11)
    tot = sum(fs.values())
    print('  font-size histogram:', dict(sorted(fs.items())))
    print(f'  <=11px: {small}/{tot} = {small*100/tot:.0f}% / <=12px: {sum(c for k,c in fs.items() if k<=12)*100/tot:.0f}%')
    # タップ領域
    seen = set(); small_taps = []
    for shot, v in meas['shots'].items():
        for tp in v['taps']:
            key = (tp['tag'], tp['label'], tp['w'], tp['h'])
            if key in seen:
                continue
            seen.add(key)
            if (tp['w'] < 44 or tp['h'] < 44) and not tp['tag'].startswith('input'):
                small_taps.append((shot, tp))
    print(f'  tap targets <44px (distinct): {len(small_taps)}')
    for shot, tp in sorted(small_taps, key=lambda x: min(x[1]['w'], x[1]['h']))[:22]:
        print(f"   {tp['w']}x{tp['h']}  {tp['tag']:<18} '{tp['label']}'  @{shot}")
    # backdrop-filter
    bf = sorted(((v['bfN'], int(v['bfArea'] / (v['vw'] * v['vh']) * 100), s) for s, v in meas['shots'].items()), reverse=True)[:6]
    print('  backdrop-filter (N, area%viewport, shot):', bf)
    # overflow
    ov = [(s, v['sw'], v['vw']) for s, v in meas['shots'].items() if v['sw'] > v['vw']]
    print('  horizontal overflow shots:', ov if ov else 'none')
    print('  notes:', {k: meas['notes'][k] for k in meas['notes'] if k != 'fail-hintclose'})

if __name__ == '__main__':
    for tag in sys.argv[1:]:
        report(tag)
