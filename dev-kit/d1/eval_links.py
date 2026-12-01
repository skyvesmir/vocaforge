#!/usr/bin/env python3
"""語源リンク（etym_links.json 形式）の採点と点検。標準ライブラリだけで動く。

  python3 d1/eval_links.py --data repo/public/static/data --links 出力.json
        [--cases d1/known_cases.json] [--compare 比べる対象.json] [--sample 40 --seed 1]
        [--json 結果.json] [--quiet]

見るもの（検査の数字は道具であって、目的ではない。通すために語を決め打ちしない）:
  1. 既知の判定例（known_cases.json）: must / must_any / must_not
  2. カード代表語の再現率: etymology.json の examples に載る単語 ↔ そのカード、のペアが何割リンクされているか
     （カード作者が人手で選んだ代表語。リンクの再現率の目安になるが、これだけが正解ではない）
  3. 機械的な点検（正解を使わない）: 同音異義カードの同時リンク、un-/uni- の同時リンク、5件以上、存在しないID、重複
  4. 比較（--compare）: 追加・削除・変更された組の数と例
  5. 無作為抽出（--sample）: 目で確かめる用に、単語・意味の頭・カード見出し・核の意味を並べる
終了コード: 0=致命的なエラー（存在しないID・形式違反）なし / 1=あり。known_cases の失敗は終了コードに影響しない。
"""
import argparse, json, random, re, sys
from collections import Counter, defaultdict
from pathlib import Path

SUP = str.maketrans("", "", "¹²³⁴⁵⁶⁷⁸⁹⁰")

def base_head(headword):
    """同音異義カードの族名: 「in-¹（否定）」→「in-」、「pro-²（…）」→「pro-」、「ex-²」→「ex-」"""
    h = headword.split("（")[0].translate(SUP).strip()
    return h.lower()

def load(p):
    return json.loads(Path(p).read_text(encoding="utf-8"))

def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--data", required=True, type=Path, help="words_full.json / etymology.json があるフォルダ")
    ap.add_argument("--links", required=True, type=Path)
    ap.add_argument("--cases", type=Path, default=None)
    ap.add_argument("--split", choices=["design", "validate"], default=None, help="判定例を、設計用／検証用に分ける（グループごとに、IDの順で交互。決定的）。設計の間は design だけを見て、最後に validate を1回だけ回す")
    ap.add_argument("--compare", type=Path, default=None, help="比べる対象（例: 現在の etym_links.json や baseline の出力）")
    ap.add_argument("--sample", type=int, default=0)
    ap.add_argument("--seed", type=int, default=1)
    ap.add_argument("--json", type=Path, default=None, dest="json_out")
    ap.add_argument("--quiet", action="store_true", help="失敗した判定例の詳細を出さない")
    a = ap.parse_args()

    words = load(a.data / "words_full.json")
    cards = load(a.data / "etymology.json")
    links = load(a.links)
    W = {w["id"]: w for w in words}
    C = {c["id"]: c for c in cards}
    T = {w["term"].lower(): w["id"] for w in words}
    res = {"links_file": str(a.links)}
    fatal = []

    # ---- 0. 形式 ----
    if not isinstance(links, dict):
        print("致命的: トップが dict ではない"); return 1
    bad_w = [k for k in links if k not in W]
    bad_c = sorted({c for v in links.values() for c in v if c not in C})
    dup = [k for k, v in links.items() if len(v) != len(set(v))]
    empty = [k for k, v in links.items() if not v]
    notlist = [k for k, v in links.items() if not isinstance(v, list)]
    if bad_w: fatal.append(f"存在しない単語ID {len(bad_w)}件: {bad_w[:5]}")
    if bad_c: fatal.append(f"存在しないカードID {len(bad_c)}件: {bad_c[:5]}")
    if dup: fatal.append(f"同じカードの重複 {len(dup)}語: {dup[:5]}")
    if empty: fatal.append(f"空の配列 {len(empty)}語（リンクが無い語はキーごと無くす）: {empty[:5]}")
    if notlist: fatal.append(f"配列でない値 {len(notlist)}語")
    n_words = len(words)
    linked = len(links)
    n_links = sum(len(v) for v in links.values())
    dist = Counter(len(v) for v in links.values())
    tagged = sum(1 for w in words if not (w.get("etym") or "―").startswith("―"))
    print(f"== 概要 ==\n単語 {n_words} / リンクあり {linked}語 ({linked*100/n_words:.1f}%) / リンク {n_links}件 / 件数の分布 {dict(sorted(dist.items()))}")
    print(f"（参考: etym 列に分類がある語 {tagged}語、「―（分類なし）」{n_words - tagged}語）")
    res.update(words=n_words, linked_words=linked, links=n_links, dist=dict(sorted(dist.items())))
    for f in fatal: print("致命的:", f)

    # ---- 1. 既知の判定例 ----
    if a.cases:
        cs = load(a.cases)["cases"]
        if a.split:
            _seen = defaultdict(int); _cs = []
            for c in sorted(cs, key=lambda c: (c.get("group", ""), c["id"])):
                k = _seen[c.get("group", "")]; _seen[c.get("group", "")] += 1
                if (k % 2 == 0) == (a.split == "design"): _cs.append(c)
            cs = _cs
            print(f"（--split {a.split}: 判定例 {len(cs)}語）")
        by_group = defaultdict(lambda: [0, 0])
        fails = []
        for c in cs:
            wid = c.get("word_id") or T.get(c["term"].lower())
            got = set(links.get(wid, []))
            why = []
            miss = [x for x in c.get("must", []) if x not in got]
            if miss: why.append("入るべきものが無い: " + ", ".join(miss))
            for grp in c.get("must_any", []):
                if not (set(grp) & got): why.append("次のどれか1つは必要: " + " / ".join(grp))
            bad = [x for x in c.get("must_not", []) if x in got]
            if bad: why.append("入ってはいけないものがある: " + ", ".join(bad))
            by_group[c.get("group", "")][1] += 1
            if not why: by_group[c.get("group", "")][0] += 1
            else: fails.append((c, why, sorted(got)))
        ok = len(cs) - len(fails)
        print(f"\n== 既知の判定例 == {ok}/{len(cs)} 通過")
        for g, (p, n) in sorted(by_group.items()):
            print(f"  {p:>2}/{n:<2} {g}")
        if fails and not a.quiet:
            print("  -- 失敗 --")
            for c, why, got in fails:
                names = [f"{x}({C[x]['headword'].split('（')[0]})" if x in C else x for x in got]
                print(f"  {c['id']} {c['term']:<16} {'; '.join(why)}\n      今のリンク: {names}  ← {c.get('note','')}")
        res["cases"] = {"pass": ok, "total": len(cs), "failed_ids": [c["id"] for c, _, _ in fails]}

    # ---- 2. カード代表語の再現率 ----
    pairs = set()
    for c in cards:
        for e in c.get("examples", []):
            t = (e.get("word") or "").lower().strip()
            if t in T: pairs.add((T[t], c["id"]))
    cur = {(w, c) for w, cs_ in links.items() for c in cs_}
    hit = pairs & cur
    on_words = {w for w, _ in pairs}
    on_cur = {x for x in cur if x[0] in on_words}
    print(f"\n== カード代表語の再現率 ==\n代表語の組（単語一覧にある語 × そのカード）{len(pairs)}組 / {len(on_words)}語 → リンクされている {len(hit)}組 ({len(hit)*100/max(1,len(pairs)):.1f}%)")
    print(f"その語に付いているリンク {len(on_cur)}件のうち、代表語の組は {len(hit)}件 ({len(hit)*100/max(1,len(on_cur)):.1f}%)（代表語に載らない正しいリンクもあるので、適合率ではない）")
    res["curated"] = {"pairs": len(pairs), "hit": len(hit), "recall": round(len(hit) / max(1, len(pairs)), 4)}
    missing = sorted(pairs - cur)

    # ---- 3. 機械的な点検 ----
    fam = defaultdict(list)
    for cid, c in C.items(): fam[base_head(c["headword"])].append(cid)
    fam = {k: v for k, v in fam.items() if len(v) > 1}
    conflict = []
    for w, cs_ in links.items():
        by = defaultdict(list)
        for cid in cs_:
            if cid in C and base_head(C[cid]["headword"]) in fam: by[base_head(C[cid]["headword"])].append(cid)
        for k, v in by.items():
            if len(v) > 1: conflict.append((w, k, v))
    ununi = [w for w, cs_ in links.items() if "Pref-003" in cs_ and "Pref-053" in cs_]
    many = [w for w, cs_ in links.items() if len(cs_) >= 5]
    print(f"\n== 機械的な点検（正解を使わない） ==")
    print(f"同音異義カードの同時リンク（in-¹/²/³ など、同じ族の2枚以上）: {len(conflict)}語")
    for w, k, v in conflict[:6]: print(f"   {W[w]['term']:<14} {k}: {v}")
    print(f"un- と uni- の同時リンク: {len(ununi)}語 {[W[w]['term'] for w in ununi[:6]]}")
    print(f"5件以上のリンク: {len(many)}語")
    # 表記の根拠が全く無いリンク（カードの見出し・変異形のどの綴りも、単語に含まれない）
    def forms(c):
        s = c["headword"] + " " + (c.get("variants") or "")
        s = re.sub(r"（[^）]*）|\([^)]*\)", " ", s).translate(SUP).lower()
        return {t.strip("-") for t in re.findall(r"[a-z]+-?", s) if len(t.strip("-")) >= 2}
    nosurface = []
    for w, cs_ in links.items():
        term = W[w]["term"].lower().replace("-", "")
        for cid in cs_:
            if cid in C and not any(f in term for f in forms(C[cid])): nosurface.append((w, cid))
    print(f"綴りの根拠が無いリンク（カードの見出し・変異形のどの綴りも単語に含まれない）: {len(nosurface)}件（語源が綴りを変える場合もある。多いときは確認）")
    for w, cid in nosurface[:5]: print(f"   {W[w]['term']:<14} → {C[cid]['headword']}")
    res["lint"] = {"homograph_conflict": len(conflict), "un_uni": len(ununi), "five_plus": len(many), "no_surface": len(nosurface)}

    # ---- 4. 比較 ----
    if a.compare:
        old = load(a.compare)
        po = {(w, c) for w, cs_ in old.items() for c in cs_}
        add, rem = cur - po, po - cur
        wo, wn = set(old), set(links)
        changed = {w for w in wo & wn if old[w] != links[w]}
        print(f"\n== 比較（{a.compare.name}） ==\n組: 追加 {len(add)} / 削除 {len(rem)} / 共通 {len(cur & po)} ／ 語: 新しくリンク {len(wn - wo)} / リンクが無くなった {len(wo - wn)} / 内容が変わった {len(changed)}")
        res["compare"] = {"added": len(add), "removed": len(rem), "common": len(cur & po), "new_words": len(wn - wo), "lost_words": len(wo - wn), "changed_words": len(changed)}

    # ---- 5. 無作為抽出 ----
    if a.sample:
        rnd = random.Random(a.seed)
        pop = sorted(cur)
        pick = rnd.sample(pop, min(a.sample, len(pop)))
        print(f"\n== 無作為抽出 {len(pick)}件（seed={a.seed}）。各行: 単語 ｜ 意味の頭 ｜ → カード見出し（核の意味） ==")
        for w, cid in pick:
            m = re.sub(r"<br>|【[^】]*】", " ", W[w]["meaning"]).strip()[:24]
            print(f"  {W[w]['term']:<14}｜{m:<24}｜→ {C[cid]['headword'].split('（')[0]:<22}（{C[cid]['core'][:14]}）")
        res["sample_size"] = len(pick)
        if missing:
            print(f"\n== 代表語なのにリンクされていない組（先頭20 / {len(missing)}組） ==")
            for w, cid in missing[:20]: print(f"  {W[w]['term']:<14}→ {C[cid]['headword'].split('（')[0]}")

    if a.json_out:
        a.json_out.write_text(json.dumps(res, ensure_ascii=False, indent=1), encoding="utf-8")
    return 1 if fatal else 0

if __name__ == "__main__":
    sys.exit(main())
