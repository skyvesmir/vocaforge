#!/usr/bin/env python3
"""規則ごとの正解率を測る（自己監査の道具）。標準ライブラリだけ。

全体の数字では見えない「特定の規則だけが誤リンクを作っている」を見つけるための道具です。
判定は、あなた自身（作った本人）が行う。独立した確認ではない、という限界は報告に書く。

1. 抽出: 規則ID（detail.json の rule）ごとに、無作為に N 件ずつ抜く
   python3 d1/audit_by_rule.py sample --data repo/public/static/data --links out/etym/etym_links.proposed.json \\
       --detail out/etym/etym_links.detail.json --per-rule 8 --seed 11 --out out/etym/audit_samples.json
     [--rules R-A,R-B]  この規則だけを抜く（90%未満だった規則の抜き直し。--per-rule 12 など）
     [--removed 20]    現行にあって新しいリンクに無い組（消した判断が正しいか）を20件
     [--unlinked 20]   リンクが1件も無い語（取りこぼしか、妥当か）を20語
   画面に、1件1行で出る（語・カード・見出し・核の意味・規則・その語の全リンク）。意味・例文は出さない。
2. 判定: audit_samples.json と同じ形で、{"a001":"正", "a002":"誤", …} の JSON を書く（out/etym/audit_judgments.json）
     リンク（kind=link）: 正 / 誤 / 不明      消した組（kind=removed）: 正（消して正しい）/ 誤（消したのが誤り）/ 不明
     リンクの無い語（kind=unlinked）: 妥当 / 取りこぼし / 不明
3. 採点: python3 d1/audit_by_rule.py score --samples out/etym/audit_samples.json --judgments out/etym/audit_judgments.json --md out/etym/precision_by_rule.md
   規則別の正解率（正 ÷ (正＋誤)）と、全体、誤って消した割合、取りこぼしの割合を出す。90% 未満の規則に印が付く。
   seed を変えて抜き直せば、直したあとの確認ができる（同じ seed の再抽出は、同じ件が出る）。
"""
import argparse, json, math, random, sys
from collections import defaultdict
from pathlib import Path


def load(p):
    return json.load(open(p, encoding="utf-8"))


def wilson(k, n, z=1.96):
    if n == 0:
        return (0.0, 0.0)
    p = k / n
    d = 1 + z * z / n
    c = (p + z * z / (2 * n)) / d
    h = z * math.sqrt(p * (1 - p) / n + z * z / (4 * n * n)) / d
    return (max(0.0, c - h), min(1.0, c + h))


def short(s, n):
    s = str(s or "")
    return s if len(s) <= n else s[: n - 1] + "…"


def cmd_sample(a):
    W = {w["id"]: w for w in load(a.data / "words_full.json")}
    C = {c["id"]: c for c in load(a.data / "etymology.json")}
    links = load(a.links)
    detail = load(a.detail) if a.detail and a.detail.exists() else {}
    cur_path = a.data / "etym_links.json"
    cur = load(cur_path) if cur_path.exists() else {}
    rng = random.Random(a.seed)
    items = []
    # リンク（規則別）
    by_rule = defaultdict(list)
    for wid, cards in links.items():
        by_det = {d.get("card"): d for d in detail.get(wid, [])}
        for c in cards:
            d = by_det.get(c, {})
            by_rule[d.get("rule", "?")].append((wid, c, d))
    only = set(x for x in (a.rules or "").split(",") if x)
    for rule in sorted(by_rule):
        if only and rule not in only:
            continue
        pool = sorted(by_rule[rule], key=lambda x: (x[0], x[1]))
        for wid, c, d in rng.sample(pool, min(a.per_rule, len(pool))):
            items.append({"kind": "link", "word_id": wid, "card": c, "rule": rule, "rule_total": len(pool),
                          "is_new": c not in cur.get(wid, []), "score": d.get("score")})
    # 消した組
    if a.removed:
        gone = sorted((wid, c) for wid, cs in cur.items() for c in cs if c not in links.get(wid, []))
        for wid, c in rng.sample(gone, min(a.removed, len(gone))):
            items.append({"kind": "removed", "word_id": wid, "card": c, "rule": "(消した組)"})
    # リンクの無い語
    if a.unlinked:
        none = sorted(w for w in W if w not in links)
        for wid in rng.sample(none, min(a.unlinked, len(none))):
            items.append({"kind": "unlinked", "word_id": wid, "card": "", "rule": "(リンク無し)"})
    for i, it in enumerate(items, 1):
        it["id"] = "a%03d" % i
    json.dump({"seed": a.seed, "per_rule": a.per_rule, "items": items}, open(a.out, "w", encoding="utf-8"), ensure_ascii=False, indent=1)
    print(f"抽出 {len(items)}件 → {a.out}（seed {a.seed}）。判定は {{\"a001\":\"正\"…}} の JSON に。")
    for it in items:
        w = W[it["word_id"]]
        if it["kind"] == "unlinked":
            print(f"{it['id']} [無] {w['term']:<18} pos={w.get('pos','')}")
            continue
        c = C[it["card"]]
        mine = ",".join(links.get(it["word_id"], [])) or "-"
        tag = "[消]" if it["kind"] == "removed" else ("[新]" if it["is_new"] else "[継]")
        print(f"{it['id']} {tag} {w['term']:<16} {it['card']:<9} {short(c['headword'], 20):<20} {short(c.get('core', ''), 12):<12} {it['rule']:<11} | 今回:{mine}")


def cmd_score(a):
    S = load(a.samples)["items"]
    J = load(a.judgments)
    rows = defaultdict(lambda: [0, 0, 0])  # 正, 誤, 不明
    tot = [0, 0, 0]
    rem = [0, 0, 0]
    unl = [0, 0, 0]
    missing = 0
    rtot = {}
    for it in S:
        if it["kind"] == "link":
            rtot[it["rule"]] = it.get("rule_total", 0)
    for it in S:
        j = J.get(it["id"])
        if j is None or j == "":
            missing += 1
            continue
        if it["kind"] == "link":
            k = 0 if j == "正" else (1 if j == "誤" else 2)
            rows[it["rule"]][k] += 1
            tot[k] += 1
        elif it["kind"] == "removed":
            k = 0 if j == "正" else (1 if j == "誤" else 2)
            rem[k] += 1
        else:
            k = 0 if j == "妥当" else (1 if j == "取りこぼし" else 2)
            unl[k] += 1
    out = ["# 規則別の正解率（自己判定。独立した確認ではない）", "",
           "|規則|正|誤|不明|正解率（正÷(正＋誤)）|95%区間|", "|---|--:|--:|--:|--:|---|"]
    low = []
    for r in sorted(rows):
        g, b, u = rows[r]
        n = g + b
        p = g / n if n else float("nan")
        lo, hi = wilson(g, n)
        mark = " ⚠ 90%未満" if n and p < 0.9 else ""
        if n and p < 0.9:
            low.append(r)
        out.append(f"|{r}|{g}|{b}|{u}|{p*100:.0f}%{mark}|{lo*100:.0f}–{hi*100:.0f}%|")
    # 全体: 規則ごとの正解率を、その規則のリンク件数で重みづけ（抽出は規則ごとに同数なので、単純な合計は偏る）
    num = den = 0.0
    for r, (g, b, u) in rows.items():
        if g + b and rtot.get(r):
            num += rtot[r] * g / (g + b)
            den += rtot[r]
    if den:
        out.append(f"|**全体（規則の件数で重みづけ）**|{tot[0]}|{tot[1]}|{tot[2]}|**{num*100/den:.1f}%**|（規則別の区間を参照）|")
    out.append("")
    out.append("（規則別は件数が少ないので、区間が広い。90% 未満の規則は、判定した件数を増やして確かめてから直す）")
    if sum(rem):
        n2 = rem[0] + rem[1]
        out += ["", f"## 消した組の判定: 消して正しい {rem[0]} / 消したのが誤り {rem[1]} / 不明 {rem[2]}  → 誤って消した割合 {rem[1]*100/max(n2,1):.0f}%"]
    if sum(unl):
        n3 = unl[0] + unl[1]
        out += ["", f"## リンクの無い語の判定: 妥当 {unl[0]} / 取りこぼし {unl[1]} / 不明 {unl[2]}  → 取りこぼしの割合 {unl[1]*100/max(n3,1):.0f}%"]
    if missing:
        out += ["", f"（判定が空の件: {missing}。判定してから、もう一度）"]
    if low:
        out += ["", "締める対象（90%未満）: " + ", ".join(low)]
    text = "\n".join(out) + "\n"
    print(text)
    if a.md:
        Path(a.md).write_text(text, encoding="utf-8")
        print(f"→ {a.md}")


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = ap.add_subparsers(dest="cmd", required=True)
    s = sub.add_parser("sample")
    s.add_argument("--data", required=True, type=Path)
    s.add_argument("--links", required=True, type=Path)
    s.add_argument("--detail", type=Path, default=None)
    s.add_argument("--per-rule", type=int, default=8, dest="per_rule")
    s.add_argument("--rules", default="", help="この規則IDだけ抜く（カンマ区切り。正解率が低い規則の、抜き直し用）")
    s.add_argument("--removed", type=int, default=0)
    s.add_argument("--unlinked", type=int, default=0)
    s.add_argument("--seed", type=int, default=1)
    s.add_argument("--out", required=True, type=Path)
    s.set_defaults(fn=cmd_sample)
    c = sub.add_parser("score")
    c.add_argument("--samples", required=True, type=Path)
    c.add_argument("--judgments", required=True, type=Path)
    c.add_argument("--md", default=None)
    c.set_defaults(fn=cmd_score)
    a = ap.parse_args()
    a.fn(a)


if __name__ == "__main__":
    main()
