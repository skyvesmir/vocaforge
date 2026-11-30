#!/usr/bin/env python3
"""
build_etym_links.py — 単語カード「語源」列 ↔ 語源カード見出しの自動照合

2026-07-25 のコミット 4ed1ae7 "feat: etymology hint linking (word cards <-> etym deck)"
で etym_links.json を生成したスクリプトの復元版。
原本はリポジトリにコミットされていなかった(生成物のみコミット)ため、
コミットメッセージの仕様と当時の入出力データから再構成し、
**当時の etym_links.json をバイト単位で完全再現することを確認済み**(sha256一致)。

照合ルール(原本と同一の挙動):
  1. 単語側キー: words_full.json の etym 値「sens/sent(感じる)」の
     「(」より前の部分(例: "sens/sent")。「―(分類なし)」は対象外。
     キーは "/" で分割し、各要素を正規化して照合に使う(どれか1つ一致でOK)。
  2. 語源カード側キー: etymology.json の
     - headword(例: "in-¹(否定)" "nat- / nasc-")を「(」注釈・上付き数字・
       "/" 区切りで分解
     - variants 内のバッククォート囲み(例: `in-`, `im-`)を抽出。
       1つの囲み内にカンマ区切りで複数形がある場合(例: `deca-, dec-`)は分割
     を正規化した集合。
  3. 正規化: 「(」以降の注釈を除去 → 上付き数字(¹²³…)を除去 →
     前後の空白と "-" を除去 → 小文字化。
  4. 一致したカードは etymology.json のファイル出現順で最大3件。
  5. 出力は words_full.json の出現順の dict {単語ID: [語源カードID,…]}。
     区切り文字 (',', ':') のコンパクトJSON・末尾改行なし(原本と同一)。

使い方:
  python3 build_etym_links.py                 # ドライラン(統計のみ・書き込まない)
  python3 build_etym_links.py --write         # etym_links.json を生成
  python3 build_etym_links.py --verify PATH   # 既存ファイルとバイト比較
  # 入力パスは --words / --etym / --out / --target で上書き可能
"""

import argparse
import json
import re
import sys
from collections import Counter
from pathlib import Path

DATA_DIR = Path(__file__).resolve().parent.parent / "public" / "static" / "data"

# 上付き数字(¹²³⁴⁵⁶⁷⁸⁹⁰)の除去用
_SUPERS = str.maketrans("", "", "¹²³⁴⁵⁶⁷⁸⁹⁰")
_BACKTICK = re.compile(r"`([^`]+)`")


def norm(s: str) -> str:
    """見出し・キー要素の正規化: 注釈/上付き/前後の'-'と空白を落とし小文字化"""
    s = s.split("（")[0].translate(_SUPERS).strip()
    return s.strip("-").strip().lower()


def card_keyset(card: dict) -> set:
    """語源カード1枚が受け付けるキー集合(headword + バッククォートvariants)"""
    ks = {norm(p) for p in card["headword"].split("/")}
    for span in _BACKTICK.findall(card.get("variants") or ""):
        ks |= {norm(piece) for piece in span.split(",")}
    return ks - {""}


def word_key(word: dict) -> str:
    """単語の etym 値から照合キーを取り出す(「(」より前)"""
    return (word.get("etym") or "").split("（")[0].strip()


def build_links(words: list, cards: list) -> dict:
    keysets = [(c["id"], card_keyset(c)) for c in cards]  # ファイル順を保持
    out = {}
    for w in words:
        key = word_key(w)
        if not key or key == "―":
            continue
        parts = {norm(p) for p in key.split("/")} - {""}
        ids = [cid for cid, ks in keysets if ks & parts][:3]
        if ids:
            out[w["id"]] = ids
    return out


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[1])
    ap.add_argument("--words", type=Path, default=DATA_DIR / "words_full.json")
    ap.add_argument("--etym", type=Path, default=DATA_DIR / "etymology.json")
    ap.add_argument("--out", type=Path, default=DATA_DIR / "etym_links.json")
    ap.add_argument("--target", type=Path, default=DATA_DIR / "words_target.json",
                    help="ターゲット1900(共有ID数えるだけ・任意)")
    ap.add_argument("--write", action="store_true",
                    help="指定がなければドライラン(統計表示のみ)")
    ap.add_argument("--verify", type=Path, metavar="PATH",
                    help="生成結果を既存JSONとバイト比較する")
    args = ap.parse_args()

    words = json.loads(args.words.read_text(encoding="utf-8"))
    cards = json.loads(args.etym.read_text(encoding="utf-8"))
    links = build_links(words, cards)
    payload = json.dumps(links, ensure_ascii=False, separators=(",", ":")).encode("utf-8")

    # --- 統計(コミットメッセージと同じ指標) ---
    real = [w for w in words if word_key(w) not in ("", "―")]
    matched_keys = {word_key(w) for w in words if w["id"] in links}
    all_keys = {word_key(w) for w in real}
    print(f"単語数: {len(words)} / 語源キーあり: {len(real)} / ―除外: {len(words) - len(real)}")
    print(f"リンク生成: {len(links)}語 (カバー率 {len(links) / len(real) * 100:.1f}%)")
    print(f"キー種類: {len(all_keys)} 中 {len(matched_keys)} 種が一致")
    print(f"リンク件数分布: {dict(sorted(Counter(len(v) for v in links.values()).items()))}")
    print(f"語源カード: {len(cards)}枚")
    if args.target.exists():
        tids = {w["id"] for w in json.loads(args.target.read_text(encoding="utf-8"))}
        print(f"ターゲット側との共有IDリンク: {len(tids & links.keys())}語")

    if args.verify:
        ref = args.verify.read_bytes()
        if ref == payload:
            print(f"VERIFY OK: {args.verify} とバイト完全一致 ({len(payload)} bytes)")
        else:
            print(f"VERIFY NG: {args.verify} と不一致 (ref {len(ref)} / gen {len(payload)} bytes)")
            return 1

    if args.write:
        args.out.write_bytes(payload)
        print(f"書き込み: {args.out} ({len(payload)} bytes)")
    else:
        print("(ドライラン: --write で書き込み)")
    return 0


if __name__ == "__main__":
    sys.exit(main())
